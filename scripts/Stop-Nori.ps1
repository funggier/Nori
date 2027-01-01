. (Join-Path $PSScriptRoot 'Nori-Lifecycle.ps1')

function Stop-NoriBrowserAlias {
  $record = Join-Path $NoriRuntime 'browser-profile-drive.json'
  if (!(Test-Path -LiteralPath $record -PathType Leaf)) { return }
  $nodes=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
  $systemNode=Get-Command node.exe -ErrorAction SilentlyContinue
  if($systemNode -and $systemNode.Source){$nodes+=@($systemNode.Source)}
  $node=@($nodes|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -First 1)
  if(!$node.Count){throw 'NORI_PROFILE_ALIAS_CLEANUP_FAILED: No verified Node runtime for alias cleanup.'}
  & $node[0] (Join-Path $PSScriptRoot 'Release-NoriBrowserProfileAlias.mjs') $NoriData
  if($LASTEXITCODE-ne 0 -or (Test-Path -LiteralPath $record)){throw 'NORI_PROFILE_ALIAS_CLEANUP_FAILED: Refusing to report STOPPED until owned alias is reconciled.'}
}
function Stop-NoriLocalPythonAlias {
  $record = Join-Path $NoriData 'ModelPackages\LocalPython\localpython-drive.json'
  if (!(Test-Path -LiteralPath $record -PathType Leaf)) { return }
  $nodes=@((Join-Path $NoriRoot 'Runtime\node.exe'),(Join-Path $NoriRoot 'Runtime\node\node.exe'))
  $systemNode=Get-Command node.exe -ErrorAction SilentlyContinue
  if($systemNode -and $systemNode.Source){$nodes+=@($systemNode.Source)}
  $node=@($nodes|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -First 1)
  if(!$node.Count){throw 'NORI_LOCALPYTHON_ALIAS_CLEANUP_FAILED: Node runtime missing.'}
  & $node[0] (Join-Path $NoriRoot 'src\core\voice-input\localpython-host\release-stale-alias.mjs') $NoriData
  if($LASTEXITCODE-ne 0 -or (Test-Path -LiteralPath $record)){throw 'NORI_LOCALPYTHON_ALIAS_CLEANUP_FAILED: Refusing to report STOPPED until owned alias is reconciled.'}
}
function Clear-NoriStaleRuntimeMarkers([object]$Record) {
  $recordPid = if ($Record -and ($Record.processId -as [int])) { [int]$Record.processId } else { 0 }
  if ($recordPid -gt 0) {
    $live = Get-CimInstance Win32_Process -Filter "ProcessId=$recordPid" -ErrorAction SilentlyContinue
    if ($live -and $Record.createdUtc) {
      $reported = [DateTime]::Parse([string]$Record.createdUtc).ToUniversalTime()
      if ([Math]::Abs(($live.CreationDate.ToUniversalTime() - $reported).TotalSeconds) -le 3) {
        throw "NORI_PROCESS_STILL_PRESENT: PID $recordPid still matches the recorded Nori process identity."
      }
    }
  }

  if (Test-Path -LiteralPath $NoriState -PathType Leaf) {
    try {
      $current = Get-Content -LiteralPath $NoriState -Raw -Encoding UTF8 | ConvertFrom-Json
      $rootMatches = [string]::Equals([string]$current.root, $NoriRoot, [StringComparison]::OrdinalIgnoreCase)
      $pidMatches = ($recordPid -le 0) -or ([int]$current.processId -eq $recordPid)
      if (-not $Record -or ($rootMatches -and $pidMatches)) {
        Remove-Item -LiteralPath $NoriState -Force
      }
    } catch {
      if (-not $Record) { Remove-Item -LiteralPath $NoriState -Force }
      else { throw "NORI_STATE_RECONCILIATION_FAILED: $($_.Exception.Message)" }
    }
  }

  $mcpStatePath = Join-Path $NoriRuntime 'chatgpt-mcp-loopback.json'
  if (Test-Path -LiteralPath $mcpStatePath -PathType Leaf) {
    try {
      $mcpState = Get-Content -LiteralPath $mcpStatePath -Raw -Encoding UTF8 | ConvertFrom-Json
      $mcpPid = [int]$mcpState.processId
      $mcpLive = if ($mcpPid -gt 0) { Get-CimInstance Win32_Process -Filter "ProcessId=$mcpPid" -ErrorAction SilentlyContinue } else { $null }
      $mcpSame = $false
      if ($mcpLive -and $mcpState.createdUtc) {
        $mcpCreated = [DateTime]::Parse([string]$mcpState.createdUtc).ToUniversalTime()
        $mcpSame = [Math]::Abs(($mcpLive.CreationDate.ToUniversalTime() - $mcpCreated).TotalSeconds) -le 3
      }
      if ($mcpSame) {
        throw "NORI_MCP_STATE_STILL_OWNED: PID $mcpPid still matches the MCP loopback process identity."
      }
      if (-not $Record -or $mcpPid -eq $recordPid) {
        Remove-Item -LiteralPath $mcpStatePath -Force
      }
    } catch {
      if (-not $Record) { Remove-Item -LiteralPath $mcpStatePath -Force }
      else { throw "NORI_MCP_STATE_RECONCILIATION_FAILED: $($_.Exception.Message)" }
    }
  }

  # The installation lock is deliberately stored under the app root, even
  # when NORI_DATA_DIR points elsewhere. Remove it only when its exact owner
  # PID + creation time is no longer alive.
  $instanceLockPath = Join-Path $NoriRoot 'Data\Runtime\nori-instance.lock'
  if (Test-Path -LiteralPath $instanceLockPath -PathType Leaf) {
    try {
      $lockRecord = Get-Content -LiteralPath $instanceLockPath -Raw -Encoding UTF8 | ConvertFrom-Json
      $lockPid = [int]$lockRecord.pid
      $lockProcess = if ($lockPid -gt 0) { Get-CimInstance Win32_Process -Filter "ProcessId=$lockPid" -ErrorAction SilentlyContinue } else { $null }
      if ($lockProcess) {
        if (-not $lockRecord.createdAt) {
          throw 'NORI_INSTANCE_LOCK_UNVERIFIABLE: Live lock PID has no creation timestamp.'
        }
        $lockCreated = [DateTime]::Parse([string]$lockRecord.createdAt).ToUniversalTime()
        $sameLockOwner = [Math]::Abs(($lockProcess.CreationDate.ToUniversalTime() - $lockCreated).TotalSeconds) -le 3
        if ($sameLockOwner) {
          throw "NORI_INSTANCE_LOCK_STILL_OWNED: PID $lockPid still matches this installation's lock."
        }
      }
      Remove-Item -LiteralPath $instanceLockPath -Force
    } catch {
      if ($_.Exception.Message -like 'NORI_INSTANCE_LOCK_STILL_OWNED:*' -or
          $_.Exception.Message -like 'NORI_INSTANCE_LOCK_UNVERIFIABLE:*') { throw }
      throw "NORI_INSTANCE_LOCK_RECONCILIATION_FAILED: $($_.Exception.Message)"
    }
  }
  $remainingMarkers = @()
  if (Test-Path -LiteralPath $NoriState -PathType Leaf) { $remainingMarkers += 'nori-process.json' }
  if (Test-Path -LiteralPath $mcpStatePath -PathType Leaf) { $remainingMarkers += 'chatgpt-mcp-loopback.json' }
  if (Test-Path -LiteralPath $instanceLockPath -PathType Leaf) { $remainingMarkers += 'nori-instance.lock' }
  if ($remainingMarkers.Count) {
    throw ('NORI_RUNTIME_MARKERS_REMAIN: Refusing to report STOPPED while unverified marker(s) remain: ' + ($remainingMarkers -join ', '))
  }
  Write-Host '[Nori] Verified stale Core, MCP loopback and installation-lock markers are reconciled.'
}

