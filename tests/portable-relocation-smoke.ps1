param([string]$Archive='')
if(-not $Archive){
  $projectRoot=Split-Path -Parent $PSScriptRoot
  $version=(Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
  $Archive=Join-Path $projectRoot ('dist\Nori-v'+$version+'-Portable-Windows-x64.zip')
  if(-not(Test-Path -LiteralPath $Archive)){$Archive=Join-Path $projectRoot 'dist\Nori-Portable-Windows-x64.zip'}
}
$ErrorActionPreference='Stop'
$location=Join-Path $env:TEMP ('nori-relocation-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $location | Out-Null
$process=$null
try{
  Expand-Archive -LiteralPath $Archive -DestinationPath $location -Force
  $runtime=Get-ChildItem -LiteralPath $location -File -Filter node.exe -Recurse | Where-Object { $_.DirectoryName -match '[\\/]Runtime$' } | Select-Object -First 1
  if(-not $runtime){throw 'Portable ZIP is missing Runtime/node.exe'}
  $root=Split-Path -Parent $runtime.DirectoryName
  if(-not (Test-Path -LiteralPath (Join-Path $root 'Start-Nori.cmd'))){throw 'Start-Nori.cmd was not packaged'}
  if(Test-Path -LiteralPath (Join-Path $root 'Data\Global\memory.json')){throw 'User data leaked into Portable ZIP'}
  if(Test-Path -LiteralPath (Join-Path $root 'Config\Local.cmd')){throw 'Local credentials/config leaked into ZIP'}
  $env:NORI_PORT='0'
  $env:NORI_HOST='127.0.0.1'
  $env:NORI_DATA_DIR=$null
  $stdout=Join-Path $location 'nori-stdout.txt'
  $stderr=Join-Path $location 'nori-stderr.txt'
  $process=Start-Process -FilePath $runtime.FullName -ArgumentList @('src/server.js') -WorkingDirectory $root -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $url=''
  for($i=0;$i -lt 50;$i++){
    Start-Sleep -Milliseconds 100
    $out=if(Test-Path $stdout){Get-Content -LiteralPath $stdout -Raw}else{''}
    if($out -match 'http://127[.]0[.]0[.]1:([0-9]+)'){$url='http://127.0.0.1:'+$Matches[1];break}
    if($process.HasExited){throw ('Nori exited early: '+(Get-Content $stderr -Raw))}
  }
  if(!$url){throw 'Nori did not start at relocated path'}
  $health=Invoke-RestMethod -Uri ($url+'/api/health') -TimeoutSec 4
  if(!$health.ok){throw 'Relocated Nori health check failed'}
  $group=Invoke-RestMethod -Method Post -Uri ($url+'/api/groups') -ContentType 'application/json' -Body '{"name":"Relocation Test"}'
  if(!$group.group.id){throw 'Cannot create group in relocated folder'}
  if(!(Test-Path -LiteralPath (Join-Path $root ('Data\SessionGroups\'+$group.group.id+'\group.json')))){throw 'Data not stored under relocated Nori folder'}
  Write-Output ('PORTABLE_RELOCATION_OK root='+$root+' url='+$url)
} finally {
  if($process -and !$process.HasExited){Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue;Start-Sleep -Milliseconds 300}
  Remove-Item Env:NORI_PORT -ErrorAction SilentlyContinue
  Remove-Item Env:NORI_HOST -ErrorAction SilentlyContinue
  Remove-Item Env:NORI_DATA_DIR -ErrorAction SilentlyContinue
  if(Test-Path -LiteralPath $location){Remove-Item -LiteralPath $location -Recurse -Force -ErrorAction SilentlyContinue}
}
