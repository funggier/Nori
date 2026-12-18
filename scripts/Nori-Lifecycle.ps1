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
function Get-NoriProcessTree([int]$RootProcessId) {
  $all=@(Get-CimInstance Win32_Process -ErrorAction Stop)
  $root=$all | Where-Object { [int]$_.ProcessId -eq $RootProcessId } | Select-Object -First 1
  if(!$root){return @()}
  $result=New-Object System.Collections.Generic.List[object]
  $frontier=New-Object System.Collections.Generic.List[object]
  $seen=New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$seen.Add([int]$root.ProcessId)
  $frontier.Add([pscustomobject]@{process=$root;depth=0})
  $result.Add([pscustomobject]@{process=$root;depth=0})
  while($frontier.Count -gt 0){
    $next=New-Object System.Collections.Generic.List[object]
    foreach($item in $frontier){
      foreach($child in @($all | Where-Object {
        [int]$_.ParentProcessId -eq [int]$item.process.ProcessId -and
        $_.CreationDate.ToUniversalTime().Ticks -ge $item.process.CreationDate.ToUniversalTime().Ticks
      })){
        $childId=[int]$child.ProcessId
        if($seen.Add($childId)){
          $entry=[pscustomobject]@{process=$child;depth=([int]$item.depth+1)}
          $result.Add($entry)
          $next.Add($entry)
        }
      }
    }
    $frontier=$next
  }
  return @($result.ToArray())
}
function Test-NoriSameProcessInstance([object]$entry) {
  if(!$entry -or !$entry.process){return $false}
  $candidatePid=[int]$entry.process.ProcessId
  $live=Get-CimInstance Win32_Process -Filter "ProcessId=$candidatePid" -ErrorAction SilentlyContinue
  if(!$live){return $false}
  return ($live.CreationDate.ToUniversalTime().Ticks -eq $entry.process.CreationDate.ToUniversalTime().Ticks)
}
function Stop-NoriProcessTree([object]$RootProcess) {
  if(!$RootProcess -or !($RootProcess.ProcessId -as [int])){throw 'A verified Nori root process is required.'}
  $rootPid=[int]$RootProcess.ProcessId
  $tracked=@{}
  $initial=@(Get-NoriProcessTree $rootPid)
  if(!$initial.Count -or [int]$initial[0].process.ProcessId -ne $rootPid){throw 'Cannot snapshot the verified Nori process tree.'}
  if($initial[0].process.CreationDate.ToUniversalTime().Ticks -ne $RootProcess.CreationDate.ToUniversalTime().Ticks){throw 'Nori root process identity changed before tree shutdown.'}
  foreach($entry in $initial){$tracked[[int]$entry.process.ProcessId]=$entry}
  # Stop descendants from the leaves upward. Keep creation-time identity for
  # every PID so a recycled PID can never cause an unrelated process to stop.
  foreach($entry in @($initial | Where-Object {$_.depth -gt 0} | Sort-Object depth -Descending)){
    if(Test-NoriSameProcessInstance $entry){
      Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
    }
  }
  # The OS tree kill is a final race-safe sweep for children created while the
  # descendants were being stopped.
  if(Test-NoriSameProcessInstance $initial[0]){
    & taskkill.exe /PID $rootPid /T /F 2>&1 | Out-Null
  }
  for($attempt=0;$attempt -lt 60;$attempt++){
    $rootLive=Get-CimInstance Win32_Process -Filter "ProcessId=$rootPid" -ErrorAction SilentlyContinue
    if($rootLive -and $rootLive.CreationDate.ToUniversalTime().Ticks -eq $RootProcess.CreationDate.ToUniversalTime().Ticks){
      foreach($entry in @(Get-NoriProcessTree $rootPid)){
        $candidatePid=[int]$entry.process.ProcessId
        if(!$tracked.ContainsKey($candidatePid)){$tracked[$candidatePid]=$entry}
      }
      foreach($entry in @($tracked.Values | Where-Object {$_.depth -gt 0} | Sort-Object depth -Descending)){
        if(Test-NoriSameProcessInstance $entry){
          Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
        }
      }
      & taskkill.exe /PID $rootPid /T /F 2>&1 | Out-Null
    } else {
      foreach($entry in @($tracked.Values | Sort-Object depth -Descending)){
        if(Test-NoriSameProcessInstance $entry){
          Stop-Process -Id ([int]$entry.process.ProcessId) -Force -ErrorAction SilentlyContinue
        }
      }
    }
    $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_})
    if(!$remaining.Count){return [pscustomobject]@{rootPid=$rootPid;stoppedProcessCount=$tracked.Count;remainingProcessIds=@()}}
    Start-Sleep -Milliseconds 100
  }
  $remaining=@($tracked.Values | Where-Object {Test-NoriSameProcessInstance $_} | ForEach-Object {[int]$_.process.ProcessId})
  throw "Nori process tree did not fully stop. Remaining owned PIDs: $($remaining -join ', ')"
}
function Write-NoriState([object]$record){
  New-Item -ItemType Directory -Path $NoriRuntime -Force | Out-Null
  $temporary=Join-Path $NoriRuntime ('nori-process-'+[guid]::NewGuid().ToString('N')+'.tmp')
  try {
    $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $temporary -Encoding UTF8
    Move-Item -LiteralPath $temporary -Destination $NoriState -Force
  } finally {if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force}}
}
