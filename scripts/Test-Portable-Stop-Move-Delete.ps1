param(
  [Parameter(Mandatory=$true)][string]$PortableRoot
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PortableRoot -ErrorAction Stop).Path
$parent=Split-Path -Parent $root
if((Split-Path -Leaf $parent) -notmatch '^Portable Acceptance [0-9a-f]{32}$' -or
   (Split-Path -Leaf $root) -ne 'Moved Nori With Spaces'){
  throw 'Destructive stop/move/delete acceptance is restricted to the disposable folder created by Test-Portable-Relocation.ps1.'
}
$old=@{}
foreach($name in @('NORI_HOST','NORI_PORT','NORI_DATA_DIR','NORI_LAN_PASSWORD','NORI_SHUTDOWN_TOKEN','NORI_WEB_BROWSER_HEADLESS')){
  $old[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
}
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$port=[int]$listener.LocalEndpoint.Port
$listener.Stop()
$env:NORI_WEB_BROWSER_HEADLESS='0'
$env:NORI_HOST='127.0.0.1'
$env:NORI_PORT=[string]$port
$env:NORI_DATA_DIR=Join-Path $root 'Data\Stop'
. (Join-Path $root 'scripts\Nori-Lifecycle.ps1')
Remove-Item Env:NORI_LAN_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:NORI_SHUTDOWN_TOKEN -ErrorAction SilentlyContinue
$record=$null
$moved=$null

function Start-NoteScriptFixture{
  if(-not(Test-Path -LiteralPath (Join-Path $root 'src\core\notescript\worker.js'))){return}
  $origin="http://127.0.0.1:$port"
  $audio=Invoke-WebRequest -UseBasicParsing -Uri "$origin/notescript/v1/audition/audio?pack=piano&note=60"
  if($audio.StatusCode-ne200 -or $audio.RawContentLength-lt44){throw 'NoteScript real audition did not render'}
  $status=Invoke-RestMethod -Uri "$origin/notescript/status"
  if($status.state-ne'ready'){throw 'NoteScript worker is not ready before stop'}
  Write-Output 'NOTESCRIPT_WORKER_ACTIVE_BEFORE_STOP'
}
function Stop-LiveVoiceFixtureConnection{
  if($script:liveVoiceResponse){$script:liveVoiceResponse.Dispose();$script:liveVoiceClient.Dispose();$script:liveVoiceCts.Dispose();$script:liveVoiceResponse=$null}
}
function Start-LiveVoiceFixture{
  if(-not $env:NORI_TEST_STREAMING_MODEL){return}
  $source=Join-Path $root 'dist\SpeechRelocationEvidence\Data\ModelPackages'
  $target=Join-Path $env:NORI_DATA_DIR 'ModelPackages'
  if(-not(Test-Path -LiteralPath $target)){if(-not(Test-Path -LiteralPath $source)){throw 'Installed streaming migration fixture missing'};Copy-Item -LiteralPath $source -Destination $target -Recurse}
  $origin="http://127.0.0.1:$port"
  $settings=@{enabled=$true;sttProvider='localonnx';sttModel='visai-openspeech-streaming-int8@1.0.0';sttKeepLoaded=$true;ttsProvider='localpython';ttsModel='makham-paradee@1.0.0';ttsVoice='paradee_thai';ttsKeepLoaded=$true}
  $null=Invoke-RestMethod -Method Put -Uri "$origin/api/live-voice/settings" -ContentType 'application/json' -Body ($settings|ConvertTo-Json -Compress)
  $deadline=[DateTime]::UtcNow.AddSeconds(90)
  do{$status=Invoke-RestMethod -Uri "$origin/api/live-voice/status";if($status.stt.state-eq'ready' -and $status.tts.state-eq'ready'){break};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow-lt$deadline)
  if($status.stt.state-ne'ready' -or $status.tts.state-ne'ready'){throw 'Real live speech workers not ready before Stop'}
  $group=(Invoke-RestMethod -Method Post -Uri "$origin/api/groups" -ContentType 'application/json' -Body (@{name=('Live voice stop fixture '+[guid]::NewGuid().ToString('N'))}|ConvertTo-Json -Compress)).group
  $gid=$group.id;$sid=$group.rootSessionId
  $workspace=(Invoke-RestMethod -Uri "$origin/api/groups/$gid/workspace").workspace
  $null=Invoke-RestMethod -Method Put -Uri "$origin/api/groups/$gid/workspace" -ContentType 'application/json' -Body (@{expectedRevision=$workspace.revision;roleConfiguration=@{mode='split_conversation';understanding='qwen3.5:4b'}}|ConvertTo-Json -Depth 6 -Compress)
  $lease=Invoke-RestMethod -Method Post -Uri "$origin/api/live-voice/start" -ContentType 'application/json' -Body (@{gid=$gid;sid=$sid}|ConvertTo-Json -Compress)
  Add-Type -AssemblyName System.Net.Http
  $script:liveVoiceClient=[Net.Http.HttpClient]::new();$script:liveVoiceCts=[Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds(20))
  $script:liveVoiceResponse=$script:liveVoiceClient.GetAsync("$origin/api/live-voice/$($lease.id)/events",[Net.Http.HttpCompletionOption]::ResponseHeadersRead,$script:liveVoiceCts.Token).GetAwaiter().GetResult()
  if(-not $script:liveVoiceResponse.IsSuccessStatusCode){throw 'Live Voice events transport did not open'}
  $script:liveVoiceCts.CancelAfter([Threading.Timeout]::Infinite)
  $pcm=New-Object byte[] 6400;for($i=0;$i-lt$pcm.Length;$i+=2){$pcm[$i]=160;$pcm[$i+1]=15}
  $ack=Invoke-RestMethod -Method Post -Uri "$origin/api/live-voice/$($lease.id)/frame" -ContentType 'application/json' -Body (@{seq=0;pcm=[Convert]::ToBase64String($pcm)}|ConvertTo-Json -Compress)
  if($ack.phase-ne'recognizing' -or -not (Invoke-RestMethod -Uri "$origin/api/live-voice/status").stt.leased){throw 'Live Voice streaming lease not active before Stop'}
  Write-Output 'LIVE_VOICE_REAL_WORKERS_AND_STREAM_ACTIVE_BEFORE_STOP'
}
function Invoke-WorkspaceFixtureTool($gid,$sid,$name,$arguments){
  $base="http://127.0.0.1:$port/api/groups/$gid/plugins/LocalComputer"
  $prepared=Invoke-RestMethod -Method Post -Uri "$base/prepare" -ContentType 'application/json' -Body (@{sessionId=$sid;toolName=$name;arguments=$arguments}|ConvertTo-Json -Depth 8 -Compress)
  $response=Invoke-RestMethod -Method Post -Uri "$base/execute" -ContentType 'application/json' -Body (@{ticketId=$prepared.approval.ticketId;confirmed=$true}|ConvertTo-Json -Compress)
  if(-not $response.execution.success){throw "Workspace tool $name failed: $($response.execution|ConvertTo-Json -Depth 8 -Compress)"}
  return $response.execution.result.structuredContent
}
function Start-WorkspaceFixture{
  if(-not (Test-Path -LiteralPath (Join-Path $root 'Runtime\Execution\NoriJobRunner.exe'))){return @()}
  $origin="http://127.0.0.1:$port"
  $group=(Invoke-RestMethod -Method Post -Uri "$origin/api/groups" -ContentType 'application/json' -Body (@{name=('Stop fixture '+[guid]::NewGuid().ToString('N'))}|ConvertTo-Json -Compress)).group
  $gid=$group.id;$sid=$group.rootSessionId
  if(-not $sid){throw 'Workspace acceptance requires scoped Main Session'}
  $base="$origin/api/groups/$gid"
  $access=(Invoke-RestMethod -Uri "$base/plugin-access").access
  $access=(Invoke-RestMethod -Method Put -Uri "$base/plugins/LocalComputer/enable" -ContentType 'application/json' -Body (@{enabled=$true;expectedRevision=$access.revision}|ConvertTo-Json -Compress)).access
  $null=Invoke-RestMethod -Method Put -Uri "$base/plugins/LocalComputer/permission" -ContentType 'application/json' -Body (@{permission='allow';acknowledgedRisk=$true;expectedRevision=$access.revision}|ConvertTo-Json -Compress)
  $script=@'
const fs=require('node:fs'),cp=require('node:child_process');
if(process.argv[2]==='child'){
  const loopback=require('node:path').join(process.env.SystemRoot,'System32','PING.EXE');
  const grand=cp.spawn(loopback,['-n','180','127.0.0.1'],{cwd:process.env.SystemRoot,detached:true,stdio:'ignore',windowsHide:true});
  grand.once('error',err=>{fs.writeFileSync('fixture-error.txt',String(err));process.exit(11);});
  grand.once('spawn',()=>{grand.unref();fs.writeFileSync('owned-pids.json',JSON.stringify({child:process.pid,grandchild:grand.pid}));});
  setInterval(()=>{},1000);
}else{
  const child=cp.spawn(process.execPath,[__filename,'child'],{detached:true,stdio:'ignore',windowsHide:true});
  child.unref();
}
'@
  $null=Invoke-WorkspaceFixtureTool $gid $sid 'workspace_write_script' @{path='Scripts/owned.cjs';content=$script}
  $started=Invoke-WorkspaceFixtureTool $gid $sid 'workspace_run_script' @{path='Scripts/owned.cjs';runtime='node'}
  if(-not $started.session_id){throw 'No managed Workspace process ID returned'}
  $file=Join-Path $env:NORI_DATA_DIR "SessionGroups\$gid\Sessions\$sid\Exec\owned-pids.json"
  $deadline=[DateTime]::UtcNow.AddSeconds(15)
  while(-not (Test-Path -LiteralPath $file) -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 100}
  if(-not (Test-Path -LiteralPath $file)){throw 'Nested fixture did not create exact PID evidence'}
  $pids=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json
  $owned=@()
  foreach($id in @($pids.child,$pids.grandchild)){
    if(-not $id){throw 'Missing nested process PID'}
    $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$id)" -ErrorAction SilentlyContinue
    if(-not $proc){throw "Nested fixture process $id not alive before Stop"}
    $owned+=@{process=$proc}
  }
  Write-Host "WORKSPACE_NESTED_PROCESSES_READY $($pids.child) $($pids.grandchild)"
  return $owned
}


