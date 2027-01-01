. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if($status.running){
  if(!(Test-Path -LiteralPath $NoriState -PathType Leaf)){Write-NoriState $status.record;Write-Host '[Nori] Recovered missing lifecycle state from verified process identity.'}
  Write-Host "[Nori] Already running (PID $($status.record.processId))."
  Write-Host "[Nori] URL: $($status.record.url)"
  exit 0
}
if($status.unverified.Count){throw 'A process is running this installation server entry point, but its executable identity could not be verified. Refusing to launch a second instance.'}
if($status.record){Write-Warning 'Stale state detected. No matching Nori process; clearing stale state only.';Remove-Item -LiteralPath $NoriState -Force}
$nodeCandidates=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
$node=$nodeCandidates | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf} | Select-Object -First 1
if(!$node){$found=Get-Command node.exe -ErrorAction SilentlyContinue;if($found){$node=$found.Source}}
if(!$node){throw 'Node.js 24+ is required. Use Nori Portable ZIP with Runtime\node.exe or install Node.js 24+.'}
$nodeVersionText=(& $node --version 2>$null | Out-String).Trim()
if($LASTEXITCODE -ne 0 -or $nodeVersionText -notmatch '^v(?<major>\d+)\.') {throw "Cannot verify the Node.js runtime version: $nodeVersionText"}
if([int]$Matches.major -lt 24){throw "Node.js 24+ is required by package.json; found $nodeVersionText."}
if(!$env:NORI_HOST){$env:NORI_HOST='127.0.0.1'}
if(!$env:NORI_PORT){$env:NORI_PORT='8787'}
if(!$env:NORI_OLLAMA_URL){$env:NORI_OLLAMA_URL='http://127.0.0.1:11434'}
if(!$env:NORI_DATA_DIR){$env:NORI_DATA_DIR=$NoriData}
# Loopback is the default. LAN requires a specific private IPv4 address and
# an authentication password. Never bind to public or wildcard interfaces.
$loopback = $env:NORI_HOST -in @('localhost','127.0.0.1','::1')
$lan = !$loopback
if($lan){
  $ip=$null
  if(-not [System.Net.IPAddress]::TryParse($env:NORI_HOST,[ref]$ip) -or
     $ip.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork){
    throw 'NORI_HOST requires a specific private IPv4 LAN address or localhost.'
  }
  $octets=$ip.GetAddressBytes()
  $privateLan=($octets[0] -eq 10) -or
    ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
    ($octets[0] -eq 192 -and $octets[1] -eq 168)
  if(-not $privateLan){throw 'LAN host must be a specific private IPv4 address (not 0.0.0.0 or public IP).'}
  $lanSecretFile=Join-Path $NoriRuntime 'lan-password.txt'
  if(-not $env:NORI_LAN_PASSWORD){
    if(Test-Path -LiteralPath $lanSecretFile -PathType Leaf){
      $env:NORI_LAN_PASSWORD=[IO.File]::ReadAllText($lanSecretFile).TrimEnd([char[]]@([char]13,[char]10))
    } else {
      New-Item -ItemType Directory -Path $NoriRuntime -Force | Out-Null
      $bytes=New-Object byte[] 24
      $rng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
      try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
      $env:NORI_LAN_PASSWORD=[BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
      [IO.File]::WriteAllText($lanSecretFile,$env:NORI_LAN_PASSWORD,[Text.Encoding]::ASCII)
      # Restrict the generated credential to the current Windows user.
      try {
        $acl=Get-Acl -LiteralPath $lanSecretFile
        $acl.SetAccessRuleProtection($true,$false)
        $identity=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $rule=New-Object System.Security.AccessControl.FileSystemAccessRule(
          $identity,[System.Security.AccessControl.FileSystemRights]::FullControl,
          [System.Security.AccessControl.AccessControlType]::Allow)
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $lanSecretFile -AclObject $acl
      } catch {
        Remove-Item -LiteralPath $lanSecretFile -Force -ErrorAction SilentlyContinue
        throw 'Cannot protect generated LAN password file with Windows ACL. Start cancelled.'
      }
      Write-Host ('[Nori] Generated LAN password file: '+$lanSecretFile)
    }
  }
  if([Text.Encoding]::UTF8.GetByteCount($env:NORI_LAN_PASSWORD) -lt 16){
    throw 'NORI_LAN_PASSWORD must contain at least 16 UTF-8 bytes.'
  }
}
$serverHost=if($env:NORI_HOST -eq '::1'){'[::1]'}else{$env:NORI_HOST}
$scheme=Get-NoriScheme
$tlsCaFile=if($scheme -eq "https"){Get-NoriTlsCaFile}else{$null}
$healthUrl="${scheme}://${serverHost}:$env:NORI_PORT/api/health"
$healthHeaders=@{}
if($lan){
  $basic='nori:'+$env:NORI_LAN_PASSWORD
  $healthHeaders['Authorization']='Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($basic))
}
$portNumber=0
if(![int]::TryParse($env:NORI_PORT,[ref]$portNumber) -or $portNumber -lt 1 -or $portNumber -gt 65535){throw 'NORI_PORT must be 1..65535.'}
New-Item -ItemType Directory -Path $NoriRuntime -Force | Out-Null
$logOut=Join-Path $NoriRuntime 'nori.stdout.log'
$logErr=Join-Path $NoriRuntime 'nori.stderr.log'

# PowerShell Start-Process with -RedirectStandardOutput/-RedirectStandardError can
# keep the caller's pipes open while the long-lived child is running. Use a
# ShellExecute-launched CMD supervisor, which redirects Node's streams locally.
# Validate the actual Node PID, parent, executable and server path before
# writing the managed lifecycle state; never store the supervisor's PID.
$launcherFile=Join-Path $PSScriptRoot 'Launch-Nori-Detached.cmd'
if(!(Test-Path -LiteralPath $launcherFile -PathType Leaf)){throw 'Missing Nori detached launcher.'}
$oldShutdownToken=[Environment]::GetEnvironmentVariable('NORI_SHUTDOWN_TOKEN','Process')
$shutdownBytes=New-Object byte[] 32
$shutdownRng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
try{$shutdownRng.GetBytes($shutdownBytes)}finally{$shutdownRng.Dispose()}
$shutdownToken=[Convert]::ToBase64String($shutdownBytes).TrimEnd('=').Replace('+','-').Replace('/','_')
$env:NORI_LAUNCH_NODE=[System.IO.Path]::GetFullPath($node)
$env:NORI_LAUNCH_ENTRY=$NoriServer
$env:NORI_LAUNCH_OUT=$logOut
$env:NORI_LAUNCH_ERR=$logErr
Set-Content -LiteralPath $logOut -Value '' -NoNewline
Set-Content -LiteralPath $logErr -Value '' -NoNewline
try{
  $env:NORI_SHUTDOWN_TOKEN=$shutdownToken
  $launcher=Start-Process -FilePath $env:ComSpec -ArgumentList @('/D','/V:OFF','/C',('"' + $launcherFile + '"')) -WorkingDirectory $NoriRoot -PassThru -WindowStyle Hidden
}finally{
  if($null -eq $oldShutdownToken){Remove-Item Env:NORI_SHUTDOWN_TOKEN -ErrorAction SilentlyContinue}
  else{$env:NORI_SHUTDOWN_TOKEN=$oldShutdownToken}
}
$created=$null
for($i=0;$i -lt 30;$i++){
  Start-Sleep -Milliseconds 100
  $shell=Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue
  if(!$shell){break}
  try {
    $ping=Invoke-NoriApiJson -Url $healthUrl -Headers $healthHeaders -TimeoutSec 1 -CaFile $tlsCaFile
    if($ping.ok -and [string]::Equals([string]$ping.instanceRoot.TrimEnd('\'),[string]$NoriRoot.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)){
      $childPid=[int]$ping.processId
      if($childPid -lt 1){continue}
      $live=Get-CimInstance Win32_Process -Filter "ProcessId=$childPid" -ErrorAction SilentlyContinue
      if(!$live -or [int]$live.ParentProcessId -ne [int]$launcher.Id){continue}
      if(![string]::Equals([string]$live.ExecutablePath,[string]$env:NORI_LAUNCH_NODE,[StringComparison]::OrdinalIgnoreCase)){continue}
      if(([string]$live.CommandLine).Replace('/','\').IndexOf($NoriServer.Replace('/','\'),[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
      $created=$live.CreationDate.ToUniversalTime().ToString('o')
      $record=[pscustomobject]@{
        processId=$childPid;executablePath=[IO.Path]::GetFullPath($env:NORI_LAUNCH_NODE);createdUtc=$created;root=$NoriRoot;server=$NoriServer;shutdownToken=$shutdownToken
        url="${scheme}://${serverHost}:$portNumber";tlsCaFile=$tlsCaFile;createdAt=(Get-Date).ToUniversalTime().ToString('o')
      }
      Write-NoriState $record
      Write-Host "[Nori] STARTED (PID $childPid)."
      Write-Host "[Nori] URL: $($record.url)"
      if($lan){
        Write-Host "[Nori] LAN login user: nori"
        if(Test-Path -LiteralPath $lanSecretFile){Write-Host "[Nori] LAN password file: $lanSecretFile"}
        else{Write-Host "[Nori] LAN password: NORI_LAN_PASSWORD from Config/Local.cmd or environment"}
        if($scheme -eq "http"){Write-Warning "HTTP Basic on LAN is NOT encrypted. Use a trusted private network; do not port-forward to Internet."}
        else{Write-Host "[Nori] HTTPS enabled. Clients must trust the configured CA and use the certificate hostname/IP."}
      }
      Write-Host "[Nori] Data: $NoriData"
      Write-Host "[Nori] Log: $logOut"
      exit 0
    }
  } catch {}
}
# A concurrent start may have won the installation lock after our first check.
# Reconcile against the verified installation identity before reporting failure.
$existing=Read-NoriStatus
if($existing.running -and [int]$existing.instance.ParentProcessId -ne [int]$launcher.Id -and [int]$existing.record.processId -ne [int]$launcher.Id){
  if(!(Test-Path -LiteralPath $NoriState -PathType Leaf)){Write-NoriState $existing.record}
  Write-Host "[Nori] Already running (PID $($existing.record.processId)); duplicate launch prevented."
  Write-Host "[Nori] URL: $($existing.record.url)"
  exit 0
}
# If another process held the port, never misidentify it as our child.
# Kill only the supervisor started by this exact attempt and its process tree.
$check=Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue
if($check){& taskkill.exe /PID $launcher.Id /T /F | Out-Null}
$details=if(Test-Path -LiteralPath $logErr){Get-Content -LiteralPath $logErr -Raw}else{''}
throw "Nori did not become healthy: $details"