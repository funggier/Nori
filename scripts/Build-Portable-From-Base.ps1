param(
  [Parameter(Mandatory=$true)][string]$BasePortableDirectory,
  [string]$NodeDistributionRoot = '',
  [string]$OutputRoot = ''
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$manifest=Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version=[string]$manifest.version
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid Nori package version'}
$base=(Resolve-Path -LiteralPath $BasePortableDirectory).Path
$requiredBase=@(
  'Runtime\node.exe',
  'Runtime\LICENSE-Node.js.txt',
  'Plugins\WebAccess\vendor',
  'Plugins\LocalComputer\vendor',
  'Plugins\CreativeApps\vendor',
  'third_party'
)
foreach($file in $requiredBase){
  if(-not(Test-Path -LiteralPath (Join-Path $base $file))){throw "Missing base portable component: $file"}
}
$baseData=Join-Path $base 'Data'
if(Test-Path -LiteralPath $baseData){
  $unexpected=@(Get-ChildItem -LiteralPath $baseData -Recurse -Force -File |
    Where-Object {$_.Name -ne '.gitkeep'})
  if($unexpected.Count -ne 0){throw 'Base portable contains user Data; refusing to package'}
}
$dist=if($OutputRoot){[IO.Path]::GetFullPath($OutputRoot)}else{Join-Path $root 'dist'}
# Build in a unique staging root; do not delete Chromium runtimes in other
# staging folders, which may legitimately be in use by another process.
$buildRoot=Join-Path $dist ('Build-'+$version+'-'+[guid]::NewGuid().ToString('N'))
$stage=Join-Path $buildRoot 'Nori-Portable-Windows-x64'
$releaseDir=Join-Path $dist ('Release-'+$version+'-'+[guid]::NewGuid().ToString('N'))
$zip=Join-Path $releaseDir ('Nori-v'+$version+'-Portable-Windows-x64.zip')
New-Item -ItemType Directory -Force -Path $stage | Out-Null
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$voiceVendor=Join-Path $root 'src\core\voice-input\vendor'
if(-not(Test-Path -LiteralPath (Join-Path $voiceVendor 'node_modules\onnxruntime-node\package.json'))){
  Push-Location $voiceVendor
  try { & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE -ne 0){throw 'Voice Input native dependencies installation failed'} } finally {Pop-Location}
}
$sourceFolders=@('src','web','docs','scripts','tests','UtilityScripts')
# Source-owned directories come from the checkout so deleted files cannot
# survive an upgrade of the base archive.
$excluded=@('Data','Backups','Manager','Development','Runtime\SearXNG','Runtime\Execution','Runtime\Attachments','Runtime\LocalPython','Runtime\node_modules\npm','third_party\attachments','Plugins\OngoingUnderstanding')+$sourceFolders | ForEach-Object {Join-Path $base $_}
$excluded+=Join-Path (Join-Path $base 'Runtime') 'Browsers'
& robocopy.exe $base $stage /E /R:1 /W:1 /NFL /NDL /NP /NJH /NJS /XD @excluded | Out-Null
if($LASTEXITCODE -ge 8){throw "Robocopy base runtime failed: $LASTEXITCODE"}
if(-not $NodeDistributionRoot){$NodeDistributionRoot=Join-Path $base 'Runtime'}
& (Join-Path $root 'scripts\Copy-PortableNpm.ps1') -NodeDistributionRoot $NodeDistributionRoot -PortableRoot $stage
& (Join-Path $root 'scripts\Copy-LocalPythonRuntime.ps1') -SourceRoot $root -PortableRoot $stage -NodeExe (Join-Path $base 'Runtime\node.exe')
$legacyTunnelWrappers=@('Setup-Nori-ChatGPT-MCP-Tunnel.cmd','Start-Nori-ChatGPT-MCP-Tunnel.cmd','Status-Nori-ChatGPT-MCP-Tunnel.cmd','Stop-Nori-ChatGPT-MCP-Tunnel.cmd')
foreach($wrapper in $legacyTunnelWrappers){
  $legacyTunnelWrapper=Join-Path $stage $wrapper
  if(Test-Path -LiteralPath $legacyTunnelWrapper){Remove-Item -LiteralPath $legacyTunnelWrapper -Force}
}
$legacyLauncher=Join-Path $stage 'Start-Nori-8898.cmd'

