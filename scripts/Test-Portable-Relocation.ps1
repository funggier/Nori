param(
  [string]$PortableZipPath = '',
  [string]$LanSmokeHost = '',
  [string]$LanOllamaModel = ''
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
$destination=Join-Path $root ('dist\Portable Acceptance '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$previousTemp=$env:TEMP
$previousTmp=$env:TMP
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
  & $node --test (Join-Path $relocated 'tests\chat-attachments.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated attachment storage and API tests failed (exit $LASTEXITCODE)"}
  & $node --test (Join-Path $relocated 'tests\chatgpt.test.js')
  if($LASTEXITCODE -ne 0){throw "Relocated ChatGPT provider and protected credentials failed (exit $LASTEXITCODE)"}
  $controlSuites=@('chat-operator-controls.test.js','chat-task-control.test.js','local-scope.test.js','reasoning-effort.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test @controlSuites
  if($LASTEXITCODE -ne 0){throw "Relocated Chat controls, path scope or Reasoning effort failed (exit $LASTEXITCODE)"}

  $taskSuites=@('chat-tickets.test.js','ollama-stream.test.js','durable-tasks.test.js','work-checkpoints.test.js','live-task-continuation.test.js','automatic-chat-task.test.js','workspace-process-knowledge.test.js','process-knowledge-observer.test.js','workspace-knowledge-query.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test @taskSuites
  if($LASTEXITCODE -ne 0){throw "Relocated Task and Git Knowledge tests failed (exit $LASTEXITCODE)"}
  $upgradeSuites=@('self-evolution-backup.test.js','self-evolution-supervisor.test.js','self-evolution-real-core.test.js') |
    ForEach-Object {Join-Path $relocated ('tests\'+$_)}
  & $node --test @upgradeSuites
  if($LASTEXITCODE -ne 0){throw "Relocated experimental A/B and Data rollback tests failed (exit $LASTEXITCODE)"}
  # Real bundled MCP process acceptance: one synthetic Test run, automatic read-only
  # completion, verified exit code and exactly-once execution after relocation.
  Push-Location -LiteralPath $relocated
  try{
    & $node (Join-Path $relocated 'tests\live-managed-process-evidence-smoke.js')
    if($LASTEXITCODE -ne 0){throw "Relocated real LocalComputer MCP acceptance failed (exit $LASTEXITCODE)"}
  }finally{Pop-Location}
  & (Join-Path $relocated 'scripts\Assert-BundledChromium.ps1') -PortableRoot $relocated | Out-Null
  & $node (Join-Path $relocated 'tests\portable-bundled-browser-smoke.mjs') $relocated
  if($LASTEXITCODE -ne 0){throw 'Relocated bundled Chromium failed offline launch smoke'}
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
    }finally{Pop-Location}
  }
  $data=Join-Path $relocated 'Data\Global\EpiWeave\epiweave.sqlite'
  if(-not(Test-Path -LiteralPath $data)){throw 'Relocated Global Knowledge SQLite not created in portable Data'}
  'PORTABLE_RELOCATION_ALL_IMPORTS_TASKS_KNOWLEDGE_AND_REAL_MCP_VERIFIED'
}
finally{
  $env:TEMP=$previousTemp
  $env:TMP=$previousTmp
  # This directory is created under dist using a fresh GUID for the current test.
  # It contains only ephemeral synthetic test data; never remove any user installation.
  if(Test-Path -LiteralPath $destination){
    try{Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction Stop}
    catch{Write-Warning ('Temporary acceptance folder remains for inspection: '+$destination)}
  }
}