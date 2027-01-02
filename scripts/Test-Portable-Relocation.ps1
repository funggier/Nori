param(
  [string]$PortableZipPath = '',
  [string]$LanSmokeHost = '',
  [string]$LanOllamaModel = '',
  [string]$AcceptanceRoot = ''
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if($PortableZipPath){
  $zip=(Resolve-Path -LiteralPath $PortableZipPath).Path
}else{
  $version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
  $zip=Join-Path $root ('dist\Nori-v'+$version+'-Portable-Windows-x64.zip')
  if(-not(Test-Path -LiteralPath $zip)){$zip=Join-Path $root 'dist\Nori-Portable-Windows-x64.zip'}
}
if(-not(Test-Path -LiteralPath $zip)){throw "Portable ZIP not found: $zip"}
$acceptanceBase=if($AcceptanceRoot){[IO.Path]::GetFullPath($AcceptanceRoot)}else{Join-Path $root 'dist'}
$destination=Join-Path $acceptanceBase ('Portable Acceptance '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$previousTemp=$env:TEMP
$previousTmp=$env:TMP
$previousBrowserE2E=$env:NORI_RUN_BROWSER_E2E
$previousTestChromeBinary=$env:NORI_TEST_CHROME_BINARY
$pushRelocatedRoot=$false
try{
  $env:TEMP=$destination
  $env:TMP=$destination
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip,$destination)
  $original=Join-Path $destination 'Nori-Portable-Windows-x64'
  if(-not(Test-Path -LiteralPath $original)){throw 'Archive has no Nori application folder'}
  $relocated=Join-Path $destination 'Moved Nori With Spaces'
  Move-Item -LiteralPath $original -Destination $relocated
  $node=Join-Path $relocated 'Runtime\node.exe'
  if(-not(Test-Path -LiteralPath $node)){throw 'Bundled runtime missing after relocation'}
  foreach($script in @('portable-epiweave-smoke.mjs','portable-knowledge-import-smoke.mjs','portable-context-knowledge-smoke.mjs','portable-profile-memory-smoke.mjs','portable-memory-evidence-smoke.mjs','portable-auto-memory-smoke.mjs','portable-auto-memory-reliability-smoke.mjs','portable-long-context-smoke.mjs','portable-safe-rollover-smoke.mjs','portable-auto-rollover-smoke.mjs','portable-group-permissions-smoke.mjs','portable-searxng-smoke.mjs')){
    & $node (Join-Path $relocated ('tests\'+$script)) $relocated
    if($LASTEXITCODE -ne 0){throw "Portable acceptance test failed: $script (exit $LASTEXITCODE)"}
  }
  Push-Location -LiteralPath $relocated
  $pushRelocatedRoot=$true
  & $node (Join-Path $relocated 'scripts\verify-portable-node-runtime.mjs') --portable $relocated
  if($LASTEXITCODE-ne0){throw 'Relocated pinned Node/npm integrity failed'}
  & $node (Join-Path $relocated 'tests\portable-node-npm-smoke.mjs') $relocated
  if($LASTEXITCODE-ne0){throw 'Relocated portable Node/npm failed'}
  & $node --test --test-concurrency=1 (Join-Path $relocated 'tests\onnx-model-packages.test.js') (Join-Path $relocated 'tests\localpython-voice.test.js') (Join-Path $relocated 'tests\voice-input-core.test.js') (Join-Path $relocated 'tests\voice-input-http.test.js') (Join-Path $relocated 'tests\read-aloud-core.test.js') (Join-Path $relocated 'tests\read-aloud-http.test.js') (Join-Path $relocated 'tests\notescript-http.test.js') (Join-Path $relocated 'tests\notescript-tools.test.js') (Join-Path $relocated 'tests\lan-https.test.js') (Join-Path $relocated 'tests\role-settings.test.js')
  if($LASTEXITCODE -ne 0){throw 'Relocated native Voice Input, TLS or Effort tests failed'}
  & $node --test --test-concurrency=1 (Join-Path $relocated 'tests\role-continuity.test.js') (Join-Path $relocated 'tests\role-http.test.js') (Join-Path $relocated 'tests\model-package-batch.test.js') (Join-Path $relocated 'tests\read-aloud-controls.test.js')
  if($LASTEXITCODE-ne 0){throw 'Relocated role continuity, model batches, or TTS controls failed'}
  & $node --test --test-concurrency=1 (Join-Path $relocated 'tests\nori-cortex-core.test.js') (Join-Path $relocated 'tests\cortex-model-policy.test.js') (Join-Path $relocated 'tests\workspace-learning.test.js') (Join-Path $relocated 'tests\nori-computer.test.js') (Join-Path $relocated 'tests\nori-computer-input.test.js') (Join-Path $relocated 'tests\nori-computer-http.test.js') (Join-Path $relocated 'tests\nori-computer-mcp.test.js') (Join-Path $relocated 'tests\small-context-efficiency.test.js') (Join-Path $relocated 'tests\subagent-admission-review.test.js') (Join-Path $relocated 'tests\execution-round-adaptation.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated NoriCortex Core and model policy smoke failed (exit $LASTEXITCODE)"}
  & $node --test (Join-Path $relocated 'tests\ollama-utility-scripts.test.js') (Join-Path $relocated 'tests\model-scheduler.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated Ollama utility scripts failed (exit $LASTEXITCODE)"}
  & $node --test (Join-Path $relocated 'tests\chat-attachments.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated attachment storage and API tests failed (exit $LASTEXITCODE)"}
  & $node --test (Join-Path $relocated 'tests\chatgpt.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated ChatGPT provider and protected credentials failed (exit $LASTEXITCODE)"}
  $controlSuites=@('chat-operator-controls.test.js','chat-task-control.test.js','local-scope.test.js','reasoning-effort.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test --test-concurrency=1 @controlSuites
  if($LASTEXITCODE -ne 0){throw "Relocated Chat controls, path scope or Reasoning effort failed (exit $LASTEXITCODE)"}

  $taskSuites=@('chat-tickets.test.js','ollama-stream.test.js','durable-tasks.test.js','work-checkpoints.test.js','live-task-continuation.test.js','automatic-chat-task.test.js','workspace-process-knowledge.test.js','process-knowledge-observer.test.js','workspace-knowledge-query.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test --test-concurrency=1 @taskSuites
  if($LASTEXITCODE -ne 0){throw "Relocated Task and Git Knowledge tests failed (exit $LASTEXITCODE)"}
  $upgradeSuites=@('self-evolution-backup.test.js','self-evolution-supervisor.test.js','self-evolution-real-core.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test --test-concurrency=1 @upgradeSuites
  if($LASTEXITCODE -ne 0){throw "Relocated experimental A/B and Data rollback tests failed (exit $LASTEXITCODE)"}
  # Real bundled MCP process acceptance: one synthetic Test run, automatic read-only
  # completion, verified exit code and exactly-once execution after relocation.
  Push-Location -LiteralPath $relocated
  try{
    & $node (Join-Path $relocated 'tests\live-managed-process-evidence-smoke.js')
    if($LASTEXITCODE -ne 0){throw "Relocated real LocalComputer MCP acceptance failed (exit $LASTEXITCODE)"}
  }finally{Pop-Location}
  $browserCheck = & (Join-Path $relocated 'scripts\Assert-BundledChromium.ps1') -PortableRoot $relocated
  & $node (Join-Path $relocated 'tests\portable-bundled-browser-smoke.mjs') $relocated
  if($LASTEXITCODE -ne 0){throw 'Relocated bundled Chromium failed offline launch smoke'}
  & $node --test (Join-Path $relocated 'tests\browser-chrome-launch-handoff.test.js')
  if($LASTEXITCODE -ne 0){throw 'Relocated LocalComputer bundled Chrome regression failed'}
  $safeSuspensionTests=@(
    'safe-suspension.test.js',
    'safe-suspension-http.test.js',
    'safe-suspension-approval-http.test.js',
    'safe-suspension-stale-approval-replay.test.js',
    'safe-suspension-tool-http.test.js',
    'tool-discovery-recovery.test.js',
    'goal-continuity-http.test.js',
    'tool-experience.test.js',
    'workspace-resource-map.test.js',
    'adaptive-working-plan.test.js',
    'analysis-intent-guard.test.js',
    'agent-loop-changed-args.test.js',
    'agent-loop-no-progress.test.js',
    'agent-loop-progress-reset.test.js',
    'browser-chrome-launch-handoff.test.js'
  ) | ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  Push-Location -LiteralPath $relocated
  try{
    & $node --test --test-concurrency=1 @safeSuspensionTests
    if($LASTEXITCODE -ne 0){throw 'Relocated Safe Suspension, Tool Discovery or Browser lifecycle regression failed'}
  }finally{Pop-Location}
  if($LASTEXITCODE -ne 0){throw 'Relocated Safe Suspension, Tool Discovery or Browser lifecycle regression failed'}
  & $node --test (Join-Path $relocated 'tests\execution-settings-continuation.test.js')
  if($LASTEXITCODE -ne 0){throw 'Relocated Context renewal wire settings failed'}
  & $node --test --test-name-pattern 'Core action model can use|Context renewal percentage|Predicted next input|Semantic context handoff persists|Invalid automatic semantic handoff|Semantic live input|Live input interrupts an in-flight|Live semantic pause takes precedence|Live input interrupts a model context-handoff|Live discussion can publish|Adaptive Working Plan persists|Small context can load Working Plan|Deferred conversational Analysis' (Join-Path $relocated 'tests\understanding-lifecycle-http.test.js')
  if($LASTEXITCODE -ne 0){throw 'Relocated typed tools and semantic Context handoff failed'}
  $env:NORI_RUN_BROWSER_E2E='1'
  $env:NORI_TEST_CHROME_BINARY=Join-Path (Join-Path (Join-Path $relocated 'Runtime\Browsers') ('chromium_headless_shell-'+$browserCheck.chromiumHeadlessShellRevision)) 'chrome-headless-shell-win64\chrome-headless-shell.exe'
  & $node --test (Join-Path $relocated 'tests\safe-suspension-browser-integration.test.js')
  if($LASTEXITCODE -ne 0){throw 'Relocated real LocalComputer Browser Safe Suspension integration failed'}
  # Verify actual Windows LAN Start/Status/Stop with an automatically
  # generated credential and unauthorized HTTP rejection after relocating.
  & (Join-Path $relocated 'tests\live-lan-lifecycle-smoke.ps1')
  if($LASTEXITCODE -ne 0){throw 'Relocated LAN lifecycle and authentication smoke failed'}
  $browser=Join-Path $relocated 'Runtime\Browsers'
  if(Test-Path -LiteralPath $browser){
    Push-Location -LiteralPath $relocated
    try{
      & $node (Join-Path $relocated 'tests\live-automatic-task-knowledge-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium/Git smoke failed (exit $LASTEXITCODE)"}
      & $node (Join-Path $relocated 'tests\live-group-workspace-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Workspace limits and model Thinking smoke failed (exit $LASTEXITCODE)"}
      & $node (Join-Path $relocated 'tests\live-group-plugin-permissions-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium Plugin Mode smoke failed (exit $LASTEXITCODE)"}
      $attachmentResult=& $node (Join-Path $relocated 'tests\live-chat-attachment-ui-smoke.js')
      if($LASTEXITCODE -ne 0 -or ($attachmentResult -join "`n") -notmatch 'localViewers=true'){
        throw 'Relocated Chromium attachment, Monaco and PDF smoke failed'
      }
      $attachmentResult | Write-Output
      & $node (Join-Path $relocated 'tests\live-context-handoff-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium Ticket reconnect smoke failed (exit $LASTEXITCODE)"}
      if($LanSmokeHost){
        $lanArgs=@((Join-Path $relocated 'tests\live-lan-chat-ui-smoke.js'),$LanSmokeHost)
        if($LanOllamaModel){$lanArgs+=$LanOllamaModel}
        & $node @lanArgs
        if($LASTEXITCODE -ne 0){throw "Relocated Chromium LAN Chat smoke failed (exit $LASTEXITCODE)"}
      }
      & $node (Join-Path $relocated 'tests\live-task-continuation-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium Ticket handoff smoke failed (exit $LASTEXITCODE)"}
      & $node (Join-Path $relocated 'tests\live-openrouter-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium model provider smoke failed (exit $LASTEXITCODE)"}
      & $node (Join-Path $relocated 'tests\live-scoped-session-ui-smoke.js')
      if($LASTEXITCODE -ne 0){throw "Relocated Chromium scoped Session smoke failed (exit $LASTEXITCODE)"}
      foreach($cortexSmoke in @('live-auto-memory-ui-smoke.js','live-readonly-autonomy-ui-smoke.mjs','live-research-knowledge-ui-smoke.mjs','live-memory-evidence-ui-smoke.js','live-two-level-memory-ui-smoke.js','live-workspace-navigation-ui-smoke.mjs','live-nori-computer-ui-smoke.mjs','live-native-window-helper-qualification.mjs','live-nori-computer-native-ui-smoke.mjs','live-understanding-ui-smoke.mjs','live-context-status-ui-smoke.js','live-model-rounds-ui-smoke.mjs','live-role-execution-ui-smoke.mjs','live-noriworking-docks-ui-smoke.mjs','live-free-navigation-ui-smoke.mjs','live-paused-ticket-ui-smoke.mjs','live-goal-continuity-ui-smoke.mjs','group-archive-browser-smoke.js','live-read-aloud-ui-smoke.mjs','live-notescript-ui-smoke.mjs','live-voice-ui-smoke.mjs','live-agent-ui-smoke.mjs')){
        & $node (Join-Path $relocated ('tests\'+$cortexSmoke))
        if($LASTEXITCODE -ne 0){throw "Relocated NoriCortex Chromium smoke $cortexSmoke failed (exit $LASTEXITCODE)"}
        if($cortexSmoke -eq 'live-nori-computer-native-ui-smoke.mjs'){
          & $node (Join-Path $relocated ('tests\'+$cortexSmoke)) --deep-profile-alias
          if($LASTEXITCODE-ne 0){throw 'Relocated deep native Chromium alias qualification failed'}
        }
      }
      if($env:NORI_TEST_LOCALPYTHON_MODEL -and $env:NORI_TEST_TTS_MODEL){
        foreach($speechSmoke in @('live-voice-input-ui-smoke.mjs','live-model-package-ui-smoke.mjs','live-localpython-model-ui-smoke.mjs','live-read-aloud-real-ui-smoke.mjs','live-read-aloud-controls-real.mjs','live-mixed-python-model-ui-smoke.mjs')){
          & $node (Join-Path $relocated ('tests\'+$speechSmoke))
          if($LASTEXITCODE-ne 0){throw "Relocated real speech/model UI $speechSmoke failed"}
        }
        'RELOCATED_REAL_SPEECH_AND_MIXED_MODEL_UI_PASS'
        if($env:NORI_TEST_STREAMING_MODEL){
          foreach($liveSmoke in @('live-onnx-stream-real.mjs','live-voice-real-ui-smoke.mjs')){& $node (Join-Path $relocated ('tests\'+$liveSmoke));if($LASTEXITCODE-ne 0){throw "Relocated actual Live Voice $liveSmoke failed"}}
          'RELOCATED_ACTUAL_LIVE_VOICE_PASS'
        }
      }
    }finally{Pop-Location}
  }
  Pop-Location
  $pushRelocatedRoot=$false
  if($env:NORI_TEST_PAXA_MODEL -and $env:NORI_TEST_TTS_MODEL -and $env:NORI_TEST_THAI_WAV){
    & $node (Join-Path $relocated 'tests\portable-speech-migration-smoke.mjs') prepare
    if($LASTEXITCODE-ne 0){throw 'Pre-consent native Paxa or post-consent TTS failed'}
    $movedAgain=Join-Path $destination 'Moved Nori After Installing Speech Models'
    Move-Item -LiteralPath $relocated -Destination $movedAgain
    $relocated=$movedAgain
    $node=Join-Path $relocated 'Runtime\node.exe'
    & $node (Join-Path $relocated 'tests\portable-speech-migration-smoke.mjs') verify
    if($LASTEXITCODE-ne 0){throw 'Installed speech models failed after whole-folder relocation'}
    & $node (Join-Path $relocated 'tests\portable-speech-migration-smoke.mjs') copy-data
    if($LASTEXITCODE-ne 0){throw 'Data-only copy speech inference failed'}
    'INSTALLED_SPEECH_WHOLE_FOLDER_AND_DATA_COPY_PASS'
    # Keep the destructive Stop test's named disposable path guard intact.
    $stopRoot=Join-Path $destination 'Moved Nori With Spaces'
    if(Test-Path -LiteralPath $stopRoot){throw 'Stop fixture destination unexpectedly exists'}
    Move-Item -LiteralPath $relocated -Destination $stopRoot
    $relocated=$stopRoot
    $node=Join-Path $relocated 'Runtime\node.exe'
  }
  $data=Join-Path $relocated 'Data\Global\EpiWeave\epiweave.sqlite'
  if(-not(Test-Path -LiteralPath $data)){throw 'Relocated Global Knowledge SQLite not created in portable Data'}
  & (Join-Path $relocated 'scripts\Test-Portable-Stop-Move-Delete.ps1') -PortableRoot $relocated
  'PORTABLE_RELOCATION_ALL_IMPORTS_TASKS_KNOWLEDGE_REAL_MCP_AND_STOP_MOVE_DELETE_VERIFIED'
}
finally{
  if($pushRelocatedRoot){Pop-Location}
  $env:TEMP=$previousTemp
  $env:TMP=$previousTmp
  $env:NORI_RUN_BROWSER_E2E=$previousBrowserE2E
  $env:NORI_TEST_CHROME_BINARY=$previousTestChromeBinary
  # This directory is created under dist using a fresh GUID for the current test.
  # It contains only ephemeral synthetic test data; never remove any user installation.
  if(Test-Path -LiteralPath $destination){
    try{Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction Stop}
    catch{Write-Warning ('Temporary acceptance folder remains for inspection: '+$destination)}
  }
}
