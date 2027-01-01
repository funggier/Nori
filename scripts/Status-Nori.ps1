. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')
$status=Read-NoriStatus
if($status.running){
  Write-Host "[Nori] RUNNING PID=$($status.record.processId)"
  Write-Host "[Nori] Root: $NoriRoot"
  Write-Host "[Nori] URL: $($status.record.url)"
  try {
    $headers=@{}
    $uri=[Uri]$status.record.url
    if($uri.Host -notin @('localhost','127.0.0.1','::1')){
      $secret=$env:NORI_LAN_PASSWORD
      if(!$secret){
        $secretFile=Join-Path $NoriRuntime 'lan-password.txt'
        if(Test-Path -LiteralPath $secretFile -PathType Leaf){
          $secret=[IO.File]::ReadAllText($secretFile).TrimEnd([char[]]@([char]13,[char]10))
        }
      }
      if(!$secret){$secret=Get-NoriLanPassword -Port $uri.Port;if(!$secret){throw 'LAN password is missing. Check Config/Local.cmd, Data/Runtime/lan-password.txt, or one unambiguous Start-Nori-*.cmd launcher.'}}
      $basic='nori:'+$secret
      $headers['Authorization']='Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($basic))
    }
    $response=Invoke-NoriApiJson -Url ($status.record.url+'/api/health') -Headers $headers -TimeoutSec 2 -CaFile ([string]$status.record.tlsCaFile)
    if(Test-NoriApiIdentity $response ([int]$status.record.processId)){Write-Host "[Nori] API: HEALTHY (version=$($response.version))"}
    else{Write-Warning '[Nori] API responded but not healthy'}
  } catch {Write-Warning "[Nori] API not reachable: $($_.Exception.Message)"}
} else {
  Write-Host '[Nori] STOPPED'
  if($status.record){Write-Warning 'Stale/mismatched process state; no unrelated process was touched.'}
}
Write-Host "[Nori] Data: $NoriData"
