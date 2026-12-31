param([string]$DataDirectory,[ValidateSet('Restart','Stop')][string]$Action='Restart',[ValidateSet('Unchanged','On','Off')][string]$IGpu='Unchanged',[switch]$ParallelOff,[ValidateSet('Unchanged','On','Off')][string]$MaxLoadedModels='Unchanged',[switch]$PrintOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $DataDirectory) { $DataDirectory = $env:NORI_DATA_DIR }
if (-not $DataDirectory) { $DataDirectory = Join-Path $root 'Data' }
if (-not [IO.Path]::IsPathRooted($DataDirectory)) { $DataDirectory = Join-Path $root $DataDirectory }
$settings = Join-Path $DataDirectory 'Global\model-providers.json'
$parallel = 1
if ($Action -eq 'Restart' -and -not $ParallelOff -and (Test-Path -LiteralPath $settings)) {
  $config = Get-Content -Raw -LiteralPath $settings -Encoding UTF8 | ConvertFrom-Json
  if ($null -ne $config.scheduler.ollamaPerModel) {
    $selected = $config.scheduler.ollamaPerModel
    if ($selected -isnot [int] -and $selected -isnot [long]) { throw 'Nori Ollama per-model parallel limit must be an integer.' }
    if ($selected -lt 1 -or $selected -gt 32) { throw 'Nori Ollama per-model parallel limit must be 1 to 32.' }
    $parallel = $selected
  }
}
if ($Action -eq 'Restart') { Write-Host "OLLAMA_NUM_PARALLEL=$parallel"; Write-Host "iGPU=$IGpu"; Write-Host "MaxLoadedModels=$MaxLoadedModels" }
if ($PrintOnly) { Write-Host "Action=$Action"; exit 0 }
$exe = (Get-Command ollama.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $exe) { $candidate = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'; if (Test-Path -LiteralPath $candidate) { $exe=$candidate } }
if (-not $exe) { Write-Host 'Ollama was not found. Install Ollama or add it to PATH.'; exit 3 }
$exe = [IO.Path]::GetFullPath($exe)
$endpoint = $env:OLLAMA_HOST
if (-not $endpoint) { $endpoint='http://127.0.0.1:11434' }
if ($endpoint -notmatch '^\w+://') { $endpoint='http://'+$endpoint }
$uri = [Uri]$endpoint
$port = if ($uri.IsDefaultPort) { 11434 } else { $uri.Port }
$localAddresses = @('localhost','127.0.0.1','0.0.0.0','::','::1') + @(Get-NetIPAddress -ErrorAction Stop | Select-Object -ExpandProperty IPAddress)
if ($uri.Host.Trim('[',']') -notin $localAddresses) { throw 'The configured Ollama host is remote. Run this launcher on the computer hosting Ollama; no remote process will be stopped.' }
function Get-ListenerIds { @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }
$owners=Get-ListenerIds
if ($owners.Count -gt 1) { throw 'More than one process is listening on the configured port. Nothing was stopped.' }
if ($owners.Count -eq 1) {
  $serverPid=[int]$owners[0]
  $server=Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid"
  if (-not $server -or -not $server.ExecutablePath -or [IO.Path]::GetFullPath($server.ExecutablePath) -ine $exe) {
    throw "Port $port is owned by a different or unverified program. Nothing was stopped."
  }
  Write-Host "Stopping verified Ollama Server PID $serverPid. Active Ollama requests may be interrupted."
  # The Windows tray application may relaunch its server. Stop only its verified
  # same-installation parent, never other clients or an unrelated process.
  $parent=Get-CimInstance Win32_Process -Filter "ProcessId=$($server.ParentProcessId)"
  $tray=Join-Path (Split-Path -Parent $exe) 'ollama app.exe'
  if ($parent -and $parent.ExecutablePath -and [IO.Path]::GetFullPath($parent.ExecutablePath) -ieq $tray) {
    Stop-Process -Id $parent.ProcessId -ErrorAction Stop
  }
  if (Get-Process -Id $serverPid -ErrorAction SilentlyContinue) {
    # Revalidate identity immediately before terminating the exact process tree.
    $same=Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid"
    if ($same.ExecutablePath -ine $server.ExecutablePath -or $same.CreationDate -ne $server.CreationDate) { throw 'Ollama process identity changed. Stop cancelled.' }
    & taskkill.exe /PID $serverPid /T /F | Out-Host
    if ($LASTEXITCODE -ne 0 -and (Get-Process -Id $serverPid -ErrorAction SilentlyContinue)) { throw 'Could not stop the verified Ollama server.' }
  }
  $deadline=(Get-Date).AddSeconds(15)
  while ((Get-ListenerIds).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
  if ((Get-ListenerIds).Count -gt 0) { throw 'Ollama listener did not close. A new server was not started.' }
} else { Write-Host 'No Ollama listener found.' }
if ($Action -eq 'Stop') { Write-Host 'Verified local Ollama listener is stopped.'; exit 0 }
$env:OLLAMA_NUM_PARALLEL = [string]$parallel
if ($MaxLoadedModels -eq 'On') { $env:OLLAMA_MAX_LOADED_MODELS='3'; Write-Host 'OLLAMA_MAX_LOADED_MODELS=3' }
if ($MaxLoadedModels -eq 'Off') { Remove-Item Env:OLLAMA_MAX_LOADED_MODELS -ErrorAction SilentlyContinue; Write-Host 'OLLAMA_MAX_LOADED_MODELS unset (Ollama default)' }
if ($IGpu -eq 'On') { $env:OLLAMA_IGPU_ENABLE='1'; $env:OLLAMA_VULKAN='1' }
if ($IGpu -eq 'Off') { $env:OLLAMA_IGPU_ENABLE='0'; $env:OLLAMA_VULKAN='0' }
Write-Host 'Existing host, model location and other settings are inherited.'
Write-Host 'Press Ctrl+C to stop this Ollama server when safe.'
& $exe serve
exit $LASTEXITCODE