function Stop-NoriOwnedTunnel {
  $tunnelStop = Join-Path $PSScriptRoot 'Stop-Nori-ChatGPT-MCP-Tunnel.ps1'
  if (-not (Test-Path -LiteralPath $tunnelStop -PathType Leaf)) {
    throw "NORI_TUNNEL_STOP_SCRIPT_MISSING: $tunnelStop"
  }
  Write-Host '[Nori] Stopping this installation ChatGPT-MCP Tunnel ...'
  $output = @(& powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $tunnelStop 2>&1)
  $exitCode = $LASTEXITCODE
  foreach ($line in $output) { Write-Host ([string]$line) }
  if ($exitCode -ne 0) {
    throw "NORI_TUNNEL_SHUTDOWN_FAILED: Stop-Nori-ChatGPT-MCP-Tunnel.ps1 exited $exitCode."
  }
  Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
  $paths = Get-NoriChatGPTTunnelPaths
  $remaining = @(
    Get-CimInstance Win32_Process -Filter "Name='tunnel-client.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $exe = [string]$_.ExecutablePath
      $command = ([string]$_.CommandLine).Replace('/','\')
      if ([string]::IsNullOrWhiteSpace($exe)) { return $false }
      try { $exe = [IO.Path]::GetFullPath($exe) } catch { return $false }
      [string]::Equals($exe, [IO.Path]::GetFullPath($paths.ClientFile), [StringComparison]::OrdinalIgnoreCase) -and
        $command.IndexOf([IO.Path]::GetFullPath($paths.ProfileFile).Replace('/','\'), [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
  )
  if ($remaining.Count) {
    $ids = @($remaining | ForEach-Object { [int]$_.ProcessId }) -join ', '
    throw "NORI_TUNNEL_SHUTDOWN_FAILED: This installation still has tunnel-client process(es): $ids"
  }
  $remainingMarkers = @($paths.StateFile, $paths.PidFile, $paths.HealthUrlFile) |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
  if ($remainingMarkers.Count) {
    throw ('NORI_TUNNEL_MARKERS_REMAIN: Refusing to report STOPPED while Tunnel marker(s) remain: ' + ($remainingMarkers -join ', '))
  }
}

# If Core has already exited, detached managed executables may no longer be in
# its process tree. Discover bundled binaries only by this installation's exact
# directory boundary; never stop a process merely because its command line
# mentions the root. Unknown executables in the root are reported, not guessed.
function Get-NoriInstallationExecutableProcesses {
  $rootPrefix = [IO.Path]::GetFullPath($NoriRoot).TrimEnd('\') + '\'
  $managedPrefixes = @('Runtime','Plugins' | ForEach-Object {
    [IO.Path]::GetFullPath((Join-Path $NoriRoot $_)).TrimEnd('\') + '\'
  })
  foreach ($candidate in @(Get-CimInstance Win32_Process -ErrorAction Stop)) {
    $exe = [string]$candidate.ExecutablePath
    if ([string]::IsNullOrWhiteSpace($exe)) { continue }
    try { $exe = [IO.Path]::GetFullPath($exe) } catch { continue }
    if (-not $exe.StartsWith($rootPrefix,[StringComparison]::OrdinalIgnoreCase)) { continue }
    $managed = @($managedPrefixes | Where-Object {
      $exe.StartsWith($_,[StringComparison]::OrdinalIgnoreCase)
    }).Count -gt 0
    [pscustomobject]@{process=$candidate; executable=$exe; managed=$managed}
  }
}

function Stop-NoriBundledOrphans {
  # After the normal Core/tunnel shutdown, sweep detached executables launched
  # from this installation's bundled Runtime/Plugins. PID creation time and
  # executable path are both rechecked before terminating a tree.
  for ($attempt=0; $attempt -lt 3; $attempt++) {
    $candidates = @(Get-NoriInstallationExecutableProcesses | Where-Object {$_.managed})
    foreach ($entry in $candidates) {
      $id = [int]$entry.process.ProcessId
      $live = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
      if (-not $live -or $live.CreationDate.ToUniversalTime().Ticks -ne $entry.process.CreationDate.ToUniversalTime().Ticks) { continue }
      if (-not [string]::Equals([string]$live.ExecutablePath,$entry.executable,[StringComparison]::OrdinalIgnoreCase)) {
        throw "NORI_BUNDLED_PROCESS_IDENTITY_CHANGED: PID $id"
      }
      Write-Host "[Nori] Stopping detached bundled process PID $id ($([IO.Path]::GetFileName($entry.executable)))."
      try { $null = Stop-NoriProcessTree -RootProcess $live }
      catch {
        if (Test-NoriSameProcessInstance $entry) { throw }
      }
    }
    if (-not @(Get-NoriInstallationExecutableProcesses | Where-Object {$_.managed}).Count) { break }
    Start-Sleep -Milliseconds 100
  }
  $remaining = @(Get-NoriInstallationExecutableProcesses)
  if ($remaining.Count) {
    $details = @($remaining | ForEach-Object {
      "PID $([int]$_.process.ProcessId) ($($_.executable))"
    }) -join ', '
    throw "NORI_INSTALLATION_EXECUTABLES_REMAIN: Refusing to report STOPPED while processes from this installation remain: $details"
  }
  Write-Host '[Nori] Verified no executable process remains inside this installation.'
}

$status=Read-NoriStatus
if(!$status.running){
  if($status.unverified.Count){
    throw 'A process is running this installation server entry point, but its executable identity could not be verified. Refusing to report STOPPED or terminate it.'
  }
  Stop-NoriOwnedTunnel
  Stop-NoriBundledOrphans
  Stop-NoriBrowserAlias
  Stop-NoriLocalPythonAlias
  Clear-NoriStaleRuntimeMarkers -Record $status.record
  Write-Host '[Nori] STOPPED: no running Nori Core process or owned Tunnel remains.'
  exit 0
}
$rootProcess=$status.instance
$secondCheck=Get-NoriIdentity $status.record
if(!$secondCheck -or [int]$secondCheck.ProcessId -ne [int]$rootProcess.ProcessId -or
   $secondCheck.CreationDate.ToUniversalTime().Ticks -ne $rootProcess.CreationDate.ToUniversalTime().Ticks){
  throw 'Process identity changed before termination; refusing to stop.'
}
$owned=@(Get-NoriProcessTree ([int]$rootProcess.ProcessId))
if(!$owned.Count -or $owned[0].process.CreationDate.ToUniversalTime().Ticks -ne $rootProcess.CreationDate.ToUniversalTime().Ticks){
  throw 'Cannot snapshot the verified Nori process tree.'
}
$shutdownMode='forced_fallback'
if($status.record.shutdownToken){
  try{
    $headers=@{'X-Nori-Shutdown-Token'=[string]$status.record.shutdownToken}
    $base=[string]$status.record.url
    $uri=[Uri]$base
    if($uri.Host -notin @('localhost','127.0.0.1','::1','[::1]')){
      $secret=Get-NoriLanPassword -Port $uri.Port
      $secretFile=Join-Path $NoriRuntime 'lan-password.txt'
      if(!$secret -and (Test-Path -LiteralPath $secretFile -PathType Leaf)){
        $secret=[IO.File]::ReadAllText($secretFile).TrimEnd([char[]]@([char]13,[char]10))
      }
      if(!$secret){throw 'LAN shutdown requires the local Nori LAN password.'}
      $basic='nori:'+$secret
      $headers['Authorization']='Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($basic))
    }
    $healthHeaders=@{}
    if($headers.ContainsKey('Authorization')){$healthHeaders['Authorization']=$headers['Authorization']}
    $health=Invoke-NoriApiJson -Url ($base.TrimEnd('/')+'/api/health') -Headers $healthHeaders -TimeoutSec 2 -CaFile ([string]$status.record.tlsCaFile)
    if(!(Test-NoriApiIdentity $health ([int]$status.record.processId))){throw 'Nori API identity did not match the verified installation.'}
    $response=Invoke-NoriApiJson -Method Post -Url ($base.TrimEnd('/')+'/api/shutdown') -Headers $headers -TimeoutSec 4 -CaFile ([string]$status.record.tlsCaFile)
    if($response.ok -and $response.shutdown -in @('accepted','already_requested')){
      $shutdownMode='graceful'
      Write-Host '[Nori] Graceful shutdown requested; waiting for Browser, Plugin and Runtime cleanup...'
    }
  }catch{
    Write-Warning ('Graceful shutdown request was not confirmed; using verified process-tree fallback: '+$_.Exception.Message)
  }
}
if($shutdownMode -eq 'graceful'){
  for($attempt=0;$attempt -lt 150;$attempt++){
    if(-not(Get-NoriIdentity $status.record)){break}
    Start-Sleep -Milliseconds 100
  }
}
if(Get-NoriIdentity $status.record){
  Write-Host "[Nori] Stopping owned Nori process tree rooted at PID $($rootProcess.ProcessId) ..."
  $treeResult=Stop-NoriProcessTree $rootProcess
  $stoppedCount=[int]$treeResult.stoppedProcessCount
}else{
  # Graceful Core exit should close every managed child. Sweep only the
  # creation-time identities captured beneath this exact Nori root.
  $tracked=@{}
  foreach($entry in $owned){$tracked[[int]$entry.process.ProcessId]=$entry}
  for($attempt=0;$attempt -lt 60;$attempt++){
    foreach($entry in @($tracked.Values | Sort-Object depth -Descending)){
      if(Test-NoriSameProcessInstance $entry){
        Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
      }
    }
    $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_})
    if(!$remaining.Count){break}
    Start-Sleep -Milliseconds 100
  }
  $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
  if($remaining.Count){throw "Nori exited but owned child processes remain: $($remaining -join ', ')"}
  $stoppedCount=$tracked.Count
}
if(Get-NoriIdentity $status.record){throw 'Nori Core is still running after process-tree shutdown.'}
$remainingOwned=@($owned | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
if($remainingOwned.Count){throw "Nori still owns running child processes: $($remainingOwned -join ', ')"}
if($status.record.url){
  $noriUri=[Uri]$status.record.url
  $portListeners=@(Get-NetTCPConnection -State Listen -LocalPort $noriUri.Port -ErrorAction SilentlyContinue)
  foreach($listener in $portListeners){
    $owner=@($owned | Where-Object {[int]$_.process.ProcessId -eq [int]$listener.OwningProcess} | Select-Object -First 1)
    if($owner.Count -and (Test-NoriSameProcessInstance $owner[0])){
      throw "Nori listener remains on port $($noriUri.Port), owned by verified PID $($listener.OwningProcess)."
    }
  }
  if($portListeners.Count){Write-Warning "Port $($noriUri.Port) is now owned by another process; it was not stopped."}
  else{Write-Host "[Nori] Verified listener port $($noriUri.Port) is released."}
}
# Tunnel is a detached process, not a child of Nori Core. Stop and verify it
# only after Core shutdown has fenced any automatic reconnect/startup work.
Stop-NoriOwnedTunnel
Stop-NoriBundledOrphans
Stop-NoriBrowserAlias
Stop-NoriLocalPythonAlias
Clear-NoriStaleRuntimeMarkers -Record $status.record
Write-Host "[Nori] STOPPED successfully. Verified shutdown of $stoppedCount Nori process(es) plus this installation's Tunnel ($shutdownMode). External Ollama and unrelated applications were not stopped."