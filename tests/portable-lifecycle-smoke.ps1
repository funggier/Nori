param([string]$Archive='')
if(-not $Archive){
  $projectRoot=Split-Path -Parent $PSScriptRoot
  $version=(Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
  $Archive=Join-Path $projectRoot ('dist\Nori-v'+$version+'-Portable-Windows-x64.zip')
  if(-not(Test-Path -LiteralPath $Archive)){$Archive=Join-Path $projectRoot 'dist\Nori-Portable-Windows-x64.zip'}
}
$ErrorActionPreference='Stop'
$workspace=Join-Path $env:TEMP ('nori-portable-lifecycle-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $workspace|Out-Null
$started=$false;$root=$null
$oldPort=$env:NORI_PORT;$oldData=$env:NORI_DATA_DIR;$oldMcpEnabled=$env:NORI_CHATGPT_MCP_ENABLED
function Invoke-NoriCmd([string]$scriptName) {
  # Launch the .cmd in a separate OS process. Directly piping a .cmd through
  # a PowerShell pipeline can wait for its background Node descendant.
  $info=New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName=$env:ComSpec
  $info.Arguments='/d /c "'+(Join-Path $root $scriptName)+'"'
  $info.WorkingDirectory=$root
  $info.UseShellExecute=$false
  $info.RedirectStandardInput=$true
  $info.CreateNoWindow=$true
  $p=[System.Diagnostics.Process]::Start($info)
  $p.StandardInput.Close()
  try {
    if(-not $p.WaitForExit(30000)) { try{$p.Kill()}catch{}; throw "$scriptName did not exit within 30 seconds" }
    if($p.ExitCode -ne 0){throw "$scriptName failed: exit $($p.ExitCode)"}
  } finally {$p.Dispose()}
}
function Assert-NoriStopped([int]$Port) {
  $runtime=Join-Path $root 'Data\Runtime'
  $markers=@(
    'nori-process.json',
    'nori-instance.lock',
    'chatgpt-mcp-loopback.json',
    'ChatGPT-MCP-Tunnel\tunnel-process.json',
    'ChatGPT-MCP-Tunnel\tunnel-client.pid',
    'ChatGPT-MCP-Tunnel\health-url.txt'
  )
  $left=@($markers | Where-Object {Test-Path -LiteralPath (Join-Path $runtime $_)})
  if($left.Count){throw "Stop left runtime markers: $($left -join ', ')"}
  $rootPrefix=[IO.Path]::GetFullPath($root).TrimEnd('\')+'\'
  $owned=@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $exe=[string]$_.ExecutablePath
    $cmd=([string]$_.CommandLine).Replace('/','\')
    $inside=$false
    if(-not [string]::IsNullOrWhiteSpace($exe)){
      try{$inside=[IO.Path]::GetFullPath($exe).StartsWith($rootPrefix,[StringComparison]::OrdinalIgnoreCase)}catch{}
    }
    $inside -or $cmd.IndexOf($rootPrefix,[StringComparison]::OrdinalIgnoreCase) -ge 0
  })
  if($owned.Count){throw "Stop left installation-owned process(es): $(@($owned|ForEach-Object{[int]$_.ProcessId}) -join ', ')"}
  $ownedPids=@($owned|ForEach-Object{[int]$_.ProcessId})
  $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {
    $_.LocalPort -in @($Port,8899,2234) -and $ownedPids -contains [int]$_.OwningProcess
  })
  if($listeners.Count){throw "Stop left Nori-owned listener(s): $(@($listeners|ForEach-Object{$_.LocalPort}) -join ', ')"}
}

try{
  Expand-Archive -LiteralPath $Archive -DestinationPath $workspace -Force
  $root=Join-Path $workspace 'Nori-Portable-Windows-x64'
  foreach($f in @('Start-Nori.cmd','Start-Nori-8898.cmd','Stop-Nori.cmd','Status-Nori.cmd','scripts\Launch-Nori-Detached.cmd','Runtime\node.exe','Plugins\LocalComputer\vendor\LICENSE','Plugins\LocalComputer\vendor\node_modules\@modelcontextprotocol\sdk\package.json','src\core\understanding\store.mjs','src\core\understanding\LICENSE','Plugins\OngoingUnderstanding\skill.md','Plugins\CreativeApps\plugin.json','Plugins\CreativeApps\skill.md','Plugins\CreativeApps\vendor\LICENSE','Plugins\CreativeApps\vendor\dist\server-stdio.js','Plugins\CreativeApps\vendor\nori-client.mjs','Plugins\CreativeApps\vendor\config\nori-default.json','Plugins\CreativeApps\vendor\node_modules\@modelcontextprotocol\client\package.json','Plugins\WebAccess\plugin.json','Plugins\WebAccess\skill.md','src\core\web-egress.js','Plugins\WebAccess\vendor\node_modules\playwright-core\package.json','Plugins\WebAccess\vendor\node_modules\@mozilla\readability\package.json','docs\WEB_ACCESS_TH.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md')){
    if(!(Test-Path -LiteralPath (Join-Path $root $f))){throw "Portable ZIP missing $f"}
  }
  foreach($secret in @('Config\Local.cmd','Data\Global\memory.json','Plugins\LocalComputer\vendor\local-secrets')){
    if(Test-Path -LiteralPath (Join-Path $root $secret)){throw "Portable ZIP accidentally includes $secret"}
  }
  $socket=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
  $socket.Start();$port=$socket.LocalEndpoint.Port;$socket.Stop()
  $env:NORI_PORT=[string]$port;Remove-Item Env:NORI_DATA_DIR -ErrorAction SilentlyContinue
  # The isolated smoke needs a real External Intelligence save through Core, not a retired direct-memory write.
  $env:NORI_CHATGPT_MCP_ENABLED='1'
  Push-Location $root
  try{
    Invoke-NoriCmd 'Start-Nori.cmd'
    $started=$true
    $record=Get-Content -LiteralPath (Join-Path $root 'Data\Runtime\nori-process.json') -Raw|ConvertFrom-Json
    $firstPid=$record.processId
    Invoke-NoriCmd 'Status-Nori.cmd'
    Invoke-NoriCmd 'Start-Nori.cmd'
    $record2=Get-Content -LiteralPath (Join-Path $root 'Data\Runtime\nori-process.json') -Raw|ConvertFrom-Json
    if($firstPid -ne $record2.processId){throw 'Start-Nori.cmd launched a duplicate Core'}
    $health=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/health") -TimeoutSec 5
    if(!($health.ok -and $health.processId -eq $firstPid)){throw 'Portable lifecycle health identity does not match'}
    $plugins=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/plugins") -TimeoutSec 5
    if(-not ($plugins.plugins|Where-Object {$_.id -eq 'LocalComputer'})){throw 'Local Computer Plugin missing from runtime registry'}
    $expectedSkills=@('ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency','MakePortableProgram','MakeModularProgram','WorkingMindset')
    foreach($id in $expectedSkills){
      $plugin=$plugins.plugins|Where-Object {$_.id -eq $id}|Select-Object -First 1
      if(-not $plugin){throw "Skill-only Plugin $id not found in relocated ZIP"}
      if(-not $plugin.capabilities.skill -or $plugin.capabilities.tools){throw "$id has incorrect Skill-only capabilities"}
      $skill=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/plugins/$id/skill") -TimeoutSec 5
      if(-not $skill.plugin.content){throw "$id skill.md cannot be read"}
    }
    $ref=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/plugins/MakePortableProgram/file?path=references%2Fvalidation.md") -TimeoutSec 5
    if(-not $ref.content){throw 'Relocated Skill reference cannot be read'}
    $ou=$plugins.plugins|Where-Object {$_.id -eq 'OngoingUnderstanding'}|Select-Object -First 1
    if(-not $ou -or -not $ou.capabilities.skill -or -not $ou.capabilities.tools){throw 'OngoingUnderstanding Plugin is not registered correctly'}
    $headers=@{'Content-Type'='application/json'}
    $group=(Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/groups") -Method Post -Headers $headers -Body '{"name":"Portable Memory Test Group"}' -TimeoutSec 5).group
    $creative=$plugins.plugins|Where-Object {$_.id -eq 'CreativeApps'}|Select-Object -First 1
    if(-not $creative -or -not $creative.capabilities.skill -or -not $creative.capabilities.tools){throw 'Creative Apps Plugin not registered in relocated ZIP'}
    $creativeBase="http://127.0.0.1:$port/api/groups/$($group.id)/plugins/CreativeApps"
    $catalog=Invoke-RestMethod -Uri ("$creativeBase/tools?q=creative_set_program_location") -TimeoutSec 20
    if(-not ($catalog.tools|Where-Object {$_.name -eq 'creative_set_program_location'})){throw 'Creative Apps path tool metadata unavailable'}
    $enable=(Invoke-RestMethod -Uri ("$creativeBase/enable") -Method Put -Headers $headers -Body '{"enabled":true,"expectedRevision":0}' -TimeoutSec 5).access
    if(-not $enable.enabled.CreativeApps){throw 'Creative Apps could not be enabled per Group'}
    $testDir=Join-Path $root 'Fixture-Blender'
    New-Item -ItemType Directory -Force -Path $testDir|Out-Null
    $exe=Join-Path $testDir 'blender.exe'
    Set-Content -LiteralPath $exe -Value 'Portable smoke test placeholder; not executable' -Encoding UTF8
    $argsBody=@{toolName='creative_set_program_location';arguments=@{provider='blender';location=$exe;purpose='executable'}}|ConvertTo-Json -Depth 6
    $approval=(Invoke-RestMethod -Uri ("$creativeBase/prepare") -Method Post -Headers $headers -Body $argsBody -TimeoutSec 15).approval
    if(-not $approval.requiresConfirmation){throw 'Creative Apps default permission must ask first'}
    $execBody=@{ticketId=$approval.ticketId;confirmed=$true}|ConvertTo-Json
    $execution=(Invoke-RestMethod -Uri ("$creativeBase/execute") -Method Post -Headers $headers -Body $execBody -TimeoutSec 15).execution
    if(-not $execution.success -or $execution.result.structuredContent.configured){throw 'Creative Apps location test unexpectedly failed or claimed MCP bridge connected'}
    $locationsFile=Join-Path $root 'Data\Plugins\CreativeApps\locations.json'
    if(-not (Test-Path -LiteralPath $locationsFile)){throw 'Portable Creative Apps locations not saved under relocated Data'}
    $savedLoc=Get-Content -LiteralPath $locationsFile -Raw|ConvertFrom-Json
    if($savedLoc.providers.blender.path -ne $exe){throw 'Creative Apps saved incorrect path in relocated copy'}
    $webPlugin=$plugins.plugins|Where-Object {$_.id -eq 'WebAccess'}|Select-Object -First 1
    if(-not $webPlugin -or -not $webPlugin.capabilities.tools){throw 'Web Access Plugin missing in relocated ZIP'}
    $webBase="http://127.0.0.1:$port/api/groups/$($group.id)/plugins/WebAccess"
    $webTools=Invoke-RestMethod -Uri ("$webBase/tools") -TimeoutSec 10
    if(@($webTools.tools).Count -ne 8){throw 'Web Access metadata missing from Portable Core'}
    $providers=Invoke-RestMethod -Uri ("$webBase/providers") -TimeoutSec 10
    if(-not ($providers.providers|Where-Object {$_.id -eq 'wikipedia' -and $_.configured})){throw 'Web Search fallback provider missing'}
    $webEnabled=(Invoke-RestMethod -Uri ("$webBase/enable") -Method Put -Headers $headers -Body '{"enabled":true,"expectedRevision":1}' -TimeoutSec 5).access
    if(-not $webEnabled.enabled.WebAccess){throw 'Web Access could not be enabled'}
    $webApprovalBody=@{toolName='web_read';arguments=@{url='http://127.0.0.1:8787/api/health'}}|ConvertTo-Json -Depth 5
    $blockedTicket=(Invoke-RestMethod -Uri ("$webBase/prepare") -Method Post -Headers $headers -Body $webApprovalBody -TimeoutSec 5).approval
    $blocked=$false
    try{
      $body=@{ticketId=$blockedTicket.ticketId;confirmed=$false}|ConvertTo-Json
      $null=Invoke-RestMethod -Uri ("$webBase/execute") -Method Post -Headers $headers -Body $body -TimeoutSec 8
    }catch{if($_.Exception.Response.StatusCode.value__ -eq 403){$blocked=$true}}
    if(-not $blocked){throw 'Relocated Web Reader did not block localhost SSRF attempt'}
    $uri="http://127.0.0.1:$port/api/groups/$($group.id)/understanding"
    # Core-owned memory deliberately rejects direct operator writes.
    $directDenied=$false
    try {
      $null=Invoke-RestMethod -Uri $uri -Method Put -Headers $headers -Body '{"expectedRevision":0,"summary":"Memory from relocated folder","decisions":["Portable SQLite"],"facts":[],"nextSteps":[]}' -TimeoutSec 5
    }catch { if($_.Exception.Response.StatusCode.value__ -eq 403){$directDenied=$true}else{throw} }
    if(-not $directDenied){throw 'Core-owned Understanding unexpectedly allowed direct operator writes'}
    $sid=[string]$group.rootSessionId
    if(-not $sid){throw 'Relocated runtime did not create the scoped root Session'}
    $sessionUri="http://127.0.0.1:$port/api/groups/$($group.id)/sessions/$sid"
    $selected=(Invoke-RestMethod -Uri $sessionUri -Method Patch -Headers $headers -Body '{"externalIntelligenceProvider":"chatgpt-mcp"}' -TimeoutSec 5).session
    if($selected.externalIntelligenceProvider -ne 'chatgpt-mcp'){throw 'External Intelligence was not selected for the isolated root'}
    $mcpHeaders=@{'Content-Type'='application/json';Accept='application/json, text/event-stream'}
    $rpcBody=@{jsonrpc='2.0';id=1;method='tools/call';params=@{name='nori_read_understanding';arguments=@{groupId=$group.id;sessionId=$sid}}}|ConvertTo-Json -Depth 8
    $mcpUri="http://127.0.0.1:$port/mcp/chatgpt"
    $read=Invoke-RestMethod -Uri $mcpUri -Method Post -Headers $mcpHeaders -Body $rpcBody -TimeoutSec 10
    if($read.result.isError -or $read.error){throw "MCP read failed: $($read|ConvertTo-Json -Depth 8 -Compress)"}
    $record=$read.result.content[0].text|ConvertFrom-Json
    if($record.revision -ne 0){throw "Unexpected initial Understanding revision $($record.revision)"}
    $saveArgs=@{groupId=$group.id;sessionId=$sid;expectedRevision=0;confirmed=$true;changeReason='Portable lifecycle evidence';understanding=@{goal='Portable memory validation';requirements=@();decisions=@('Portable SQLite');current_state='Memory from relocated folder';open_questions=@();next_steps=@();evidence=@()}}
    $rpcBody=@{jsonrpc='2.0';id=2;method='tools/call';params=@{name='nori_save_understanding';arguments=$saveArgs}}|ConvertTo-Json -Depth 10
    $write=Invoke-RestMethod -Uri $mcpUri -Method Post -Headers $mcpHeaders -Body $rpcBody -TimeoutSec 15
    if($write.result.isError -or $write.error){throw "MCP save failed: $($write|ConvertTo-Json -Depth 8 -Compress)"}
    $saved=$write.result.content[0].text|ConvertFrom-Json
    if($saved.revision -ne 1){throw 'OngoingUnderstanding failed to save revision through Core in relocated copy'}
    Write-Output 'CORE_MANAGED_MEMORY_MCP_SAVE_PASS directPutDenied=true revision=1'
    $sqlite=Join-Path $root ("Data\SessionGroups\$($group.id)\OngoingUnderstanding\understanding.sqlite")
    if(-not (Test-Path -LiteralPath $sqlite)){throw 'Portable SQLite database is not located under extracted folder'}
    $verify=(Invoke-RestMethod -Uri ("$uri/verify") -TimeoutSec 5).verification
    if(-not $verify.valid -or $verify.verified_revisions -ne 1){throw 'Portable SQLite hash chain was not verified'}
    Invoke-NoriCmd 'Stop-Nori.cmd'
    $started=$false
    Invoke-NoriCmd 'Status-Nori.cmd'
    Assert-NoriStopped -Port $port
    if(-not (Test-Path -LiteralPath $sqlite)){throw 'Portable memory was lost after Stop'}

    # Simulate a crash-left Core state after the Core is already gone.
    $runtime=Join-Path $root 'Data\Runtime'
    $stalePid=2147483000
    $staleCreated=[DateTime]::UtcNow.AddMinutes(-10).ToString('o')
    @{processId=$stalePid;root=$root;createdUtc=$staleCreated;url=("http://127.0.0.1:$port")} |
      ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'nori-process.json') -Encoding UTF8
    @{pid=$stalePid;root=$root;createdAt=$staleCreated;url=("http://127.0.0.1:$port")} |
      ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'nori-instance.lock') -Encoding UTF8
    @{processId=$stalePid;createdUtc=$staleCreated} |
      ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'chatgpt-mcp-loopback.json') -Encoding UTF8
    Invoke-NoriCmd 'Stop-Nori.cmd'
    Assert-NoriStopped -Port $port
    # Move the extracted application to a path containing spaces
    # then launch and stop it again from the new location.
    $movedRoot=Join-Path $workspace 'Moved Nori - relocated portable'
    Set-Location $workspace
    Move-Item -LiteralPath $root -Destination $movedRoot
    if(Test-Path -LiteralPath $root){throw 'Original extracted folder still exists after relocation'}
    $root=$movedRoot
    Set-Location $root
    Invoke-NoriCmd 'Start-Nori.cmd'
    $started=$true
    $movedRecord=Get-Content -LiteralPath (Join-Path $root 'Data\Runtime\nori-process.json') -Raw|ConvertFrom-Json
    $movedHealth=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/health") -TimeoutSec 5
    if(-not ($movedHealth.ok -and $movedHealth.processId -eq $movedRecord.processId)){throw 'Nori failed to launch from the moved path'}
    $movedMemory=(Invoke-RestMethod -Uri ("$uri/versioned") -TimeoutSec 5).record
    if($movedMemory.revision -ne 1 -or $movedMemory.understanding.current_state -ne 'Memory from relocated folder'){throw 'Core memory was not preserved after moving the extracted folder'}
    Invoke-NoriCmd 'Stop-Nori.cmd'
    $started=$false
    Invoke-NoriCmd 'Status-Nori.cmd'
    Assert-NoriStopped -Port $port
    # Exercise the alternate LAN launcher from the relocated package. The private
    # config intentionally overrides its published example host/password for a
    # safe loopback-only package test.
    @"
set "NORI_HOST=127.0.0.1"
set "NORI_PORT=$port"
set "NORI_LAN_PASSWORD="
"@ | Set-Content -LiteralPath (Join-Path $root 'Config\Local.cmd') -Encoding ASCII
    Invoke-NoriCmd 'Start-Nori-8898.cmd'
    $started=$true
    $launcherRecord=Get-Content -LiteralPath (Join-Path $root 'Data\Runtime\nori-process.json') -Raw|ConvertFrom-Json
    $launcherHealth=Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/health") -TimeoutSec 5
    if(-not ($launcherHealth.ok -and $launcherHealth.processId -eq $launcherRecord.processId)){throw 'Start-Nori-8898.cmd failed to start the relocated package with private-config overrides'}
    if(-not (Test-Path -LiteralPath (Join-Path $root 'Data\Runtime\chatgpt-mcp-loopback.json'))){throw 'Start-Nori-8898.cmd did not enable the ChatGPT-MCP loopback endpoint'}
    Invoke-NoriCmd 'Status-Nori.cmd'
    Invoke-NoriCmd 'Stop-Nori.cmd'
    $started=$false
    Assert-NoriStopped -Port $port
    Remove-Item -LiteralPath (Join-Path $root 'Config\Local.cmd') -Force
    Write-Output ('PORTABLE_LIFECYCLE_OK port={0} firstPid={1} movedPid={2} customLauncherPid={3} movedPath=spaces LocalComputer=installed SkillOnly=5 References=readable OngoingUnderstanding=SQLite-verified CreativeApps=location-saved WebAccess=SSRF-guarded LANLauncher=passed' -f $port,$firstPid,$movedRecord.processId,$launcherRecord.processId)
  }finally{Pop-Location}
}finally{
  if($started -and $root -and (Test-Path (Join-Path $root 'Stop-Nori.cmd'))){
    try{Invoke-NoriCmd 'Stop-Nori.cmd'}catch{}
  }
  if($null -eq $oldPort){Remove-Item Env:NORI_PORT -ErrorAction SilentlyContinue}else{$env:NORI_PORT=$oldPort}
  if($null -eq $oldData){Remove-Item Env:NORI_DATA_DIR -ErrorAction SilentlyContinue}else{$env:NORI_DATA_DIR=$oldData}
  if($null -eq $oldMcpEnabled){Remove-Item Env:NORI_CHATGPT_MCP_ENABLED -ErrorAction SilentlyContinue}else{$env:NORI_CHATGPT_MCP_ENABLED=$oldMcpEnabled}
  Remove-Item -LiteralPath $workspace -Recurse -Force -ErrorAction SilentlyContinue
}
