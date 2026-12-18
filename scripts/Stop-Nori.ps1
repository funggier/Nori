. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if(!$status.running){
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
Write-Host "[Nori] Stopping owned Nori process tree rooted at PID $($rootProcess.ProcessId) ..."
$treeResult=Stop-NoriProcessTree $rootProcess
if(Get-NoriIdentity $status.record){throw 'Nori Core is still running after process-tree shutdown.'}
if(Test-Path -LiteralPath $NoriState){Remove-Item -LiteralPath $NoriState -Force}
Write-Host "[Nori] STOPPED successfully. Verified shutdown of $($treeResult.stoppedProcessCount) owned process(es). External Ollama was not stopped."