function Assert-ComputerAliasReleased {
  if(Test-Path -LiteralPath (Join-Path $NoriRuntime 'browser-profile-drive.json')){throw 'Owned profile alias marker remains'}
  $drive=$script:browserAlias.drive; $rows=@(& subst.exe);if($LASTEXITCODE-ne 0){throw 'Cannot verify alias cleanup'}
  if(@($rows | Where-Object {$_ -match ('^'+[regex]::Escape($drive+'\')+':?\s*=>\s*')} ).Count){throw 'Owned profile alias drive remains'}
  Write-Host "NORI_COMPUTER_PROFILE_ALIAS_STOP_PASS $drive"
}
function Start-ComputerFixture($rootPid){
  $origin="http://127.0.0.1:$port"
  $group=(Invoke-RestMethod -Method Post -Uri "$origin/api/groups" -ContentType 'application/json' -Body (@{name=('Browser stop fixture '+[guid]::NewGuid().ToString('N'))}|ConvertTo-Json -Compress)).group
  # Force the long-profile branch with an existing legacy profile while keeping the unrelated Workspace fixture shallow.
  $legacy=Join-Path $NoriData "SessionGroups\$($group.id)\WebAccess\BrowserProfile\chromium"
  if($legacy.Length-le185){throw 'Legacy profile fixture is not sufficiently long for alias acceptance'}
  New-Item -ItemType Directory -Force -Path $legacy|Out-Null
  $base="$origin/api/groups/$($group.id)"
  $access=(Invoke-RestMethod -Uri "$base/plugin-access").access
  $null=Invoke-RestMethod -Method Put -Uri "$base/plugins/WebAccess/enable" -ContentType 'application/json' -Body (@{enabled=$true;expectedRevision=$access.revision}|ConvertTo-Json -Compress)
  $control=Invoke-RestMethod -Method Post -Uri "$base/computer/takeover" -ContentType 'application/json' -Body '{}'
  if($control.state.owner -ne 'human' -or -not $control.state.open -or -not $control.lease){throw 'NoriComputer did not acquire live operator browser'}
  if($control.state.displayMode -ne 'native-window'){throw 'Portable native Browser Window unavailable'}
  if($control.state.profileStatus.mode -ne 'alias-in-use' -or $control.state.profileStatus.pathLength -le $control.state.profileStatus.budget -or $control.state.profileStatus.effectivePathLength -gt $control.state.profileStatus.budget){throw 'Deep profile did not use a verified short alias'}
  $aliasPath=Join-Path $NoriRuntime 'browser-profile-drive.json';$script:browserAlias=Get-Content -LiteralPath $aliasPath -Raw | ConvertFrom-Json
  if($script:browserAlias.target -ine $NoriData){throw 'Short alias target does not match this test Data'}
  Add-Type -AssemblyName System.Net.Http
  $script:browserClient=[Net.Http.HttpClient]::new()
  $script:browserCts=[Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds(20))
  $script:browserResponse=$script:browserClient.GetAsync("$base/computer/stream",[Net.Http.HttpCompletionOption]::ResponseHeadersRead,$script:browserCts.Token).GetAwaiter().GetResult()
  if(-not $script:browserResponse.IsSuccessStatusCode){throw 'Native Browser Window stream did not open'}
  $script:browserStream=$script:browserResponse.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
  function Read-ExactNative([int]$n){$b=New-Object byte[] $n;$i=0;while($i-lt$n){$k=$script:browserStream.ReadAsync($b,$i,$n-$i,$script:browserCts.Token).GetAwaiter().GetResult();if($k-le 0){throw 'Native stream ended early'};$i+=$k};return ,$b}
  $head=Read-ExactNative 8;$m=[BitConverter]::ToUInt32($head,0);$n=[BitConverter]::ToUInt32($head,4)
  if($m-lt2-or$m-gt16384-or$n-lt100-or$n-gt4000000){throw 'Invalid native stream frame'}
  $meta=[Text.Encoding]::UTF8.GetString((Read-ExactNative $m))|ConvertFrom-Json;$bytes=Read-ExactNative $n
  if($meta.displayMode-ne 'native-window' -or $bytes[0]-ne255 -or $bytes[1]-ne216){throw 'Actual native browser frame missing'}
  # Keep this live response open while Stop is invoked, to prove the stream and helper are shut down.
  $script:browserCts.CancelAfter([Threading.Timeout]::Infinite)
  $owned=@(Get-NoriProcessTree ([int]$rootPid) | Where-Object {
    $_.process.Name -match '^(chrome|chrome-headless-shell|chromium|NoriBrowserWindow)\.exe$' -and
    $_.process.ExecutablePath -and $_.process.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)
  })
  if(!$owned.Count-or -not @($owned|Where-Object {$_.process.Name-eq 'NoriBrowserWindow.exe'}).Count){throw 'No owned native browser capture helper found for NoriComputer'}
  Write-Host "NORI_COMPUTER_BROWSER_OWNED_BEFORE_STOP $($owned.Count)"
  return $owned
}

try{
  # Exercise the emergency Process Tree Fallback first by removing only the
  # disposable test instance's shutdown token. The normal authenticated
  # Graceful Shutdown is exercised on a fresh start below.
  & (Join-Path $root 'Start-Nori.cmd')
  if(-not $?) {throw 'Portable Nori failed to start for forced-fallback acceptance.'}
  $record=Get-NoriRecord
  if(-not $record -or -not(Get-NoriIdentity $record)){throw 'Fallback test Nori process identity was not recorded.'}
  Start-NoteScriptFixture
  $workspaceOwned=@(Start-WorkspaceFixture)
  $computerOwned=@(Start-ComputerFixture ([int]$record.processId))
  Start-LiveVoiceFixture
  $owned=@(Get-NoriProcessTree ([int]$record.processId))+@($workspaceOwned)+@($computerOwned)
  if(!$owned.Count){throw 'Could not snapshot the fallback test Nori process tree.'}
  $record.shutdownToken=$null
  [IO.File]::WriteAllText($NoriState,($record|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
  & (Join-Path $root 'Stop-Nori.cmd')
  if(-not $?) {throw 'Portable Nori Process Tree Fallback reported failure.'}
  if(Get-NoriIdentity $record){throw 'Portable Nori Core remains running after Process Tree Fallback.'}
  $remaining=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($remaining.Count){throw "Fallback Nori port $port remains listening."}
  foreach($entry in $owned){
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$entry.process.ProcessId)" -ErrorAction SilentlyContinue
    if($live -and $live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks){
      throw "Fallback-owned Nori process remains after Stop: PID $($entry.process.ProcessId)"
    }
  }
  if(Test-Path -LiteralPath $NoriState){throw 'Fallback lifecycle state remains after successful Stop.'}
  Assert-ComputerAliasReleased
  Write-Output 'NORI_COMPUTER_BROWSER_FALLBACK_STOP_PASS'
  Write-Output 'PORTABLE_PROCESS_TREE_FALLBACK_PASS'
  Stop-LiveVoiceFixtureConnection
  if($script:browserResponse){$script:browserResponse.Dispose();$script:browserClient.Dispose();$script:browserCts.Dispose();$script:browserResponse=$null}

  # Start the same relocated application again and prove the preferred
  # authenticated, awaited Graceful Shutdown path independently.
  $record=$null;$owned=@()
  & (Join-Path $root 'Start-Nori.cmd')
  if(-not $?) {throw 'Portable Nori failed to restart for graceful-stop acceptance.'}
  $record=Get-NoriRecord
  if(-not $record -or -not(Get-NoriIdentity $record)){throw 'Graceful test Nori process identity was not recorded.'}
  Start-NoteScriptFixture
  $workspaceOwned=@(Start-WorkspaceFixture)
  $computerOwned=@(Start-ComputerFixture ([int]$record.processId))
  Start-LiveVoiceFixture
  $owned=@(Get-NoriProcessTree ([int]$record.processId))+@($workspaceOwned)+@($computerOwned)
  if(!$owned.Count){throw 'Could not snapshot the graceful test Nori process tree.'}
  & (Join-Path $root 'Stop-Nori.cmd')
  if(-not $?) {throw 'Portable Nori Graceful Stop CMD wrapper reported failure.'}
  if(Get-NoriIdentity $record){throw 'Portable Nori Core remains running after Graceful Stop.'}
  $remaining=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($remaining.Count){throw "Portable Nori port $port remains listening after Graceful Stop."}
  foreach($entry in $owned){
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$entry.process.ProcessId)" -ErrorAction SilentlyContinue
    if($live -and $live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks){
      throw "Owned Nori process remains after Graceful Stop: PID $($entry.process.ProcessId)"
    }
  }
  if(Test-Path -LiteralPath $NoriState){throw 'Managed process state file remains after successful Graceful Stop.'}
  Assert-ComputerAliasReleased
  $moved=Join-Path $parent ('Moved Nori With Spaces - stopped '+[guid]::NewGuid().ToString('N'))
  Move-Item -LiteralPath $root -Destination $moved -ErrorAction Stop
  if(Test-Path -LiteralPath $root){throw 'Portable root still exists after move.'}
  if(-not(Test-Path -LiteralPath $moved -PathType Container)){throw 'Portable root move destination is missing.'}
  Remove-Item -LiteralPath $moved -Recurse -Force -ErrorAction Stop
  if(Test-Path -LiteralPath $moved){throw 'Moved portable root could not be fully deleted.'}
  Write-Output 'NORI_COMPUTER_BROWSER_GRACEFUL_STOP_PASS'
  Write-Output 'PORTABLE_STOP_MOVE_DELETE_PASS'
  Stop-LiveVoiceFixtureConnection
  if($script:browserResponse){$script:browserResponse.Dispose();$script:browserClient.Dispose();$script:browserCts.Dispose();$script:browserResponse=$null}
}finally{
  Stop-LiveVoiceFixtureConnection
  if($record -and (Get-NoriIdentity $record) -and (Test-Path -LiteralPath $root)){
    try{& (Join-Path $root 'scripts\Stop-Nori.ps1')|Out-Null}catch{Write-Warning 'Emergency cleanup of disposable acceptance Nori failed.'}
  }
  foreach($name in $old.Keys){
    if($null -eq $old[$name]){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
    else{[Environment]::SetEnvironmentVariable($name,$old[$name],'Process')}
  }
}
