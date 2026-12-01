$ErrorActionPreference='Stop'
$NoriRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$NoriData = if($env:NORI_DATA_DIR){if([System.IO.Path]::IsPathRooted($env:NORI_DATA_DIR)){$env:NORI_DATA_DIR}else{Join-Path $NoriRoot $env:NORI_DATA_DIR}}else{Join-Path $NoriRoot 'Data'}
$NoriData = [System.IO.Path]::GetFullPath($NoriData)
$NoriRuntime = Join-Path $NoriData 'Runtime'
$NoriState = Join-Path $NoriRuntime 'nori-process.json'
$NoriServer = [System.IO.Path]::GetFullPath((Join-Path $NoriRoot 'src\server.js'))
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
  if($record.createdUtc){
    $reported=[DateTime]::Parse([string]$record.createdUtc).ToUniversalTime()
    $observed=$actual.CreationDate.ToUniversalTime()
    if([Math]::Abs(($reported-$observed).TotalSeconds) -gt 3){return $null}
  }
  return $actual
}
function Read-NoriStatus {
  $record=Get-NoriRecord
  $instance=Get-NoriIdentity $record
  return [pscustomobject]@{ record=$record; instance=$instance; running=[bool]$instance }
}
function Write-NoriState([object]$record){
  New-Item -ItemType Directory -Path $NoriRuntime -Force | Out-Null
  $temporary=Join-Path $NoriRuntime ('nori-process-'+[guid]::NewGuid().ToString('N')+'.tmp')
  try {
    $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $temporary -Encoding UTF8
    Move-Item -LiteralPath $temporary -Destination $NoriState -Force
  } finally {if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force}}
}
