. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if(!$status.running){
  if($status.unverified.Count){throw 'A process is running this installation server entry point, but its executable identity could not be verified. Refusing to report STOPPED or terminate it.'}
  Write-Host '[Nori] STOPPED: no running Nori process owned by this folder.'
  if($status.record){Write-Warning 'State exists but process identity does not match. No process was terminated.'}
  exit 0
}
$rootProcess=$status.instance
$secondCheck=Get-NoriIdentity $status.record
if(!$secondCheck -or [int]$secondCheck.ProcessId -ne [int]$rootProcess.ProcessId -or
   $secondCheck.CreationDate.ToUniversalTime().Ticks -ne $rootProcess.CreationDate.ToUniversalTime().Ticks){
  throw 'Process identity changed before termination; refusing to stop.'
}
$owned=@(Get-NoriProcessTree ([int]$rootProcess.ProcessId))
if(!$owned.Count -or $owned[0].process.CreationDate.ToUniversalTime().Ticks -ne $rootProcess.CreationDate.ToUniversalTime().Ticks){
  throw 'Cannot snapshot the verified Nori process tree.'
}
$shutdownMode='forced_fallback'
if($status.record.shutdownToken){
  try{
    $headers=@{'X-Nori-Shutdown-Token'=[string]$status.record.shutdownToken}
    $base=[string]$status.record.url
    $uri=[Uri]$base
    if($uri.Host -notin @('localhost','127.0.0.1','::1','[::1]')){
      $secret=$env:NORI_LAN_PASSWORD
      $secretFile=Join-Path $NoriRuntime 'lan-password.txt'
      if(!$secret -and (Test-Path -LiteralPath $secretFile -PathType Leaf)){
        $secret=[IO.File]::ReadAllText($secretFile).TrimEnd([char[]]@([char]13,[char]10))
      }
      if(!$secret){throw 'LAN shutdown requires the local Nori LAN password.'}
      $basic='nori:'+$secret
      $headers['Authorization']='Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($basic))
    }
    $response=Invoke-RestMethod -Method Post -Uri ($base.TrimEnd('/')+'/api/shutdown') -Headers $headers -TimeoutSec 4 -UseBasicParsing
    if($response.ok -and $response.shutdown -in @('accepted','already_requested')){
      $shutdownMode='graceful'
      Write-Host '[Nori] Graceful shutdown requested; waiting for Browser, Plugin and Runtime cleanup...'
    }
  }catch{
    Write-Warning ('Graceful shutdown request was not confirmed; using verified process-tree fallback: '+$_.Exception.Message)
  }
}
if($shutdownMode -eq 'graceful'){
  for($attempt=0;$attempt -lt 150;$attempt++){
    if(-not(Get-NoriIdentity $status.record)){break}
    Start-Sleep -Milliseconds 100
  }
}
if(Get-NoriIdentity $status.record){
  Write-Host "[Nori] Stopping owned Nori process tree rooted at PID $($rootProcess.ProcessId) ..."
  $treeResult=Stop-NoriProcessTree $rootProcess
  $stoppedCount=[int]$treeResult.stoppedProcessCount
}else{
  # Graceful Core exit should close every managed child. Sweep only the
  # creation-time identities captured beneath this exact Nori root.
  $tracked=@{}
  foreach($entry in $owned){$tracked[[int]$entry.process.ProcessId]=$entry}
  for($attempt=0;$attempt -lt 60;$attempt++){
    # After the Core exits, never discover descendants by ParentProcessId:
    # Windows may already have recycled a parent PID for an unrelated process.
    # Only the PID + CreationTime identities captured while Nori was alive
    # are eligible for this post-graceful cleanup sweep.
    foreach($entry in @($tracked.Values | Sort-Object depth -Descending)){
      if(Test-NoriSameProcessInstance $entry){
        Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
      }
    }
    $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_})
    if(!$remaining.Count){break}
    Start-Sleep -Milliseconds 100
  }
  $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
  if($remaining.Count){throw "Nori exited but owned child processes remain: $($remaining -join ', ')"}
  $stoppedCount=$tracked.Count
}
if(Get-NoriIdentity $status.record){throw 'Nori Core is still running after process-tree shutdown.'}
$remainingOwned=@($owned | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
if($remainingOwned.Count){throw "Nori still owns running child processes: $($remainingOwned -join ', ')"}
# Recheck the recorded listener port after process shutdown. Never terminate a
# new listener that reused the port; only fail when the exact captured Nori
# process instance still owns that listening socket.
if($status.record.url){
  $noriUri=[Uri]$status.record.url
  $portListeners=@(Get-NetTCPConnection -State Listen -LocalPort $noriUri.Port -ErrorAction SilentlyContinue)
  foreach($listener in $portListeners){
    $owner=@($owned | Where-Object {[int]$_.process.ProcessId -eq [int]$listener.OwningProcess} | Select-Object -First 1)
    if($owner.Count -and (Test-NoriSameProcessInstance $owner[0])){
      throw "Nori listener remains on port $($noriUri.Port), owned by verified PID $($listener.OwningProcess)."
    }
  }
  if($portListeners.Count){
    Write-Warning "Port $($noriUri.Port) is now owned by another process; it was not stopped."
  }else{
    Write-Host "[Nori] Verified listener port $($noriUri.Port) is released."
  }
}
if(Test-Path -LiteralPath $NoriState){Remove-Item -LiteralPath $NoriState -Force}
# Remove only this installation's lock, and only after the original PID is gone.
$instanceLockPath=Join-Path $NoriRoot 'Data\Runtime\nori-instance.lock'
if(Test-Path -LiteralPath $instanceLockPath -PathType Leaf){
  try{
    $lockRecord=Get-Content -LiteralPath $instanceLockPath -Raw -Encoding UTF8|ConvertFrom-Json
    if([int]$lockRecord.pid -eq [int]$rootProcess.ProcessId -and
       [string]::Equals([string]$lockRecord.root,$NoriRoot,[StringComparison]::OrdinalIgnoreCase)){
      $pidAfterStop=Get-CimInstance Win32_Process -Filter "ProcessId=$($rootProcess.ProcessId)" -ErrorAction SilentlyContinue
      if(!$pidAfterStop){Remove-Item -LiteralPath $instanceLockPath -Force}
      else{Write-Warning 'Instance lock retained because the original PID is occupied; it was not safe to remove.'}
    }
  }catch{Write-Warning ('Could not reconcile the instance lock: '+$_.Exception.Message)}
}
Write-Host "[Nori] STOPPED successfully. Verified shutdown of $stoppedCount owned process(es) ($shutdownMode). External Ollama and unrelated browser profiles were not stopped."
