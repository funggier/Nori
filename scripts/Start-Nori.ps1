. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if($status.running){
  Write-Host "[Nori] Already running (PID $($status.record.processId))."
  Write-Host "[Nori] URL: $($status.record.url)"
  exit 0
}
if($status.record){Write-Warning 'Stale state detected. No matching Nori process; clearing stale state only.';Remove-Item -LiteralPath $NoriState -Force}
$nodeCandidates=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
$node=$nodeCandidates | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf} | Select-Object -First 1
if(!$node){$found=Get-Command node.exe -ErrorAction SilentlyContinue;if($found){$node=$found.Source}}
if(!$node){throw 'Node.js not found. Use Nori Portable ZIP with Runtime\node.exe or install Node.js 22+.'}
if(!$env:NORI_HOST){$env:NORI_HOST='127.0.0.1'}
if(!$env:NORI_PORT){$env:NORI_PORT='8787'}
if(!$env:NORI_OLLAMA_URL){$env:NORI_OLLAMA_URL='http://127.0.0.1:11434'}
if(!$env:NORI_DATA_DIR){$env:NORI_DATA_DIR=$NoriData}
if($env:NORI_HOST -notin @('localhost','127.0.0.1','::1')){throw 'Nori MVP only supports localhost until authentication is implemented.'}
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
$env:NORI_LAUNCH_NODE=[System.IO.Path]::GetFullPath($node)
$env:NORI_LAUNCH_ENTRY=$NoriServer
$env:NORI_LAUNCH_OUT=$logOut
$env:NORI_LAUNCH_ERR=$logErr
Set-Content -LiteralPath $logOut -Value '' -NoNewline
Set-Content -LiteralPath $logErr -Value '' -NoNewline
$launcher=Start-Process -FilePath $env:ComSpec -ArgumentList @('/D','/V:OFF','/C',('"' + $launcherFile + '"')) -WorkingDirectory $NoriRoot -PassThru -WindowStyle Hidden
$created=$null
for($i=0;$i -lt 30;$i++){
  Start-Sleep -Milliseconds 100
  $shell=Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue
  if(!$shell){break}
  try {
    $ping=Invoke-RestMethod -Uri "http://127.0.0.1:$portNumber/api/health" -TimeoutSec 1
    if($ping.ok -and [string]::Equals([string]$ping.instanceRoot.TrimEnd('\'),[string]$NoriRoot.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)){
      $childPid=[int]$ping.processId
      if($childPid -lt 1){continue}
      $live=Get-CimInstance Win32_Process -Filter "ProcessId=$childPid" -ErrorAction SilentlyContinue
      if(!$live -or [int]$live.ParentProcessId -ne [int]$launcher.Id){continue}
      if(![string]::Equals([string]$live.ExecutablePath,[string]$env:NORI_LAUNCH_NODE,[StringComparison]::OrdinalIgnoreCase)){continue}
      if(([string]$live.CommandLine).Replace('/','\').IndexOf($NoriServer.Replace('/','\'),[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
      $created=$live.CreationDate.ToUniversalTime().ToString('o')
      $record=[pscustomobject]@{
        processId=$childPid;createdUtc=$created;root=$NoriRoot;server=$NoriServer
        url="http://127.0.0.1:$portNumber";createdAt=(Get-Date).ToUniversalTime().ToString('o')
      }
      Write-NoriState $record
      Write-Host "[Nori] STARTED (PID $childPid)."
      Write-Host "[Nori] URL: $($record.url)"
      Write-Host "[Nori] Data: $NoriData"
      Write-Host "[Nori] Log: $logOut"
      exit 0
    }
  } catch {}
}
# If another process held the port, never misidentify it as our child.
# Kill only the supervisor started by this exact attempt and its process tree.
$check=Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue
if($check){& taskkill.exe /PID $launcher.Id /T /F | Out-Null}
$details=if(Test-Path -LiteralPath $logErr){Get-Content -LiteralPath $logErr -Raw}else{''}
throw "Nori did not become healthy: $details"
