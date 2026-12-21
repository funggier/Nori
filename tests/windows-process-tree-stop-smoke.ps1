$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\scripts\Nori-Lifecycle.ps1')
$node=Join-Path (Split-Path $PSScriptRoot -Parent) 'Runtime\node.exe'
if(-not(Test-Path -LiteralPath $node -PathType Leaf)){$node=(Get-Command node.exe -ErrorAction Stop).Source}
$temp=Join-Path $env:TEMP ('nori-process-tree-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $temp|Out-Null
$pidFile=Join-Path $temp 'tree.json'
$fixture=Join-Path $PSScriptRoot 'fixtures\process-tree-root.mjs'
$root=$null
$sentinel=$null
try {
  $sentinel=Start-Process -FilePath $node -ArgumentList '-e "setInterval(() => {}, 1000)"' -WindowStyle Hidden -PassThru
  $arguments='"'+$fixture+'" "'+$pidFile+'"'
  $root=Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden -PassThru
  $ready=$false
  for($i=0;$i -lt 50;$i++){
    if((Test-Path -LiteralPath $pidFile) -and (Test-Path -LiteralPath ($pidFile+'.root'))){$ready=$true;break}
    Start-Sleep -Milliseconds 100
  }
  if(!$ready){throw 'Process-tree fixture did not become ready.'}
  $childInfo=Get-Content -LiteralPath $pidFile -Raw|ConvertFrom-Json
  $rootInfo=Get-Content -LiteralPath ($pidFile+'.root') -Raw|ConvertFrom-Json
  if([int]$rootInfo.root -ne $root.Id -or [int]$rootInfo.child -ne [int]$childInfo.child){throw 'Fixture PID identity mismatch.'}
  $rootCim=Get-CimInstance Win32_Process -Filter "ProcessId=$($root.Id)" -ErrorAction Stop
  $tree=@(Get-NoriProcessTree -RootProcessId $root.Id)
  $expected=@([int]$root.Id,[int]$childInfo.child,[int]$childInfo.grandchild)
  $actual=@($tree|ForEach-Object{[int]$_.process.ProcessId})
  foreach($id in $expected){if($actual -notcontains $id){throw "Process tree snapshot missed PID $id"}}
  $result=Stop-NoriProcessTree -RootProcess $rootCim
  foreach($id in $expected){
    $remaining=Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if($remaining){throw "Owned process survived tree stop: PID $id"}
  }
  if($result.stoppedProcessCount -lt 3){throw "Expected at least 3 stopped processes; got $($result.stoppedProcessCount)"}
  $sentinelLive=Get-CimInstance Win32_Process -Filter "ProcessId=$($sentinel.Id)" -ErrorAction SilentlyContinue
  if(!$sentinelLive){throw 'Stop terminated an unrelated sibling Node process.'}
  Write-Output "PROCESS_TREE_STOP_PASS root=$($root.Id) child=$($childInfo.child) grandchild=$($childInfo.grandchild) stopped=$($result.stoppedProcessCount) unrelatedNode=$($sentinel.Id):preserved"
} finally {
  if($root -and !$root.HasExited){
    try{Stop-Process -Id $root.Id -Force -ErrorAction SilentlyContinue}catch{}
  }
  if($sentinel -and !$sentinel.HasExited){
    try{Stop-Process -Id $sentinel.Id -Force -ErrorAction SilentlyContinue}catch{}
  }
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
