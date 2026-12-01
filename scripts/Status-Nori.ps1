. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if($status.running){
  Write-Host "[Nori] RUNNING PID=$($status.record.processId)"
  Write-Host "[Nori] Root: $NoriRoot"
  Write-Host "[Nori] URL: $($status.record.url)"
  try {
    $response=Invoke-RestMethod -Uri ($status.record.url+'/api/health') -TimeoutSec 2
    if($response.ok -and [int]$response.processId -eq [int]$status.record.processId){Write-Host "[Nori] API: HEALTHY (version=$($response.version))"}
    else{Write-Warning '[Nori] API responded but not healthy'}
  } catch {Write-Warning "[Nori] API not reachable: $($_.Exception.Message)"}
} else {
  Write-Host '[Nori] STOPPED'
  if($status.record){Write-Warning 'Stale/mismatched process state; no unrelated process was touched.'}
}
Write-Host "[Nori] Data: $NoriData"
