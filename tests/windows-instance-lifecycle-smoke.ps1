$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\scripts\Nori-Lifecycle.ps1')
$runtimeLock=Join-Path $NoriRoot 'Data\Runtime\nori-instance.lock'
if(Test-Path -LiteralPath $runtimeLock){throw 'Refusing lifecycle smoke: an existing installation lock is present.'}
$tempData=Join-Path $env:TEMP ('nori-instance-lifecycle-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tempData|Out-Null
$oldData=$env:NORI_DATA_DIR
$oldHost=$env:NORI_HOST
$oldPort=$env:NORI_PORT
$node=Join-Path $NoriRoot 'Runtime\node.exe'
if(-not(Test-Path -LiteralPath $node -PathType Leaf)){$node=(Get-Command node.exe -ErrorAction Stop).Source}
$fixtureProcess=$null
$otherProcess=$null
$otherRoot=Join-Path $tempData 'OtherInstall'
$otherLock=Join-Path $otherRoot 'Data\Runtime\nori-instance.lock'
$otherToken=[guid]::NewGuid().ToString('N')
$token=[guid]::NewGuid().ToString('N')
try{
  $env:NORI_DATA_DIR=$tempData
  $env:NORI_HOST='127.0.0.1'
  $env:NORI_PORT='1'
  $arguments=@('-e','setInterval(()=>{},1000)',('"'+$NoriServer+'"'))
  $fixtureProcess=Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden -PassThru
  $live=$null
  for($i=0;$i -lt 50;$i++){
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$($fixtureProcess.Id)" -ErrorAction SilentlyContinue
    if($live -and ([string]$live.CommandLine).IndexOf($NoriServer,[StringComparison]::OrdinalIgnoreCase)-ge 0){break}
    Start-Sleep -Milliseconds 100
  }
  if(!$live -or ([string]$live.CommandLine).IndexOf($NoriServer,[StringComparison]::OrdinalIgnoreCase)-lt 0){throw 'Lifecycle fixture command line did not identify the installation server entry point.'}
  $lockRecord=[pscustomobject]@{
    pid=[int]$live.ProcessId
    root=$NoriRoot
    token=$token
    createdAt=(Get-Date).ToUniversalTime().ToString('o')
    shutdownToken='smoke-test-token'
    url='http://127.0.0.1:1'
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $runtimeLock)|Out-Null
  $lockRecord|ConvertTo-Json|Set-Content -LiteralPath $runtimeLock -Encoding UTF8
  $otherServer=Join-Path $otherRoot 'src\server.js'
  New-Item -ItemType Directory -Force -Path (Split-Path $otherServer),(Split-Path $otherLock)|Out-Null
  Set-Content -LiteralPath $otherServer -Value '// independent installation fixture'
  # A genuinely independent installation has its own bundled executable.
  # Using the tested installation's node.exe would deliberately make the
  # other fixture an installation-owned process for Stop-Nori.
  $otherNode=Join-Path $otherRoot 'Runtime\node.exe'
  New-Item -ItemType Directory -Force -Path (Split-Path $otherNode)|Out-Null
  Copy-Item -LiteralPath $node -Destination $otherNode -Force
  $otherProcess=Start-Process -FilePath $otherNode -ArgumentList @('-e','setInterval(()=>{},1000)',('"'+$otherServer+'"')) -WindowStyle Hidden -PassThru
  $otherLive=$null
  for($i=0;$i -lt 50;$i++){
    $otherLive=Get-CimInstance Win32_Process -Filter "ProcessId=$($otherProcess.Id)" -ErrorAction SilentlyContinue
    if($otherLive -and ([string]$otherLive.CommandLine).IndexOf($otherServer,[StringComparison]::OrdinalIgnoreCase)-ge 0){break}
    Start-Sleep -Milliseconds 100
  }
  if(!$otherLive -or ([string]$otherLive.CommandLine).IndexOf($otherServer,[StringComparison]::OrdinalIgnoreCase)-lt 0){throw 'Independent installation fixture did not become ready.'}
  [pscustomobject]@{pid=[int]$otherLive.ProcessId;root=$otherRoot;token=$otherToken}|ConvertTo-Json|Set-Content -LiteralPath $otherLock -Encoding UTF8
  $state=Join-Path $tempData 'Runtime\nori-process.json'
  if(Test-Path $state){Remove-Item $state -Force}
  $startOutput=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $NoriRoot 'scripts\Start-Nori.ps1') 2>&1
  if($LASTEXITCODE -ne 0){throw "Start recovery failed: $($startOutput -join ' ')"}
  if(-not(Test-Path $state)){throw 'Start did not reconstruct the missing lifecycle state.'}
  $recovered=Get-Content $state -Raw|ConvertFrom-Json
  if([int]$recovered.processId -ne [int]$fixtureProcess.Id){throw 'Start recovery selected a different process identity.'}
  $matches=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'"|Where-Object{
    ([string]$_.CommandLine).IndexOf($NoriServer,[StringComparison]::OrdinalIgnoreCase)-ge 0
  })
  if($matches.Count -ne 1){throw "Expected exactly one discovered instance, found $($matches.Count)."}
  Remove-Item $state -Force
  $stopOutput=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $NoriRoot 'scripts\Stop-Nori.ps1') 2>&1
  $stopExit=$LASTEXITCODE
  Start-Sleep -Milliseconds 300
  $stillLive=Get-CimInstance Win32_Process -Filter "ProcessId=$($fixtureProcess.Id)" -ErrorAction SilentlyContinue
  $otherStillLive=Get-CimInstance Win32_Process -Filter "ProcessId=$($otherProcess.Id)" -ErrorAction SilentlyContinue
  if($stopExit -ne 0 -or $stillLive -or -not $otherStillLive -or (Test-Path $runtimeLock) -or (Test-Path $state) -or -not (Test-Path $otherLock)){
    throw "Stop regression failed (exit=$stopExit, processAlive=$([bool]$stillLive), otherInstallAlive=$([bool]$otherStillLive), lockExists=$(Test-Path $runtimeLock), otherLockExists=$(Test-Path $otherLock), stateExists=$(Test-Path $state)): $($stopOutput -join ' ')"
  }
  Write-Output "INSTANCE_LIFECYCLE_MISSING_STATE_PASS pid=$($fixtureProcess.Id) recovered=true duplicateCount=1 stopped=true lockRemoved=true otherInstallationPreserved=true"
}finally{
  if($fixtureProcess){
    $still=Get-CimInstance Win32_Process -Filter "ProcessId=$($fixtureProcess.Id)" -ErrorAction SilentlyContinue
    if($still -and [string]$still.CommandLine -and ([string]$still.CommandLine).IndexOf($NoriServer,[StringComparison]::OrdinalIgnoreCase)-ge 0){
      Stop-Process -Id $fixtureProcess.Id -Force -ErrorAction SilentlyContinue
    }
  }
  if($otherProcess){
    $still=Get-CimInstance Win32_Process -Filter "ProcessId=$($otherProcess.Id)" -ErrorAction SilentlyContinue
    if($still -and [string]$still.CommandLine -and ([string]$still.CommandLine).IndexOf((Join-Path $otherRoot 'src\server.js'),[StringComparison]::OrdinalIgnoreCase)-ge 0){
      Stop-Process -Id $otherProcess.Id -Force -ErrorAction SilentlyContinue
    }
  }
  if(Test-Path $otherLock){try{$current=Get-Content $otherLock -Raw|ConvertFrom-Json;if($current.token -eq $otherToken){Remove-Item $otherLock -Force}}catch{}}
  if(Test-Path $runtimeLock){
    try{$current=Get-Content $runtimeLock -Raw|ConvertFrom-Json;if($current.token -eq $token){Remove-Item $runtimeLock -Force}}catch{}
  }
  $env:NORI_DATA_DIR=$oldData
  $env:NORI_HOST=$oldHost
  $env:NORI_PORT=$oldPort
  Remove-Item $tempData -Recurse -Force -ErrorAction SilentlyContinue
}