if(Test-Path -LiteralPath $legacyLauncher){Remove-Item -LiteralPath $legacyLauncher -Force}
# Copy the complete Nori-owned Full Chrome and Headless Shell payloads.
$browserManifest=Join-Path (Join-Path (Join-Path (Join-Path $base 'Plugins') 'WebAccess') 'vendor\node_modules\playwright-core') 'browsers.json'
$browserEntries=@((Get-Content -LiteralPath $browserManifest -Raw | ConvertFrom-Json).browsers)
$fullChromium=$browserEntries | Where-Object {$_.name -eq 'chromium'} | Select-Object -First 1
$headlessShell=$browserEntries | Where-Object {$_.name -eq 'chromium-headless-shell'} | Select-Object -First 1
if(-not $fullChromium -or -not $headlessShell -or -not $fullChromium.revision -or -not $headlessShell.revision){throw 'Playwright Full Chromium and Headless Shell revisions are required'}
if([string]$fullChromium.revision -ne [string]$headlessShell.revision){throw 'Full Chromium and Headless Shell revisions differ'}
$browserSource=Join-Path $root 'Runtime\Browsers'
$browserTarget=Join-Path $stage 'Runtime\Browsers'
if(-not(Test-Path -LiteralPath $browserSource)){throw 'Nori source Runtime/Browsers must contain both Full Chrome and Headless Shell'}
if(Test-Path -LiteralPath $browserSource){
  & robocopy.exe $browserSource $browserTarget /E /R:1 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
  if($LASTEXITCODE -ge 8){throw "Robocopy complete Chromium browser resources failed: $LASTEXITCODE"}
}
$browserInstallRegistry=Join-Path $browserTarget '.links'
if(Test-Path -LiteralPath $browserInstallRegistry){Remove-Item -LiteralPath $browserInstallRegistry -Recurse -Force}
Get-ChildItem -LiteralPath $browserTarget -Filter 'debug.log' -Recurse -File -ErrorAction SilentlyContinue |Remove-Item -Force
$browserCheck=& (Join-Path $root 'scripts\Assert-BundledChromium.ps1') -PortableRoot $stage
# Overlay first-party WebAccess sources without touching the self-contained
# vendor node_modules copied from the tested portable base.
$sourceWeb=Join-Path $root 'Plugins\WebAccess'
$targetWeb=Join-Path $stage 'Plugins\WebAccess'
Get-ChildItem -LiteralPath $sourceWeb -File -Recurse | Where-Object {
  $_.FullName -notmatch '\\vendor\\node_modules\\'
} | ForEach-Object {
  $relative=$_.FullName.Substring($sourceWeb.Length+1)
  $target=Join-Path $targetWeb $relative
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Copy-Item -LiteralPath $_.FullName -Destination $target -Force
}
foreach($folder in $sourceFolders){
  Copy-Item -LiteralPath (Join-Path $root $folder) -Destination $stage -Recurse -Force
}
# Keep the verified vendor dependencies and replace the managed plugin code.
foreach($name in @('LocalComputer','CreativeApps')){
  foreach($relative in @('plugin.json','skill.md','README.md','vendor\nori-client.mjs')){
    $file=Join-Path ('Plugins\'+$name) $relative
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stage $file) -Force
  }
}
$localVendor=Join-Path $root 'Plugins\LocalComputer\vendor'
$stagedLocalVendor=Join-Path $stage 'Plugins\LocalComputer\vendor'
Copy-Item -LiteralPath (Join-Path $localVendor 'lconnect-mcp.mjs') -Destination $stagedLocalVendor -Force
Copy-Item -LiteralPath (Join-Path $localVendor 'modules') -Destination $stagedLocalVendor -Recurse -Force
foreach($relative in @('gateway.js','provider-settings.js','provider-settings.d.ts',
                       'provider-connections.js','provider-connections.d.ts','providers\manager.js')){
  $file=Join-Path 'Plugins\CreativeApps\vendor\dist' $relative
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stage $file) -Force
}
$plugin=Join-Path $stage 'Plugins\EpiWeave'
if(Test-Path -LiteralPath $plugin){Remove-Item -LiteralPath $plugin -Recurse -Force}
Copy-Item -LiteralPath (Join-Path $root 'Plugins\EpiWeave') -Destination $plugin -Recurse -Force
$understandingPlugin=Join-Path $stage 'Plugins\OngoingUnderstanding'
New-Item -ItemType Directory -Path $understandingPlugin -Force | Out-Null
foreach($relative in @('plugin.json','README.md','skill.md','references')){
  Copy-Item -LiteralPath (Join-Path $root ('Plugins\OngoingUnderstanding\'+$relative)) -Destination $understandingPlugin -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $root 'Plugins\SearXNG') -Destination (Join-Path $stage 'Plugins') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'Plugins\SelfEvolution') -Destination (Join-Path $stage 'Plugins') -Recurse -Force
foreach($name in @('WorkingMindset','ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency','ProviderImages')){
  $source=Join-Path $root ('Plugins\'+$name)
  $target=Join-Path $stage ('Plugins\'+$name)
  if(Test-Path -LiteralPath $target){Remove-Item -LiteralPath $target -Recurse -Force}
  Copy-Item -LiteralPath $source -Destination $target -Recurse -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'Config') | Out-Null
foreach($file in @('README.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','package.json','Build-Portable.ps1','.gitignore','.gitattributes','Config\Local.example.cmd','Config\LocalComputer.SSH.example.json','Config\README.md')){
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stage $file) -Force
}
$stagedLocalConfig = Join-Path $stage 'Config\Local.cmd'
if (Test-Path -LiteralPath $stagedLocalConfig) { Remove-Item -LiteralPath $stagedLocalConfig -Force }
$stagedTunnelData = Join-Path $stage 'Data\Runtime\ChatGPT-MCP-Tunnel'
if (Test-Path -LiteralPath $stagedTunnelData) { Remove-Item -LiteralPath $stagedTunnelData -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $root 'third_party\searxng') -Destination (Join-Path $stage 'third_party') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'third_party\tunnel-client') -Destination (Join-Path $stage 'third_party') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'third_party\pythaiasr') -Destination (Join-Path $stage 'third_party') -Recurse -Force
$localPythonNotices=Join-Path $root 'third_party\localpython'
if(Test-Path -LiteralPath $localPythonNotices){
  $stagedNotices=Join-Path $stage 'third_party\localpython'
  if(Test-Path -LiteralPath $stagedNotices){Remove-Item -LiteralPath $stagedNotices -Recurse -Force}
  Copy-Item -LiteralPath $localPythonNotices -Destination $stagedNotices -Recurse -Force
}
$attachmentSources=Join-Path $stage 'third_party\attachments'
New-Item -ItemType Directory -Path $attachmentSources -Force | Out-Null
foreach($file in @('package.json','package-lock.json','monaco-entry.mjs','bundle-assets.mjs','NOTICE.md')){
  Copy-Item -LiteralPath (Join-Path $root ('third_party\attachments\'+$file)) -Destination $attachmentSources
}
foreach($private in @('Backups','Manager','Development')){
  if(Test-Path -LiteralPath (Join-Path $stage $private)){throw "Staged package contains private Self-Evolution state: $private"}
}
$stagedData=Join-Path $stage 'Data'
New-Item -ItemType Directory -Force -Path $stagedData | Out-Null
$unsafeData=@(Get-ChildItem -LiteralPath $stagedData -File -Force -Recurse | Where-Object {$_.Name -ne '.gitkeep'})
if($unsafeData.Count){throw 'Staged package contains user Data'}
$stagedManifest=Get-Content -LiteralPath (Join-Path $stage 'package.json') -Raw | ConvertFrom-Json
if($stagedManifest.version -ne $version){throw 'Staged Nori version is inconsistent'}
$runtime=Join-Path $stage 'Runtime\node.exe'
$nodeVersion=& $runtime --version
if($LASTEXITCODE -ne 0){throw 'Bundled Node cannot execute'}
if($nodeVersion -notmatch '^v24\.'){throw 'EpiWeave requires a tested Node.js 24 runtime'}
$licensedNode=(Get-Content -LiteralPath (Join-Path $stage 'third_party\nodejs\VERSION') -Raw).Trim()
if($nodeVersion -ne $licensedNode){throw 'Bundled Node does not match the Node.js license version manifest'}
$licenseHash=(Get-FileHash -LiteralPath (Join-Path $stage 'third_party\nodejs\LICENSE') -Algorithm SHA256).Hash
if($licenseHash -ne (Get-FileHash -LiteralPath (Join-Path $stage 'Runtime\LICENSE-Node.js.txt') -Algorithm SHA256).Hash){
  throw 'Bundled Node.js license does not match the licensed release copy'
}
$requiredRelease=@(
  'Runtime\Tunnel\tunnel-client.exe',
  'src\core\chatgpt-mcp\tunnel-settings.js',
  'third_party\tunnel-client\LICENSE',
  'third_party\tunnel-client\SHA256SUMS-v0.0.23.txt',
  'third_party\tunnel-client\BINARY-SHA256.txt',
  'third_party\tunnel-client\VERSION',
  'third_party\tunnel-client\windows-amd64-DEPENDENCY-LICENSES.txt',
  'third_party\tunnel-client\windows-amd64.spdx.json',
  'scripts\ChatGPT-MCP-Tunnel.psm1',
  'scripts\Manage-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Setup-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Start-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Stop-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Status-Nori-ChatGPT-MCP-Tunnel.ps1',
  'scripts\Build-TunnelClient-Runtime.ps1',
  'tests\chatgpt-mcp-tunnel-http.test.js',
  'tests\chatgpt-mcp-tunnel-settings.test.js',
  'tests\chatgpt-mcp-tunnel.test.ps1',
  'tests\chatgpt-mcp-tunnel-contract.test.js',
  'docs\CHATGPT_MCP_TUNNEL_TH.md',
  'Plugins\EpiWeave\Reset-Data.cmd',
  'Plugins\SelfEvolution\plugin.json',
  'Plugins\SelfEvolution\skill.md',
  'Plugins\WorkingMindset\plugin.json',
  'Plugins\WorkingMindset\skill.md',
  'Plugins\WorkingMindset\references\collaboration.md',
  'Plugins\ThinkingDesignForGrowth\plugin.json',
  'Plugins\ThinkingDesignForGrowth\skill.md',
  'Plugins\ThinkingDesignForGrowth\references\examples.md',
  'Plugins\ThinkingForEfficiency\plugin.json',
  'Plugins\ThinkingForEfficiency\skill.md',
  'Plugins\ThinkingForEfficiency\references\scenarios.md',
  'scripts\self-evolution.mjs',
  'scripts\self-evolution-supervisor.mjs',
  'scripts\self-evolution-manager.mjs',
  'scripts\Test-Portable-Stop-Move-Delete.ps1',
  'scripts\self-evolution-backup.mjs',
  'src\core\upgrade-quiesce.js',
  'src\core\upgrade-ipc.js',
  'tests\upgrade-quiesce.test.js',
  'tests\upgrade-ipc.test.js',
  'tests\self-evolution-real-core.test.js',
  'docs\SELF_EVOLUTION_PLAN_TH.md',
  'docs\SELF_EVOLUTION_SUPERVISOR_TH.md',
  'Plugins\EpiWeave\vendor\mcp.mjs',
  'Plugins\LocalComputer\vendor\modules\browser-chrome.mjs',
  'Plugins\ProviderImages\plugin.json',
  'Plugins\ProviderImages\skill.md',
  'src\core\provider-images.js',
  'src\core\voice-input\index.js',
  'src\core\read-aloud\index.js',
  'src\core\notescript\index.js',
  'src\core\portable-node-env.js',
  'Runtime\npm-manifest.json',
  'Runtime\npm.cmd',
  'Runtime\npx.cmd',
  'Runtime\node_modules\npm\LICENSE',
  'src\core\notescript\worker.js',
  'src\core\notescript\vendor\LICENSE',
  'src\core\notescript\vendor\src\control\ui\index.html',
  'src\core\voice-input\localpython-tts.js',
  'src\core\voice-input\resident-provider.js',
  'web\read-aloud.js',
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
  'src\core\agent.js',
  'src\core\plugin-tools.js',
  'src\core\tool-experience.js',
  'src\core\safe-suspension.js',
  'src\core\understanding\analysis.js',
  'src\core\understanding\lifecycle.js',
  'src\core\understanding\structured.js',
  'src\server.js',
  'src\core\epiweave-tools.js',
  'src\core\knowledge-ingestion.js',
  'src\core\understanding\store.mjs',
  'src\core\understanding\LICENSE',
  'src\core\profile-memory.js',
  'src\core\auto-profile-memory.js',
  'src\core\message-pages.js',
  'src\core\safe-rollover.js',
  'src\core\auto-rollover.js',
  'src\core\group-continuity.js',
  'src\core\automatic-chat-task.js',
  'src\core\task-continuation.js',
  'src\core\work-checkpoints.js',
  'src\core\workspace-knowledge.js',
  'src\core\process-knowledge-observer.js',
  'src\core\lan-access.js',
  'src\core\attachment-content.js',
  'src\core\attachment-content-worker.js',
  'src\core\attachment-office.js',
  'scripts\Build-Attachments-Runtime.ps1',
  'tests\lan-access.test.js',
  'tests\live-lan-lifecycle-smoke.ps1',
  'tests\live-lan-chat-ui-smoke.js',
  'scripts\Launch-Nori-Detached.cmd',
  'tests\live-windows-deploy-wrapper-smoke.ps1',
  'tests\workspace-process-knowledge.test.js',
  'tests\process-knowledge-observer.test.js',
  'tests\workspace-knowledge-query.test.js',
  'tests\live-managed-process-evidence-smoke.js',
  'tests\automatic-chat-task.test.js',
  'tests\live-automatic-task-knowledge-ui-smoke.js',
  ('docs\RELEASE_NOTES_v'+$version+'_TH.md'),
  'docs\AUTO_SAFE_ROLLOVER_TH.md',
  'docs\AUTO_ROLLOVER_DEFAULT_TH.md',
  'docs\GROUP_PLUGIN_PERMISSIONS_TH.md',
  'docs\SESSIONGROUP_WORKSPACE_TH.md',
  'docs\SAFE_CONTEXT_ROLLOVER_TH.md',
  'docs\LONG_SESSION_CONTEXT_TH.md',
  'docs\AUTOMATIC_MEMORY_TH.md',
  'docs\TWO_LEVEL_MEMORY_TH.md',
  'docs\KNOWLEDGE_IMPORT_TH.md',
  'Runtime\LICENSE-Node.js.txt',
  'docs\CONFIG_TH.md',
  'docs\PORTABLE_SHUTDOWN_TH.md',
  'tests\config-documentation.test.js',
  'tests\safe-suspension.test.js',
  'tests\safe-suspension-http.test.js',
  'tests\safe-suspension-approval-http.test.js',
  'tests\safe-suspension-stale-approval-replay.test.js',
  'tests\safe-suspension-tool-http.test.js',
  'tests\safe-suspension-browser-integration.test.js',
  'tests\browser-chrome-launch-handoff.test.js',
  'tests\tool-discovery-recovery.test.js',
  'tests\tool-experience.test.js',
  'tests\analysis-intent-guard.test.js',
  'tests\analysis-intent-ollama.test.js',
  'tests\agent-loop-changed-args.test.js',
  'tests\agent-loop-no-progress.test.js',
  'tests\agent-loop-progress-reset.test.js',
  'tests\portable-bundled-browser-smoke.mjs',
  'scripts\Assert-BundledChromium.ps1'
)
& (Join-Path $root 'scripts\Build-TunnelClient-Runtime.ps1') -Destination (Join-Path $stage 'Runtime\Tunnel') | Out-Host
foreach($file in $requiredRelease){
  if(-not(Test-Path -LiteralPath (Join-Path $stage $file))){throw "Staged release component missing: $file"}
}
& (Join-Path $root 'scripts\Build-SearXNG-Runtime.ps1') -Destination (Join-Path $stage 'Runtime\SearXNG')
& (Join-Path $root 'scripts\Build-Execution-Runtime.ps1') -Destination (Join-Path $stage 'Runtime\Execution') -BasePythonDirectory (Join-Path $stage 'Runtime\SearXNG\Python')
& (Join-Path $root 'scripts\Build-NoriBrowserWindow.ps1') -Destination (Join-Path $stage 'Runtime\Execution')
Push-Location $stage
try {
  & $runtime tests/portable-node-npm-smoke.mjs $stage
  if($LASTEXITCODE-ne0){throw 'Staged portable Node/npm qualification failed'}
  & $runtime --test tests/portable-node-env.test.js tests/execution-job-runner.test.js tests/execution-workspace.test.js tests/execution-workspace-integration.test.js tests/nori-cortex-continuity.test.js tests/nori-computer.test.js tests/nori-computer-input.test.js tests/browser-profile.test.js tests/web-egress.test.js tests/native-window-stream.test.js tests/nori-computer-native-stream.test.js tests/nori-computer-native-http.test.js tests/nori-computer-http.test.js tests/nori-computer-mcp.test.js tests/small-context-efficiency.test.js tests/subagent-admission-review.test.js tests/execution-round-adaptation.test.js tests/provider-images.test.js tests/provider-image-http.test.js tests/provider-image-packaging.test.js tests/read-aloud-core.test.js tests/read-aloud-http.test.js tests/notescript-http.test.js tests/notescript-tools.test.js tests/voice-input-core.test.js tests/onnx-model-packages.test.js tests/localpython-voice.test.js tests/voice-input-http.test.js tests/lan-https.test.js tests/role-settings.test.js
  if($LASTEXITCODE -ne 0){throw 'Staged Execution Workspace qualification failed'}
} finally {Pop-Location}
& (Join-Path $root 'scripts\Build-Attachments-Runtime.ps1') -Destination (Join-Path $stage 'Runtime\Attachments') -BuildNode $runtime
& $runtime (Join-Path $stage 'tests\portable-bundled-browser-smoke.mjs') $stage
if($LASTEXITCODE -ne 0){throw 'Staged bundled Chromium failed launch smoke test'}
# Final packaging gate: legacy root Tunnel wrappers must not survive any overlay.
foreach($wrapper in $legacyTunnelWrappers){
  $legacyTunnelWrapper=Join-Path $stage $wrapper
  if(Test-Path -LiteralPath $legacyTunnelWrapper){Remove-Item -LiteralPath $legacyTunnelWrapper -Force}
  if(Test-Path -LiteralPath $legacyTunnelWrapper){throw "Portable package must not contain legacy root Tunnel wrapper: $wrapper"}
}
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
  'chatgpt-mcp-tunnel-contract.test.js',
  'chatgpt-mcp-tunnel-settings.test.js',
  'chatgpt-mcp-tunnel-http.test.js'
) | ForEach-Object {Join-Path $stage ('tests\'+$_)}
& $runtime --test --test-concurrency=1 @safeSuspensionTests
if($LASTEXITCODE -ne 0){throw 'Staged Safe Suspension, Tool Discovery or Browser lifecycle regression failed'}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'tests\chatgpt-mcp-tunnel.test.ps1') -PortableRoot $stage
if($LASTEXITCODE -ne 0){throw 'Staged ChatGPT-MCP Tunnel credential/profile/runtime acceptance failed'}
& $runtime --test (Join-Path $stage 'tests\chatgpt-mcp-tunnel-contract.test.js')
if($LASTEXITCODE -ne 0){throw 'Staged ChatGPT-MCP Tunnel contract regression failed'}
& $runtime --test (Join-Path $stage 'tests\browser-chrome-launch-handoff.test.js')
if($LASTEXITCODE -ne 0){throw 'Staged LocalComputer bundled Chrome resolution regression failed'}
$previousBrowserE2E=$env:NORI_RUN_BROWSER_E2E
$previousTestChromeBinary=$env:NORI_TEST_CHROME_BINARY
try{
  $env:NORI_RUN_BROWSER_E2E='1'
  $env:NORI_TEST_CHROME_BINARY=Join-Path (Join-Path (Join-Path $browserTarget ('chromium_headless_shell-'+$headlessShell.revision)) 'chrome-headless-shell-win64') 'chrome-headless-shell.exe'
  & $runtime --test (Join-Path $stage 'tests\safe-suspension-browser-integration.test.js')
  if($LASTEXITCODE -ne 0){throw 'Staged real LocalComputer Browser Safe Suspension integration failed'}
}finally{
  $env:NORI_RUN_BROWSER_E2E=$previousBrowserE2E
  $env:NORI_TEST_CHROME_BINARY=$previousTestChromeBinary
}
$privateData=@(Get-ChildItem -LiteralPath $stagedData -File -Recurse -Force | Where-Object {$_.Name -ne '.gitkeep'})
if($privateData.Count){throw 'Staged portable browser smoke left private Data inside release'}
if(Test-Path -LiteralPath $zip){throw 'Refusing to overwrite an existing portable Release ZIP'}
# Use the .NET ZIP writer instead of Compress-Archive's enumeration helper
# (unstable with large node_modules dependency trees on Windows).
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory(
  $stage,$zip,[IO.Compression.CompressionLevel]::Optimal,$true
)
$archive=[IO.Compression.ZipFile]::OpenRead($zip)
try {
  $entries=@($archive.Entries | ForEach-Object {$_.FullName.Replace([char]92,'/')})
  foreach($name in @(
    'Runtime/node.exe',
    'Runtime/Tunnel/tunnel-client.exe',
    'third_party/tunnel-client/LICENSE',
    'third_party/tunnel-client/SHA256SUMS-v0.0.23.txt',
    'Runtime/Tunnel/VERSION',
    'Runtime/Tunnel/BINARY-SHA256.txt',
    'third_party/tunnel-client/windows-amd64-DEPENDENCY-LICENSES.txt',
    'third_party/tunnel-client/windows-amd64.spdx.json',
    'scripts/ChatGPT-MCP-Tunnel.psm1',
    'scripts/Start-Nori-ChatGPT-MCP-Tunnel.ps1',
    'docs/CHATGPT_MCP_TUNNEL_TH.md',
    'Runtime/Attachments/web/monaco/editor.js',
    'Runtime/Attachments/web/monaco/editor.css',
    'Runtime/Attachments/web/monaco/editor.worker.js',
    'Runtime/Attachments/web/monaco/json.worker.js',
    'Runtime/Attachments/web/monaco/ts.worker.js',
    'Runtime/Attachments/web/pdfjs/build/pdf.mjs',
    'Runtime/Attachments/web/pdfjs/build/pdf.worker.mjs',
    'Runtime/Attachments/node_modules/pdfjs-dist/legacy/build/pdf.mjs',
    'Runtime/Attachments/node_modules/libheif-js/wasm-bundle.js',
    'third_party/attachments/package-lock.json',
    'scripts/Build-Attachments-Runtime.ps1',
    'src/core/attachment-content.js',
    'src/core/attachment-content-worker.js',
    'src/core/attachment-office.js',
    'Config/Local.example.cmd',
    'Config/README.md',
    'Plugins/EpiWeave/Reset-Data.cmd',
    'Plugins/SelfEvolution/plugin.json',
    'Plugins/SelfEvolution/skill.md',
    'Plugins/LocalComputer/vendor/modules/browser-chrome.mjs',
    'src/core/agent.js',
    'src/core/plugin-tools.js',
    'src/core/tool-experience.js',
    'src/core/safe-suspension.js',
    'src/core/understanding/analysis.js',
    'src/core/understanding/lifecycle.js',
    'src/core/understanding/structured.js',
    'src/server.js',
    'Plugins/WorkingMindset/plugin.json',
    'Plugins/WorkingMindset/skill.md',
    'Plugins/WorkingMindset/references/collaboration.md',
    'Plugins/ThinkingCNX/plugin.json',
    'Plugins/ThinkingAR/plugin.json',
    'Plugins/ThinkingEVO/plugin.json',
    'Plugins/ThinkingDesignForGrowth/plugin.json',
    'Plugins/ThinkingDesignForGrowth/skill.md',
    'Plugins/ThinkingDesignForGrowth/references/examples.md',
  'Plugins/ThinkingForEfficiency/plugin.json',
  'Plugins/ThinkingForEfficiency/skill.md',
  'Plugins/ThinkingForEfficiency/references/scenarios.md',
    'Plugins/ProviderImages/plugin.json',
    'Plugins/ProviderImages/skill.md',
    'src/core/provider-images.js',
    'src/core/voice-input/index.js',
  'src/core/read-aloud/index.js',
  'src/core/notescript/index.js',
  'src/core/portable-node-env.js',
  'Runtime/npm-manifest.json',
  'Runtime/npm.cmd',
  'Runtime/npx.cmd',
  'Runtime/node_modules/npm/LICENSE',
  'src/core/notescript/worker.js',
  'src/core/notescript/vendor/LICENSE',
  'src/core/notescript/vendor/src/control/ui/index.html',
  'src/core/voice-input/localpython-tts.js',
  'src/core/voice-input/resident-provider.js',
  'web/read-aloud.js',
    'src/core/voice-input/onnx-packages.js',
    'src/core/voice-input/localpython.js',
    'src/core/voice-input/model-imports.js',
    'src/core/voice-input/localpython-host/verify-runtime-source.mjs',
    'web/model-packages-ui.js',
    'Runtime/LocalPython/runtime-manifest.json',
    'src/core/voice-input/vendor/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node',
    'src/core/lan-https.js',
    'web/voice-input.js',
    'web/voice-input-worklet.js',
    'tests/provider-image-http.test.js',
    'scripts/self-evolution.mjs',
    'scripts/self-evolution-supervisor.mjs',
    'scripts/self-evolution-manager.mjs',
    'scripts/Test-Portable-Stop-Move-Delete.ps1',
    'scripts/self-evolution-backup.mjs',
    'src/core/upgrade-quiesce.js',
    'src/core/upgrade-ipc.js',
    'tests/upgrade-quiesce.test.js',
    'tests/upgrade-ipc.test.js',
    'tests/self-evolution-real-core.test.js',
    'docs/SELF_EVOLUTION_PLAN_TH.md',
    'docs/SELF_EVOLUTION_SUPERVISOR_TH.md',
    'Plugins/SearXNG/plugin.json',
    'Plugins/SearXNG/skill.md',
    'Runtime/SearXNG/Python/python.exe',
    'Runtime/Execution/NoriJobRunner.exe',
    'Runtime/Execution/NoriBrowserWindow.exe',
    'Runtime/Execution/NoriBrowserWindow.manifest.json',
    'Runtime/Execution/Python/python.exe',
    'Runtime/Execution/Python/LICENSE.txt',
    'Runtime/Execution/MANIFEST.json',
    'src/core/execution-workspace.js',
    'src/core/nori-computer.js',
    'web/nori-computer-ui.js',
    'tests/nori-computer.test.js',
    'tests/nori-computer-http.test.js',
    'tests/nori-computer-mcp.test.js',
    'tests/nori-computer-input.test.js',
    'tests/live-nori-computer-ui-smoke.mjs',
    'tests/live-native-window-helper-qualification.mjs',
    'tests/live-nori-computer-native-ui-smoke.mjs',
    'scripts/Build-NoriBrowserWindow.ps1',
    'docs/NORI_COMPUTER_TH.md',
    'src/native/NoriJobRunner.cs',
    'scripts/Build-Execution-Runtime.ps1',
    'tests/execution-workspace-integration.test.js',
    'tests/execution-workspace.test.js',
    'tests/execution-job-runner.test.js',
    'Runtime/SearXNG/serve.py',
    'Runtime/SearXNG/Upstream/LICENSE',
    'Runtime/SearXNG/searxng-upstream-source.zip',
    'third_party/searxng/requirements-windows.lock.txt',
    'src/core/epiweave-tools.js',
    'src/core/knowledge-ingestion.js',
    'src/core/understanding/store.mjs',
    'src/core/understanding/LICENSE',
    'src/core/profile-memory.js',
    'src/core/auto-profile-memory.js',
    'src/core/message-pages.js',
    'src/core/safe-rollover.js',
    'src/core/auto-rollover.js',
    'src/core/group-continuity.js',
    'src/core/automatic-chat-task.js',
    'src/core/task-continuation.js',
    'src/core/work-checkpoints.js',
    'src/core/workspace-knowledge.js',
    'src/core/process-knowledge-observer.js',
    'src/core/lan-access.js',
    'tests/lan-access.test.js',
    'tests/live-lan-lifecycle-smoke.ps1',
    'tests/live-lan-chat-ui-smoke.js',
    'scripts/Launch-Nori-Detached.cmd',
    'tests/live-windows-deploy-wrapper-smoke.ps1',
    'tests/workspace-process-knowledge.test.js',
    'tests/process-knowledge-observer.test.js',
    'tests/workspace-knowledge-query.test.js',
    'tests/live-managed-process-evidence-smoke.js',
    'tests/automatic-chat-task.test.js',
    'tests/live-automatic-task-knowledge-ui-smoke.js',
    ('docs/RELEASE_NOTES_v'+$version+'_TH.md'),
    'docs/CONFIG_TH.md',
    'docs/PORTABLE_SHUTDOWN_TH.md',
    'tests/config-documentation.test.js',
    'tests/safe-suspension.test.js',
    'tests/safe-suspension-http.test.js',
    'tests/safe-suspension-approval-http.test.js',
    'tests/safe-suspension-stale-approval-replay.test.js',
    'tests/safe-suspension-tool-http.test.js',
    'tests/safe-suspension-browser-integration.test.js',
    'tests/browser-chrome-launch-handoff.test.js',
    'tests/tool-discovery-recovery.test.js',
    'tests/goal-continuity-http.test.js',
    'tests/live-goal-continuity-ui-smoke.mjs',
    'tests/live-paused-ticket-ui-smoke.mjs',
    'tests/live-qwen-goal-tool-smoke.mjs',
    'tests/live-qwen-native-file-smoke.mjs',
    'tests/execution-settings-continuation.test.js',
    'src/core/understanding/context-handoff.js',
    'docs/NORI_EARLY_CONTEXT_RENEWAL_PLAN_TH.md',
    'docs/RELEASE_NOTES_v0.47.10_TH.md',
    'docs/RELEASE_NOTES_v0.47.11_TH.md',
    'docs/RELEASE_NOTES_v0.47.12_TH.md',
    'docs/RELEASE_NOTES_v0.47.13_TH.md',
    'docs/RELEASE_NOTES_v0.47.14_TH.md',
    'docs/RELEASE_NOTES_v0.47.15_TH.md',
    'docs/RELEASE_NOTES_v0.47.16_TH.md',
    'src/core/unity-editor-tools.js',
    'src/core/unity/NoriUnityEditorBridge.cs',
    'tests/unity-editor-bridge.test.js',
    'docs/SESSION_GROUP_NOTIFICATIONS.md',
    'tests/group-notifications.test.js',
    'tests/live-group-notifications-ui-smoke.mjs',
    'tests/tool-output-integrity.test.js',
    'tests/live-tool-result-transport-smoke.mjs',
    'src/core/tool-result-delivery.js',
    'tests/tool-gateway-reliability.test.js',
    'docs/NORI_ADAPTIVE_WORKING_PLAN_FRAMEWORK_DESIGN_TH.md',
    'src/core/adaptive-working-plan.js',
    'tests/adaptive-working-plan.test.js',
    'src/core/workspace-resource-map.js',
    'tests/workspace-resource-map.test.js',
    'tests/live-context-status-ui-smoke.js',
    'tests/live-scoped-session-ui-smoke.js',
    'docs/NORI_GOAL_CONTINUITY_PLAN_TH.md',
    'tests/tool-experience.test.js',
    'tests/analysis-intent-guard.test.js',
    'tests/analysis-intent-ollama.test.js',
    'tests/agent-loop-changed-args.test.js',
    'tests/agent-loop-no-progress.test.js',
    'tests/agent-loop-progress-reset.test.js',
    'tests/portable-bundled-browser-smoke.mjs',
    'scripts/Assert-BundledChromium.ps1',
    'docs/AUTO_SAFE_ROLLOVER_TH.md',
    'docs/AUTO_ROLLOVER_DEFAULT_TH.md',
    'docs/GROUP_PLUGIN_PERMISSIONS_TH.md',
    'docs/SESSIONGROUP_WORKSPACE_TH.md',
    'docs/SAFE_CONTEXT_ROLLOVER_TH.md',
    'docs/LONG_SESSION_CONTEXT_TH.md',
    'docs/AUTOMATIC_MEMORY_TH.md',
    'docs/TWO_LEVEL_MEMORY_TH.md',
    'docs/KNOWLEDGE_IMPORT_TH.md'
  )){
    if(-not($entries -contains ('Nori-Portable-Windows-x64/'+$name))){throw "Archive missing: $name"}
  }
  if($entries -contains 'Nori-Portable-Windows-x64/Start-Nori-8898.cmd'){throw 'Archive contains retired Start-Nori-8898.cmd'}
  foreach($wrapper in @('Setup-Nori-ChatGPT-MCP-Tunnel.cmd','Start-Nori-ChatGPT-MCP-Tunnel.cmd','Status-Nori-ChatGPT-MCP-Tunnel.cmd','Stop-Nori-ChatGPT-MCP-Tunnel.cmd')){
    if($entries -contains ('Nori-Portable-Windows-x64/'+$wrapper)){throw "Archive contains retired root Tunnel wrapper: $wrapper"}
  }
  $prefix='Nori-Portable-Windows-x64/Data/'
  $foundPrivate=@($entries|Where-Object {
    $_.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and
    -not $_.EndsWith('/') -and
    -not $_.EndsWith('/.gitkeep')
  })
  if($foundPrivate.Count){throw 'Archive contains nonempty persistent user Data'}
  $secrets=@($entries|Where-Object {
    $_ -match '^Nori-Portable-Windows-x64/(?:Backups|Manager|Development)/' -or
    $_ -eq 'Nori-Portable-Windows-x64/Config/Local.cmd' -or
    $_ -eq 'Nori-Portable-Windows-x64/.env' -or
    $_ -eq 'Nori-Portable-Windows-x64/credentials.json'
  })
  if($secrets.Count){throw 'Archive contains local credentials or config'}
  foreach($relative in $browserCheck.relativeFiles){
    $entry='Nori-Portable-Windows-x64/'+$relative.Replace([char]92,'/')
    if(-not($entries -contains $entry)){throw "Archive missing bundled Chromium component: $entry"}
  }
}
finally{$archive.Dispose()}
[pscustomobject]@{
 release=$version
 archive=$zip
 sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
 bytes=(Get-Item $zip).Length
 bundledNode=$nodeVersion
 source=$root
 stage=$stage
} | ConvertTo-Json -Compress
