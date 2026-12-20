param(
  [string]$OutputDir = (Join-Path $PSScriptRoot 'dist'),
  [string]$NodeExe = '',
  [switch]$NoZip
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $NodeExe) {
  $candidate = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $candidate) { throw 'node.exe not found. Build requires Node.js 24+ or pass -NodeExe.' }
  $NodeExe = $candidate.Source
}
$NodeExe = [System.IO.Path]::GetFullPath($NodeExe)
if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) { throw "Node binary missing: $NodeExe" }
& $NodeExe --version | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Selected Node runtime cannot execute' }
$nodeMajor = [int]((& $NodeExe -p 'process.versions.node').Split('.')[0])
if ($nodeMajor -lt 24) { throw 'Nori OngoingUnderstanding uses node:sqlite. Portable Runtime must be Node.js 24+.' }
$buildRoot = [System.IO.Path]::GetFullPath($OutputDir)
$stage = Join-Path $buildRoot 'Nori-Portable-Windows-x64'
$manifest = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = [string]$manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$') { throw 'Invalid Nori package version' }
$zip = Join-Path $buildRoot ('Nori-v'+$version+'-Portable-Windows-x64.zip')
if ($stage.StartsWith(($root.TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase) -eq $false) {
  throw 'OutputDir must be under the Nori project directory for safe packaging.'
}
New-Item -ItemType Directory -Force -Path $buildRoot | Out-Null
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$vendor = Join-Path $root 'Plugins\LocalComputer\vendor'
if ((Test-Path -LiteralPath (Join-Path $vendor 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path $vendor 'node_modules\@modelcontextprotocol\sdk'))) {
  Write-Host '[Nori] Installing copied MIT LConnect Plugin dependencies for build...'
  Push-Location $vendor
  try { & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Local Computer dependencies could not be installed'} }
  finally { Pop-Location }
}
$creativeVendor = Join-Path $root 'Plugins\CreativeApps\vendor'
if ((Test-Path -LiteralPath (Join-Path $creativeVendor 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path $creativeVendor 'node_modules\@modelcontextprotocol\client'))) {
  Write-Host '[Nori] Installing copied MIT VGate Creative Apps Plugin production dependencies...'
  Push-Location $creativeVendor
  try { & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Creative Apps MCP dependencies could not be installed'} }
  finally { Pop-Location }
}
$webVendor = Join-Path $root 'Plugins\WebAccess\vendor'
if ((Test-Path -LiteralPath (Join-Path $webVendor 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path $webVendor 'node_modules\playwright-core\package.json'))) {
  Write-Host '[Nori] Installing Web Access Readability/Playwright Core production dependencies...'
  Push-Location $webVendor
  try { & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Web Access dependencies installation failed'} }
  finally { Pop-Location }
}
$items = @('src','web','Plugins','Config','docs','scripts','tests','third_party','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','package.json','README.md','Start-Nori.cmd','Stop-Nori.cmd','Status-Nori.cmd','Build-Portable.ps1','.gitignore')
foreach($item in $items) {
  $source = Join-Path $root $item
  if (-not (Test-Path -LiteralPath $source)) { throw "Required source not found: $item" }
  Copy-Item -LiteralPath $source -Destination $stage -Recurse -Force
}
$requiredPortable=@(
  'src\core\safe-suspension.js',
  'src\core\agent.js',
  'src\core\plugin-tools.js',
  'src\core\tool-experience.js',
  'src\server.js',
  'Plugins\LocalComputer\vendor\modules\browser-chrome.mjs',
  'tests\safe-suspension.test.js',
  'tests\safe-suspension-http.test.js',
  'tests\safe-suspension-approval-http.test.js',
  'tests\safe-suspension-stale-approval-replay.test.js',
  'tests\safe-suspension-tool-http.test.js',
  'tests\safe-suspension-browser-integration.test.js',
  'tests\browser-chrome-launch-handoff.test.js',
  'tests\tool-discovery-recovery.test.js',
  'tests\tool-experience.test.js',
  'tests\analysis-intent-guard.test.js'
)
foreach($relative in $requiredPortable){
  if(-not(Test-Path -LiteralPath (Join-Path $stage $relative) -PathType Leaf)){throw "Portable Safe Suspension component missing: $relative"}
}
$runtimeDir = Join-Path $stage 'Runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
Copy-Item -LiteralPath $NodeExe -Destination (Join-Path $runtimeDir 'node.exe') -Force
# Redistribute the official license of the bundled Node.js executable.
$nodeLicense = Join-Path $root 'third_party\nodejs\LICENSE'
$nodeVersionFile = Join-Path $root 'third_party\nodejs\VERSION'
if (-not (Test-Path -LiteralPath $nodeLicense -PathType Leaf)) { throw 'Missing Node.js runtime license: third_party/nodejs/LICENSE' }
if (-not (Test-Path -LiteralPath $nodeVersionFile -PathType Leaf)) { throw 'Missing Node.js license version manifest' }
$licensedNodeVersion = (Get-Content -LiteralPath $nodeVersionFile -Raw).Trim()
$actualNodeVersion = (& $NodeExe --version).Trim()
if ($actualNodeVersion -ne $licensedNodeVersion) { throw "Bundled Node.js version $actualNodeVersion differs from licensed version $licensedNodeVersion. Update third_party/nodejs/LICENSE from the official matching Node.js tag and the VERSION file before building." }
Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $runtimeDir 'LICENSE-Node.js.txt') -Force
& (Join-Path $root 'scripts\Build-SearXNG-Runtime.ps1') -Destination (Join-Path $runtimeDir 'SearXNG')
& (Join-Path $root 'scripts\Build-Attachments-Runtime.ps1') -Destination (Join-Path $runtimeDir 'Attachments') -BuildNode (Join-Path $runtimeDir 'node.exe')
$browserDir = Join-Path $root 'Runtime\Browsers'
if(-not(Test-Path -LiteralPath $browserDir)){
  throw 'Missing bundled Chromium: install it inside Nori Runtime/Browsers before building the complete portable package.'
}
Copy-Item -LiteralPath $browserDir -Destination (Join-Path $runtimeDir 'Browsers') -Recurse -Force
# Playwright's installation registry contains machine-specific absolute paths
# and is not required for bundled browser execution after relocation.
$browserInstallRegistry=Join-Path $runtimeDir 'Browsers\.links'
if(Test-Path -LiteralPath $browserInstallRegistry){Remove-Item -LiteralPath $browserInstallRegistry -Recurse -Force}
Get-ChildItem -LiteralPath (Join-Path $runtimeDir 'Browsers') -Filter 'debug.log' -File -Recurse -ErrorAction SilentlyContinue | Remove-Item -Force
$browserCheck = & (Join-Path $root 'scripts\Assert-BundledChromium.ps1') -PortableRoot $stage
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'Data') | Out-Null
# Do not copy source Data, credentials, local overrides, or Git history.
$localCmd = Join-Path $stage 'Config\Local.cmd'
if (Test-Path -LiteralPath $localCmd) { Remove-Item -LiteralPath $localCmd -Force }
& (Join-Path $runtimeDir 'node.exe') --check (Join-Path $stage 'src\server.js')
if ($LASTEXITCODE -ne 0) { throw 'Packaged runtime failed server syntax check' }
& (Join-Path $runtimeDir 'node.exe') (Join-Path $stage 'tests\portable-bundled-browser-smoke.mjs') $stage
if($LASTEXITCODE -ne 0){throw 'Bundled Chromium failed the packaged launch smoke test'}
$safeSuspensionTests=@(
  'safe-suspension.test.js',
  'safe-suspension-http.test.js',
  'safe-suspension-approval-http.test.js',
  'safe-suspension-stale-approval-replay.test.js',
  'safe-suspension-tool-http.test.js',
  'tool-discovery-recovery.test.js',
  'tool-experience.test.js',
  'analysis-intent-guard.test.js',
  'agent-loop-changed-args.test.js',
  'agent-loop-no-progress.test.js',
  'agent-loop-progress-reset.test.js',
  'browser-chrome-launch-handoff.test.js'
) | ForEach-Object {Join-Path $stage ('tests\'+$_)}
& (Join-Path $runtimeDir 'node.exe') --test --test-concurrency=1 @safeSuspensionTests
if($LASTEXITCODE -ne 0){throw 'Packaged Safe Suspension, Tool Discovery or Browser lifecycle regression failed'}
$previousBrowserE2E=$env:NORI_RUN_BROWSER_E2E
$previousTestChromeBinary=$env:NORI_TEST_CHROME_BINARY
try{
  $env:NORI_RUN_BROWSER_E2E='1'
  $env:NORI_TEST_CHROME_BINARY=Join-Path $runtimeDir ('Browsers\chromium-'+$browserCheck.chromiumRevision+'\chrome-win64\chrome.exe')
  & (Join-Path $runtimeDir 'node.exe') --test (Join-Path $stage 'tests\safe-suspension-browser-integration.test.js')
  if($LASTEXITCODE -ne 0){throw 'Packaged real LocalComputer Browser Safe Suspension integration failed'}
}finally{
  $env:NORI_RUN_BROWSER_E2E=$previousBrowserE2E
  $env:NORI_TEST_CHROME_BINARY=$previousTestChromeBinary
}
$privateData=@(Get-ChildItem -LiteralPath (Join-Path $stage 'Data') -File -Recurse -Force -ErrorAction SilentlyContinue)
if($privateData.Count){throw 'Packaged Data contains files after acceptance test; refusing to distribute'}
if (-not $NoZip) {
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Optimal
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash
  Write-Host "Portable ZIP: $zip"
  Write-Host "SHA256: $hash"
}
Write-Host "Portable folder: $stage"