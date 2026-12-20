param(
  [Parameter(Mandatory=$true)][string]$PortableRoot
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PortableRoot -ErrorAction Stop).Path
$parent=Split-Path -Parent $root
if((Split-Path -Leaf $parent) -notmatch '^Portable Acceptance [0-9a-f]{32}$' -or
   (Split-Path -Leaf $root) -ne 'Moved Nori With Spaces'){
  throw 'Destructive stop/move/delete acceptance is restricted to the disposable folder created by Test-Portable-Relocation.ps1.'
}
$old=@{}
foreach($name in @('NORI_HOST','NORI_PORT','NORI_DATA_DIR','NORI_LAN_PASSWORD','NORI_SHUTDOWN_TOKEN')){
  $old[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
}
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$port=[int]$listener.LocalEndpoint.Port
$listener.Stop()
$env:NORI_HOST='127.0.0.1'
$env:NORI_PORT=[string]$port
$env:NORI_DATA_DIR=Join-Path $root 'Data\StopMoveDeleteAcceptance'
. (Join-Path $root 'scripts\Nori-Lifecycle.ps1')
Remove-Item Env:NORI_LAN_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:NORI_SHUTDOWN_TOKEN -ErrorAction SilentlyContinue
$record=$null
$moved=$null
try{
  # Exercise the emergency Process Tree Fallback first by removing only the
  # disposable test instance's shutdown token. The normal authenticated
  # Graceful Shutdown is exercised on a fresh start below.
  & (Join-Path $root 'Start-Nori.cmd')
  if(-not $?) {throw 'Portable Nori failed to start for forced-fallback acceptance.'}
  $record=Get-NoriRecord
  if(-not $record -or -not(Get-NoriIdentity $record)){throw 'Fallback test Nori process identity was not recorded.'}
  $owned=@(Get-NoriProcessTree ([int]$record.processId))
  if(!$owned.Count){throw 'Could not snapshot the fallback test Nori process tree.'}
  $record.shutdownToken=$null
  [IO.File]::WriteAllText($NoriState,($record|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
  & (Join-Path $root 'Stop-Nori.cmd')
  if(-not $?) {throw 'Portable Nori Process Tree Fallback reported failure.'}
  if(Get-NoriIdentity $record){throw 'Portable Nori Core remains running after Process Tree Fallback.'}
  $remaining=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($remaining.Count){throw "Fallback Nori port $port remains listening."}
  foreach($entry in $owned){
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$entry.process.ProcessId)" -ErrorAction SilentlyContinue
    if($live -and $live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks){
      throw "Fallback-owned Nori process remains after Stop: PID $($entry.process.ProcessId)"
    }
  }
  if(Test-Path -LiteralPath $NoriState){throw 'Fallback lifecycle state remains after successful Stop.'}
  Write-Output 'PORTABLE_PROCESS_TREE_FALLBACK_PASS'

  # Start the same relocated application again and prove the preferred
  # authenticated, awaited Graceful Shutdown path independently.
  $record=$null;$owned=@()
  & (Join-Path $root 'Start-Nori.cmd')
  if(-not $?) {throw 'Portable Nori failed to restart for graceful-stop acceptance.'}
  $record=Get-NoriRecord
  if(-not $record -or -not(Get-NoriIdentity $record)){throw 'Graceful test Nori process identity was not recorded.'}
  $owned=@(Get-NoriProcessTree ([int]$record.processId))
  if(!$owned.Count){throw 'Could not snapshot the graceful test Nori process tree.'}
  & (Join-Path $root 'Stop-Nori.cmd')
  if(-not $?) {throw 'Portable Nori Graceful Stop CMD wrapper reported failure.'}
  if(Get-NoriIdentity $record){throw 'Portable Nori Core remains running after Graceful Stop.'}
  $remaining=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($remaining.Count){throw "Portable Nori port $port remains listening after Graceful Stop."}
  foreach($entry in $owned){
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$entry.process.ProcessId)" -ErrorAction SilentlyContinue
    if($live -and $live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks){
      throw "Owned Nori process remains after Graceful Stop: PID $($entry.process.ProcessId)"
    }
  }
  if(Test-Path -LiteralPath $NoriState){throw 'Managed process state file remains after successful Graceful Stop.'}
  $moved=Join-Path $parent ('Moved Nori With Spaces - stopped '+[guid]::NewGuid().ToString('N'))
  Move-Item -LiteralPath $root -Destination $moved -ErrorAction Stop
  if(Test-Path -LiteralPath $root){throw 'Portable root still exists after move.'}
  if(-not(Test-Path -LiteralPath $moved -PathType Container)){throw 'Portable root move destination is missing.'}
  Remove-Item -LiteralPath $moved -Recurse -Force -ErrorAction Stop
  if(Test-Path -LiteralPath $moved){throw 'Moved portable root could not be fully deleted.'}
  Write-Output 'PORTABLE_STOP_MOVE_DELETE_PASS'
}finally{
  if($record -and (Get-NoriIdentity $record) -and (Test-Path -LiteralPath $root)){
    try{& (Join-Path $root 'scripts\Stop-Nori.ps1')|Out-Null}catch{Write-Warning 'Emergency cleanup of disposable acceptance Nori failed.'}
  }
  foreach($name in $old.Keys){
    if($null -eq $old[$name]){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
    else{[Environment]::SetEnvironmentVariable($name,$old[$name],'Process')}
  }
}
