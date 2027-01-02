param(
  [string]$OutputDir = (Join-Path $PSScriptRoot 'dist'),
  [string]$NodeExe = '',
  [string]$NodeDistributionRoot = '',
  [switch]$NoZip
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $NodeExe) {
  $bundled = Join-Path $root 'Runtime\node.exe'
  if (Test-Path -LiteralPath $bundled -PathType Leaf) { $NodeExe = $bundled }
  else {
    $candidate = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $candidate) { throw 'Pinned Node distribution not found. Provide -NodeExe and -NodeDistributionRoot.' }
    $NodeExe = $candidate.Source
  }
}
$NodeExe = [System.IO.Path]::GetFullPath($NodeExe)
if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) { throw "Node binary missing: $NodeExe" }
& $NodeExe --version | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Selected Node runtime cannot execute' }
$nodeMajor = [int]((& $NodeExe -p 'process.versions.node').Split('.')[0])
if ($nodeMajor -lt 24) { throw 'Nori OngoingUnderstanding uses node:sqlite. Portable Runtime must be Node.js 24+.' }
# Verify the complete pinned Node/npm distribution before packaging, even if the system has npm.
if (-not $NodeDistributionRoot) { $NodeDistributionRoot = Split-Path -Parent $NodeExe }
$NodeDistributionRoot = (Resolve-Path -LiteralPath $NodeDistributionRoot).Path
$npmCli = Join-Path $NodeDistributionRoot 'node_modules\npm\bin\npm-cli.js'
& $NodeExe (Join-Path $root 'scripts\verify-portable-node-runtime.mjs') --distribution $NodeDistributionRoot
if ($LASTEXITCODE -ne 0) { throw 'Pinned Node/npm distribution verification failed. Supply the complete official distribution matching scripts/node-runtime-lock.json.' }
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
  try { & $NodeExe $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Local Computer dependencies could not be installed'} }
  finally { Pop-Location }
}
$creativeVendor = Join-Path $root 'Plugins\CreativeApps\vendor'
if ((Test-Path -LiteralPath (Join-Path $creativeVendor 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path $creativeVendor 'node_modules\@modelcontextprotocol\client'))) {
  Write-Host '[Nori] Installing copied MIT VGate Creative Apps Plugin production dependencies...'
  Push-Location $creativeVendor
  try { & $NodeExe $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Creative Apps MCP dependencies could not be installed'} }
  finally { Pop-Location }
}
$webVendor = Join-Path $root 'Plugins\WebAccess\vendor'
if ((Test-Path -LiteralPath (Join-Path $webVendor 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path $webVendor 'node_modules\playwright-core\package.json'))) {
  Write-Host '[Nori] Installing Web Access Readability/Playwright Core production dependencies...'
  Push-Location $webVendor
  try { & $NodeExe $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Web Access dependencies installation failed'} }
  finally { Pop-Location }
}
$voiceVendor=Join-Path $root 'src\core\voice-input\vendor'
if(-not(Test-Path -LiteralPath (Join-Path $voiceVendor 'node_modules\onnxruntime-node\package.json'))){
  Push-Location $voiceVendor
  try { & $NodeExe $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Voice Input native dependencies installation failed'} } finally {Pop-Location}
}
$items = @('src','web','Plugins','Config','docs','scripts','tests','UtilityScripts','third_party','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','package.json','README.md','Start-Nori.cmd','Stop-Nori.cmd','Status-Nori.cmd','Start-Nori-8898.cmd','Build-Portable.ps1','.gitignore','.gitattributes')
foreach($item in $items) {
  $source = Join-Path $root $item
  if (-not (Test-Path -LiteralPath $source)) { throw "Required source not found: $item" }
  Copy-Item -LiteralPath $source -Destination $stage -Recurse -Force
}
& (Join-Path $root 'scripts\Copy-LocalPythonRuntime.ps1') -SourceRoot $root -PortableRoot $stage -NodeExe $NodeExe
$stagedLocalConfig = Join-Path $stage 'Config\Local.cmd'
if (Test-Path -LiteralPath $stagedLocalConfig) { Remove-Item -LiteralPath $stagedLocalConfig -Force }
$stagedTunnelData = Join-Path $stage 'Data\Runtime\ChatGPT-MCP-Tunnel'
if (Test-Path -LiteralPath $stagedTunnelData) { Remove-Item -LiteralPath $stagedTunnelData -Recurse -Force }
$requiredPortable=@(
  'src\core\chatgpt-mcp\tunnel-settings.js',
  'src\core\instance-lock.js',
  'src\core\safe-suspension.js',
  'src\core\agent.js',
  'src\core\tool-catalog.js',
  'src\core\model-providers.js',
  'src\core\live-voice\native-sts.js',
  'src\core\live-voice\native-agent-provider.js',
  'tests\native-liveagent-http.test.js',
  'tests\live-agent-ui-smoke.mjs',
  'src\core\ollama.js',
  'src\core\durable-tasks.js',
  'src\core\understanding\lifecycle.js',
  'src\core\context-telemetry.js',
  'src\core\auto-rollover.js',
  'src\core\plugin-tools.js',
  'src\core\tool-experience.js',
  'src\server.js',
  'scripts\ChatGPT-MCP-Tunnel.psm1',
  'scripts\Nori-Lifecycle.ps1',
  'scripts\Start-Nori.ps1',
  'scripts\Status-Nori.ps1',
  'scripts\Manage-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Setup-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Start-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Stop-Nori.ps1',
  'scripts\Stop-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Status-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Build-TunnelClient-Runtime.ps1',
  'tests\chatgpt-mcp-tunnel-http.test.js',
  'tests\chatgpt-mcp-tunnel-settings.test.js',
  'tests\chatgpt-mcp-tunnel.test.ps1',
  'tests\chatgpt-mcp-tunnel-contract.test.js',
  'tests\stop-nori-complete-shutdown.test.js',
  'tests\portable-lifecycle-smoke.ps1',
  'tests\portable-relocation-smoke.ps1',
  'tests\tunnel-stop-process-tree-smoke.ps1',
  'tests\instance-lock.test.js',
  'tests\windows-instance-lifecycle-smoke.ps1',
  'docs\CHATGPT_MCP_TUNNEL_TH.md',
  'docs\TOOL_CAPABILITY_AND_DISCOVERY_TH.md',
  'Start-Nori-8898.cmd',
  'tests\model-capability.test.js',
  'tests\model-capability-http.test.js',
  'tests\start-nori-8898.test.js',
  'tests\live-execution-context-ui-smoke.mjs',
  'tests\tool-catalog.test.js',
  'tests\status-nori-auth.test.js',
  'tests\understanding-lifecycle.test.js',
  'tests\ollama-context.test.js',
  'tests\chatgpt-mcp.test.js',
  'docs\PORTABLE_SHUTDOWN_TH.md',
  ('docs\RELEASE_NOTES_v'+$version+'_TH.md'),
  'third_party\tunnel-client\LICENSE',
  'third_party\tunnel-client\SHA256SUMS-v0.0.23.txt',
  'third_party\tunnel-client\BINARY-SHA256.txt',
  'third_party\tunnel-client\VERSION',
  'third_party\tunnel-client\windows-amd64-DEPENDENCY-LICENSES.txt',
  'third_party\tunnel-client\windows-amd64.spdx.json',
  'Plugins\LocalComputer\vendor\modules\browser-chrome.mjs',
  'Plugins\ProviderImages\plugin.json',
  'Plugins\ProviderImages\skill.md',
  'src\core\provider-images.js',
  'src\core\voice-input\index.js',
  'src\core\voice-input\onnx-packages.js',
  'src\core\voice-input\localpython.js',
  'src\core\voice-input\model-imports.js',
  'src\core\voice-input\localpython-host\verify-runtime-source.mjs',
  'web\model-packages-ui.js',
  'Runtime\LocalPython\runtime-manifest.json',
  'src\core\voice-input\vendor\node_modules\onnxruntime-node\bin\napi-v6\win32\x64\onnxruntime_binding.node',
  'src\core\lan-https.js',
  'web\voice-input.js',
  'web\voice-input-worklet.js',
  'tests\provider-image-http.test.js',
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
  if(-not(Test-Path -LiteralPath (Join-Path $stage $relative) -PathType Leaf)){throw "Portable required component missing: $relative"}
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
& (Join-Path $root 'scripts\Copy-PortableNpm.ps1') -NodeDistributionRoot $NodeDistributionRoot -PortableRoot $stage
& (Join-Path $runtimeDir 'node.exe') (Join-Path $stage 'scripts\verify-portable-node-runtime.mjs') --portable $stage
if ($LASTEXITCODE -ne 0) { throw 'Packaged pinned Node/npm verification failed' }
$tunnelRuntime = Join-Path $runtimeDir 'Tunnel'
& (Join-Path $root 'scripts\Build-TunnelClient-Runtime.ps1') -Destination $tunnelRuntime | Out-Host
if (-not (Test-Path -LiteralPath (Join-Path $tunnelRuntime 'tunnel-client.exe') -PathType Leaf)) { throw 'Pinned OpenAI tunnel-client runtime was not built.' }
& (Join-Path $root 'scripts\Build-SearXNG-Runtime.ps1') -Destination (Join-Path $runtimeDir 'SearXNG')
& (Join-Path $root 'scripts\Build-Execution-Runtime.ps1') -Destination (Join-Path $runtimeDir 'Execution') -BasePythonDirectory (Join-Path $runtimeDir 'SearXNG\Python')
& (Join-Path $root 'scripts\Build-NoriBrowserWindow.ps1') -Destination (Join-Path $runtimeDir 'Execution')
Push-Location $stage
try {
  & (Join-Path $runtimeDir 'node.exe') --test tests/execution-job-runner.test.js tests/execution-workspace.test.js tests/execution-workspace-integration.test.js tests/nori-cortex-continuity.test.js tests/nori-computer.test.js tests/nori-computer-input.test.js tests/browser-profile.test.js tests/web-egress.test.js tests/native-window-stream.test.js tests/nori-computer-native-stream.test.js tests/nori-computer-native-http.test.js tests/nori-computer-http.test.js tests/nori-computer-mcp.test.js tests/small-context-efficiency.test.js tests/subagent-admission-review.test.js tests/execution-round-adaptation.test.js tests/provider-images.test.js tests/provider-image-http.test.js tests/provider-image-packaging.test.js tests/voice-input-core.test.js tests/onnx-model-packages.test.js tests/localpython-voice.test.js tests/voice-input-http.test.js tests/lan-https.test.js tests/role-settings.test.js
  if($LASTEXITCODE -ne 0){throw 'Staged Execution Workspace qualification failed'}
} finally {Pop-Location}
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
  'browser-chrome-launch-handoff.test.js',
  'chatgpt-mcp-tunnel-settings.test.js',
  'stop-nori-complete-shutdown.test.js',
  'instance-lock.test.js',
  'chatgpt-mcp-tunnel-http.test.js',
  'native-livetalk-http.test.js',
  'native-liveagent-http.test.js',
  'native-agent-provider.test.js',
  'localpython-alias-guard.test.js'
) | ForEach-Object {Join-Path $stage ('tests\'+$_)}
& (Join-Path $runtimeDir 'node.exe') --test --test-concurrency=1 @safeSuspensionTests
if($LASTEXITCODE -ne 0){throw 'Packaged Safe Suspension, Tool Discovery or Browser lifecycle regression failed'}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\chatgpt-mcp-tunnel.test.ps1') -PortableRoot $stage
if($LASTEXITCODE -ne 0){throw 'Packaged ChatGPT-MCP Tunnel credential/profile/runtime acceptance test failed'}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\windows-process-tree-stop-smoke.ps1')
if($LASTEXITCODE -ne 0){throw 'Packaged Windows process-tree shutdown smoke test failed'}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\tunnel-stop-process-tree-smoke.ps1')
if($LASTEXITCODE -ne 0){throw 'Packaged detached Tunnel process-tree shutdown smoke test failed'}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\windows-instance-lifecycle-smoke.ps1')
if($LASTEXITCODE -ne 0){throw 'Packaged single-instance and missing-state lifecycle smoke test failed'}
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
$previousPlaywrightBrowsersPath=$env:PLAYWRIGHT_BROWSERS_PATH
try{
  $env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $runtimeDir 'Browsers'
  Push-Location $stage
  try{
    & (Join-Path $runtimeDir 'node.exe') 'tests\live-execution-context-ui-smoke.mjs'
    if($LASTEXITCODE -ne 0){throw 'Packaged Context and Model Tool Calling UI smoke test failed'}
  }finally{Pop-Location}
}finally{$env:PLAYWRIGHT_BROWSERS_PATH=$previousPlaywrightBrowsersPath}
& (Join-Path $runtimeDir 'node.exe') (Join-Path $stage 'tests\portable-node-npm-smoke.mjs') $stage
if ($LASTEXITCODE -ne 0) { throw 'Packaged offline Node/npm and workspace smoke failed' }
$privateData=@(Get-ChildItem -LiteralPath (Join-Path $stage 'Data') -File -Recurse -Force -ErrorAction SilentlyContinue)
if($privateData.Count){throw 'Packaged Data contains files after acceptance test; refusing to distribute'}
if (-not $NoZip) {
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tar) {
    Write-Host '[Nori] Packaging Portable ZIP with native tar.exe.'
    & $tar.Source -a -c -f $zip -C $buildRoot 'Nori-Portable-Windows-x64'
    if($LASTEXITCODE -ne 0){
      if(Test-Path -LiteralPath $zip){Remove-Item -LiteralPath $zip -Force}
      Write-Warning '[Nori] Native ZIP packaging failed; falling back to Compress-Archive.'
      Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Fastest
    }
  } else {
    Write-Host '[Nori] tar.exe unavailable; using Compress-Archive Fastest.'
    Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Fastest
  }
  try {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\portable-lifecycle-smoke.ps1') -Archive $zip
    if($LASTEXITCODE -ne 0){throw 'Portable ZIP extract/start/stop/move/restart acceptance failed'}
  } catch {
    if(Test-Path -LiteralPath $zip){Remove-Item -LiteralPath $zip -Force}
    throw
  }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash
  Write-Host "Portable ZIP: $zip"
  Write-Host "SHA256: $hash"
}
Write-Host "Portable folder: $stage"