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
# Always retain a PID and creation-time identity, scoped to the current portable root.
$child=Start-Process -FilePath $node -ArgumentList @(('"' + $NoriServer + '"')) -WorkingDirectory $NoriRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $logOut -RedirectStandardError $logErr
$created=$null
for($i=0;$i -lt 30;$i++){
  Start-Sleep -Milliseconds 100
  $live=Get-CimInstance Win32_Process -Filter "ProcessId=$($child.Id)" -ErrorAction SilentlyContinue
  if(!$live){$detail=if(Test-Path -LiteralPath $logErr){Get-Content -LiteralPath $logErr -Raw}else{''};throw "Nori exited during startup. $detail"}
  if(!$created){$created=$live.CreationDate.ToUniversalTime().ToString('o')}
  try {
    $ping=Invoke-RestMethod -Uri "http://127.0.0.1:$portNumber/api/health" -TimeoutSec 1
    if($ping.ok -and [int]$ping.processId -eq $child.Id -and [string]::Equals([string]$ping.instanceRoot.TrimEnd('\'),[string]$NoriRoot.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)){
      $record=[pscustomobject]@{
        processId=$child.Id;createdUtc=$created;root=$NoriRoot;server=$NoriServer
        url="http://127.0.0.1:$portNumber";createdAt=(Get-Date).ToUniversalTime().ToString('o')
      }
      Write-NoriState $record
      Write-Host "[Nori] STARTED (PID $($child.Id))."
      Write-Host "[Nori] URL: $($record.url)"
      Write-Host "[Nori] Data: $NoriData"
      Write-Host "[Nori] Log: $logOut"
      exit 0
    }
  } catch {}
}
# If another process held the port, never misidentify it as this child:
$check=Get-CimInstance Win32_Process -Filter "ProcessId=$($child.Id)" -ErrorAction SilentlyContinue
if($check){& taskkill.exe /PID $child.Id /T /F | Out-Null}
$details=if(Test-Path -LiteralPath $logErr){Get-Content -LiteralPath $logErr -Raw}else{''}
throw "Nori did not become healthy: $details"
