$ErrorActionPreference='Stop'
$NoriRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$NoriData = if($env:NORI_DATA_DIR){if([System.IO.Path]::IsPathRooted($env:NORI_DATA_DIR)){$env:NORI_DATA_DIR}else{Join-Path $NoriRoot $env:NORI_DATA_DIR}}else{Join-Path $NoriRoot 'Data'}
$NoriData = [System.IO.Path]::GetFullPath($NoriData)
$NoriRuntime = Join-Path $NoriData 'Runtime'
$NoriState = Join-Path $NoriRuntime 'nori-process.json'
$NoriServer = [System.IO.Path]::GetFullPath((Join-Path $NoriRoot 'src\server.js'))
function Get-NoriScheme {
  $value=([string]$env:NORI_HTTPS_ENABLED).Trim().ToLowerInvariant()
  if($value -in @('','0','false','off')){return 'http'}
  if($value -in @('1','true','on')){return 'https'}
  throw 'NORI_HTTPS_ENABLED must be 0 or 1.'
}
function Get-NoriTlsCaFile {
  $file=if($env:NORI_HTTPS_CA_FILE){$env:NORI_HTTPS_CA_FILE}else{'Data\TLS\ca.pem'}
  if(![IO.Path]::IsPathRooted($file)){$file=Join-Path $NoriRoot $file}
  return [IO.Path]::GetFullPath($file)
}
function Test-NoriApiIdentity($response,[int]$processId) {
  return ($response.ok -and [int]$response.processId -eq $processId -and [string]::Equals(([string]$response.instanceRoot).TrimEnd('\'),$NoriRoot.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase))
}
function Invoke-NoriApiJson([string]$Url,[hashtable]$Headers=@{},[string]$Method='GET',[int]$TimeoutSec=2,[string]$CaFile='') {
  $uri=[Uri]$Url
  if($uri.Scheme -eq 'http'){
    return Invoke-RestMethod -Method $Method -Uri $Url -Headers $Headers -TimeoutSec $TimeoutSec -UseBasicParsing -MaximumRedirection 0
  }
  if($uri.Scheme -ne 'https'){throw 'Invalid lifecycle URL scheme.'}
  if(!$CaFile){$CaFile=Get-NoriTlsCaFile}
  $node=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -First 1
  if(!$node){$found=Get-Command node.exe -ErrorAction SilentlyContinue;if($found){$node=$found.Source}}
  if(!$node){throw 'Nori lifecycle requires the bundled Node runtime.'}
  # Credentials travel over stdin, not the process command line. Native Node
  # HTTPS verifies the explicitly configured CA and actual URL hostname.
  $body=@{url=$Url;headers=$Headers;method=$Method;timeoutMs=$TimeoutSec*1000;caFile=$CaFile}|ConvertTo-Json -Depth 4 -Compress
  $previousEncoding=$OutputEncoding
  try{
    $OutputEncoding=New-Object System.Text.UTF8Encoding($false)
    $output=$body | & $node (Join-Path $PSScriptRoot 'nori-lifecycle-request.mjs')
    if($LASTEXITCODE -ne 0){throw 'Nori HTTPS API request failed; verify CA, hostname and server identity.'}
  }finally{$OutputEncoding=$previousEncoding}
  return ($output | Out-String | ConvertFrom-Json)
}
function Get-NoriRecord {
  if(!(Test-Path -LiteralPath $NoriState -PathType Leaf)){return $null}
  try { return (Get-Content -LiteralPath $NoriState -Raw -Encoding UTF8 | ConvertFrom-Json) }
  catch { Write-Warning "Cannot parse Nori state file: $($_.Exception.Message)";return $null }
}
function Get-NoriIdentity([object]$record) {
  if(!$record -or !($record.processId -as [int])){return $null}
  $processId=[int]$record.processId
  $actual=Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
  if(!$actual){return $null}
  $expected=$NoriServer.Replace('/','\')
  $cmdline=[string]$actual.CommandLine
  if(!$cmdline -or $cmdline.Replace('/','\').IndexOf($expected,[StringComparison]::OrdinalIgnoreCase) -lt 0){return $null}
  $actualExe=[string]$actual.ExecutablePath
  if(!$actualExe){return $null}
  $nodeCandidates=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
  $found=Get-Command node.exe -ErrorAction SilentlyContinue
  if($found -and $found.Source){$nodeCandidates+=([IO.Path]::GetFullPath($found.Source))}
  $allowed=@($nodeCandidates|Where-Object{$_ -and (Test-Path -LiteralPath $_ -PathType Leaf)}|ForEach-Object{[IO.Path]::GetFullPath($_)})
  $actualExeFull=[IO.Path]::GetFullPath($actualExe)
  if(-not($allowed|Where-Object{[string]::Equals($_,$actualExeFull,[StringComparison]::OrdinalIgnoreCase)})){return $null}
  if($record.executablePath -and -not[string]::Equals([IO.Path]::GetFullPath([string]$record.executablePath),$actualExeFull,[StringComparison]::OrdinalIgnoreCase)){return $null}
  if($record.createdUtc){
    $reported=[DateTime]::Parse([string]$record.createdUtc).ToUniversalTime()
    $observed=$actual.CreationDate.ToUniversalTime()
    if([Math]::Abs(($reported-$observed).TotalSeconds) -gt 3){return $null}
  }
  return $actual
}
function Find-NoriDiscoveredInstance {
  $expected=$NoriServer.Replace('/','\')
  $nodeCandidates=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
  $found=Get-Command node.exe -ErrorAction SilentlyContinue
  if($found -and $found.Source){$nodeCandidates+=([IO.Path]::GetFullPath($found.Source))}
  $allowed=@($nodeCandidates | Where-Object {$_ -and (Test-Path -LiteralPath $_ -PathType Leaf)} | ForEach-Object {[IO.Path]::GetFullPath($_)})
  foreach($candidate in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)){
    $exe=[string]$candidate.ExecutablePath
    $cmd=([string]$candidate.CommandLine).Replace('/','\')
    if(!$exe -or !$cmd){continue}
    $exeFull=[IO.Path]::GetFullPath($exe)
    if(-not ($allowed | Where-Object {[string]::Equals($_,$exeFull,[StringComparison]::OrdinalIgnoreCase)})){continue}
    if($cmd.IndexOf($expected,[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
    $listener=@(Get-NetTCPConnection -State Listen -OwningProcess ([int]$candidate.ProcessId) -ErrorAction SilentlyContinue | Select-Object -First 1)
    $url=$null;$shutdownToken=$null;$tlsCaFile=$null
    $lockPath=Join-Path $NoriRoot 'Data\Runtime\nori-instance.lock'
    if(Test-Path -LiteralPath $lockPath -PathType Leaf){
      try{
        $lock=Get-Content -LiteralPath $lockPath -Raw -Encoding UTF8|ConvertFrom-Json
        if([int]$lock.pid -eq [int]$candidate.ProcessId -and
           [string]::Equals([string]$lock.root,$NoriRoot,[StringComparison]::OrdinalIgnoreCase)){
          $shutdownToken=[string]$lock.shutdownToken
          $url=[string]$lock.url
          $tlsCaFile=[string]$lock.tlsCaFile
        }
      }catch{}
    }
    if(!$url -and $listener.Count){
      $listenHost=if($env:NORI_HOST){$env:NORI_HOST}elseif($listener[0].LocalAddress -in @('0.0.0.0','::')){'127.0.0.1'}else{$listener[0].LocalAddress}
      if($listenHost -eq '::1'){$listenHost='[::1]'}
      $url=(Get-NoriScheme)+'://'+$listenHost+':'+[string]$listener[0].LocalPort
    }
    return [pscustomobject]@{
      ProcessId=[int]$candidate.ProcessId
      CreationDate=$candidate.CreationDate
      ExecutablePath=$exeFull
      CommandLine=$candidate.CommandLine
      ParentProcessId=[int]$candidate.ParentProcessId
      Record=[pscustomobject]@{
        processId=[int]$candidate.ProcessId
        executablePath=$exeFull
        createdUtc=$candidate.CreationDate.ToUniversalTime().ToString('o')
        root=$NoriRoot;server=$NoriServer;url=$url;shutdownToken=$shutdownToken;tlsCaFile=$tlsCaFile
      }
    }
  }
  return $null
}
function Read-NoriStatus {
  $record=Get-NoriRecord
  $instance=Get-NoriIdentity $record
  $unverified=@()
  if(!$instance){
    $discovered=Find-NoriDiscoveredInstance
    if($discovered){$record=$discovered.Record;$instance=$discovered}
    else{
      $expected=$NoriServer.Replace('/','\')
      $unverified=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
        ([string]$_.CommandLine).Replace('/','\').IndexOf($expected,[StringComparison]::OrdinalIgnoreCase) -ge 0
      })
    }
  }
  return [pscustomobject]@{ record=$record; instance=$instance; running=[bool]$instance; unverified=$unverified }
}
function Get-NoriLanPassword([int]$Port) {
  $secret=$env:NORI_LAN_PASSWORD
  if(!$secret){
    $secretFile=Join-Path $NoriRuntime 'lan-password.txt'
    if(Test-Path -LiteralPath $secretFile -PathType Leaf){
      $secret=[IO.File]::ReadAllText($secretFile).TrimEnd([char[]]@([char]13,[char]10))
    }
  }
  if($secret){return $secret}
  $launcherCandidates=@()
  $launchers=Get-ChildItem -LiteralPath $NoriRoot -Filter 'Start-Nori-*.cmd' -File -ErrorAction SilentlyContinue
  foreach($launcher in $launchers){
    try{$launcherText=[IO.File]::ReadAllText($launcher.FullName)}catch{continue}
    $portMatch=[regex]::Match($launcherText,'(?im)^\s*set\s+"NORI_PORT=([^"]*)"\s*$')
    $passwordMatch=[regex]::Match($launcherText,'(?im)^\s*set\s+"NORI_LAN_PASSWORD=([^"]*)"\s*$')
    if(!$passwordMatch.Success){continue}
    $candidate=[Environment]::ExpandEnvironmentVariables($passwordMatch.Groups[1].Value.Trim())
    if(!$candidate -or $candidate -match '%[^%]+%' -or $candidate -match '!([^!]+)!'){continue}
    if($Port -gt 0 -and $portMatch.Success -and $portMatch.Groups[1].Value.Trim() -eq [string]$Port){return $candidate}
    if($candidate -notin $launcherCandidates){$launcherCandidates+=,$candidate}
  }
  if($launcherCandidates.Count -eq 1){return $launcherCandidates[0]}
  return $null
}

function Get-NoriProcessTree([int]$RootProcessId) {
  $all=@(Get-CimInstance Win32_Process -ErrorAction Stop)
  $root=$all | Where-Object { [int]$_.ProcessId -eq $RootProcessId } | Select-Object -First 1
  if(!$root){return @()}
  $result=New-Object System.Collections.Generic.List[object]
  $frontier=New-Object System.Collections.Generic.List[object]
  $seen=New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$seen.Add([int]$root.ProcessId)
  $frontier.Add([pscustomobject]@{process=$root;depth=0})
  $result.Add([pscustomobject]@{process=$root;depth=0})
  while($frontier.Count -gt 0){
    $next=New-Object System.Collections.Generic.List[object]
    foreach($item in $frontier){
      foreach($child in @($all | Where-Object {
        [int]$_.ParentProcessId -eq [int]$item.process.ProcessId -and
        $_.CreationDate.ToUniversalTime().Ticks -ge $item.process.CreationDate.ToUniversalTime().Ticks
      })){
        $childId=[int]$child.ProcessId
        if($seen.Add($childId)){
          $entry=[pscustomobject]@{process=$child;depth=([int]$item.depth+1)}
          $result.Add($entry)
          $next.Add($entry)
        }
      }
    }
    $frontier=$next
  }
  return @($result.ToArray())
}
function Test-NoriSameProcessInstance([object]$entry) {
  if(!$entry -or !$entry.process){return $false}
  $candidatePid=[int]$entry.process.ProcessId
  $live=Get-CimInstance Win32_Process -Filter "ProcessId=$candidatePid" -ErrorAction SilentlyContinue
  if(!$live){return $false}
  return ($live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks)
}
function Invoke-NoriTaskKillTree([int]$ProcessId) {
  $taskkillPath=Join-Path $env:SystemRoot 'System32\taskkill.exe'
  if(-not(Test-Path -LiteralPath $taskkillPath -PathType Leaf)){return -1}
  try{
    $taskkill=Start-Process -FilePath $taskkillPath -ArgumentList @('/PID',[string]$ProcessId,'/T','/F') -PassThru -Wait -WindowStyle Hidden -ErrorAction Stop
    return [int]$taskkill.ExitCode
  }catch{return -1}
}

function Stop-NoriProcessTree([object]$RootProcess) {
  if(!$RootProcess -or !($RootProcess.ProcessId -as [int])){throw 'A verified Nori root process is required.'}
  $rootPid=[int]$RootProcess.ProcessId
  $tracked=@{}
  $initial=@(Get-NoriProcessTree $rootPid)
  if(!$initial.Count -or [int]$initial[0].process.ProcessId -ne $rootPid){throw 'Cannot snapshot the verified Nori process tree.'}
  if($initial[0].process.CreationDate.ToUniversalTime().Ticks -ne $RootProcess.CreationDate.ToUniversalTime().Ticks){throw 'Nori root process identity changed before tree shutdown.'}
  foreach($entry in $initial){$tracked[[int]$entry.process.ProcessId]=$entry}
  # Stop descendants from the leaves upward. Keep creation-time identity for
  # every PID so a recycled PID can never cause an unrelated process to stop.
  foreach($entry in @($initial | Where-Object {$_.depth -gt 0} | Sort-Object depth -Descending)){
    if(Test-NoriSameProcessInstance $entry){
      Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
    }
  }
  # The OS tree kill is a final race-safe sweep for children created while the
  # descendants were being stopped.
  if(Test-NoriSameProcessInstance $initial[0]){
    [void](Invoke-NoriTaskKillTree $rootPid)
  }
  for($attempt=0;$attempt -lt 60;$attempt++){
    $rootLive=Get-CimInstance Win32_Process -Filter "ProcessId=$rootPid" -ErrorAction SilentlyContinue
    if($rootLive -and $rootLive.CreationDate.ToUniversalTime().Ticks -eq $RootProcess.CreationDate.ToUniversalTime().Ticks){
      foreach($entry in @(Get-NoriProcessTree $rootPid)){
        $candidatePid=[int]$entry.process.ProcessId
        if(!$tracked.ContainsKey($candidatePid)){$tracked[$candidatePid]=$entry}
      }
      foreach($entry in @($tracked.Values | Where-Object {$_.depth -gt 0} | Sort-Object depth -Descending)){
        if(Test-NoriSameProcessInstance $entry){
          Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
        }
      }
      [void](Invoke-NoriTaskKillTree $rootPid)
    } else {
      foreach($entry in @($tracked.Values | Sort-Object depth -Descending)){
        if(Test-NoriSameProcessInstance $entry){
          Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
        }
      }
    }
    $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_})
    if(!$remaining.Count){return [pscustomobject]@{rootPid=$rootPid;stoppedProcessCount=$tracked.Count;remainingProcessIds=@()}}
    Start-Sleep -Milliseconds 100
  }
  $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
  throw "Nori process tree did not fully stop. Remaining owned PIDs: $($remaining -join ', ')"
}
function Write-NoriState([object]$record){
  New-Item -ItemType Directory -Path $NoriRuntime -Force | Out-Null
  $temporary=Join-Path $NoriRuntime ('nori-process-'+[guid]::NewGuid().ToString('N')+'.tmp')
  try {
    $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $temporary -Encoding UTF8
    Move-Item -LiteralPath $temporary -Destination $NoriState -Force
  } finally {if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force}}
}