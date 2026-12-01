. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if(!$status.running){
  Write-Host '[Nori] STOPPED: no running Nori process owned by this folder.'
  if($status.record){Write-Warning 'State exists but process identity does not match. No process was terminated.'}
  exit 0
}
$processId=[int]$status.record.processId
$secondCheck=Get-NoriIdentity $status.record
if(!$secondCheck){throw 'Process identity changed before termination; refusing to stop.'}
Write-Host "[Nori] Stopping owned Nori instance PID $processId ... "
& taskkill.exe /PID $processId /T /F | Out-Host
$taskkillExit=$LASTEXITCODE
for($i=0;$i -lt 20;$i++){
  Start-Sleep -Milliseconds 100
  if(!(Get-NoriIdentity $status.record)){break}
}
if(Get-NoriIdentity $status.record){throw "Access denied or process is still running (taskkill exit $taskkillExit)."}
if(Test-Path -LiteralPath $NoriState){Remove-Item -LiteralPath $NoriState -Force}
Write-Host '[Nori] STOPPED successfully. External Ollama was not stopped.'
