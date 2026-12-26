# Window-specific regression: Stop-Nori must clean up a detached bundled
# Runtime executable even when the Core and its state are already absent.
# Only disposable installation and processes started by this test are touched.
$ErrorActionPreference='Stop'
$sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$sourceNode=Join-Path $sourceRoot 'Runtime\node.exe'
if(-not(Test-Path -LiteralPath $sourceNode -PathType Leaf)){$sourceNode=(Get-Command node.exe -ErrorAction Stop).Source}
$base=Join-Path $env:TEMP ('nori-orphan-stop-'+[guid]::NewGuid().ToString('N'))
$root=Join-Path $base 'Nori Portable Fixture'
$moved=Join-Path $base 'Nori Portable Relocated'
$oldData=$env:NORI_DATA_DIR
$oldHost=$env:NORI_HOST
$oldPort=$env:NORI_PORT
$owned=$null
$sentinel=$null
try{
  New-Item -ItemType Directory -Force -Path (Join-Path $root 'Runtime'),(Join-Path $root 'scripts'),(Join-Path $root 'src')|Out-Null
  Copy-Item -LiteralPath $sourceNode -Destination (Join-Path $root 'Runtime\node.exe')
  foreach($name in @('Nori-Lifecycle.ps1','Stop-Nori.ps1','Stop-Nori-ChatGPT-MCP-Tunnel.ps1','ChatGPT-MCP-Tunnel.psm1')){
    Copy-Item -LiteralPath (Join-Path $sourceRoot ('scripts\'+$name)) -Destination (Join-Path $root ('scripts\'+$name))
  }
  Copy-Item -LiteralPath (Join-Path $sourceRoot 'Stop-Nori.cmd') -Destination (Join-Path $root 'Stop-Nori.cmd')
  Set-Content -LiteralPath (Join-Path $root 'src\server.js') -Value '// unused fixture entry'
  $env:NORI_DATA_DIR=Join-Path $root 'Data'
  $env:NORI_HOST='127.0.0.1';$env:NORI_PORT='1'
  $owned=Start-Process -FilePath (Join-Path $root 'Runtime\node.exe') -ArgumentList '-e "setInterval(()=>{},1000)"' -WindowStyle Hidden -PassThru
  $sentinel=Start-Process -FilePath $sourceNode -ArgumentList '-e "setInterval(()=>{},1000)"' -WindowStyle Hidden -PassThru
  $observed=$null
  for($i=0;$i -lt 30;$i++){
    $observed=Get-CimInstance Win32_Process -Filter "ProcessId=$($owned.Id)" -ErrorAction SilentlyContinue
    if($observed -and [string]::Equals([string]$observed.ExecutablePath,(Join-Path $root 'Runtime\node.exe'),[StringComparison]::OrdinalIgnoreCase)){break}
    Start-Sleep -Milliseconds 100
  }
  if(!$observed -or [string]::Equals([string]$observed.ExecutablePath,(Join-Path $root 'Runtime\node.exe'),[StringComparison]::OrdinalIgnoreCase) -eq $false){throw 'Fixture orphan identity could not be verified.'}
  if(Test-Path -LiteralPath (Join-Path $root 'Data\Runtime\nori-process.json')){throw 'Fixture unexpectedly has Core state.'}
  $info=New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName=$env:ComSpec
  $info.Arguments='/d /c "'+(Join-Path $root 'Stop-Nori.cmd')+'"'
  $info.WorkingDirectory=$root
  $info.UseShellExecute=$false
  $info.CreateNoWindow=$true
  $proc=[System.Diagnostics.Process]::Start($info)
  try{if(!$proc.WaitForExit(30000)){throw 'Stop command timed out.'};$stopExit=$proc.ExitCode}finally{$proc.Dispose()}
  $owned.Refresh();$sentinel.Refresh()
  if(!$owned.HasExited){throw "ORPHAN_STILL_LIVE: Stop exited $stopExit but bundled Runtime PID $($owned.Id) survived."}
  if($stopExit -ne 0){throw "Stop returned nonzero after fixture shutdown: $stopExit"}
  if($sentinel.HasExited){throw 'Unrelated Node process terminated.'}
  Move-Item -LiteralPath $root -Destination $moved -ErrorAction Stop
  if(!(Test-Path -LiteralPath (Join-Path $moved 'Runtime\node.exe'))){throw 'Relocation proof failed.'}
  Write-Output 'ORPHANED_RUNTIME_STOP_PASS bundled runtime stopped, unrelated sentinel alive, folder relocated.'
}finally{
  foreach($proc in @($owned,$sentinel)){
    if($proc){try{$proc.Refresh();if(!$proc.HasExited){$proc.Kill();$proc.WaitForExit(5000)|Out-Null}}catch{};$proc.Dispose()}
  }
  $env:NORI_DATA_DIR=$oldData;$env:NORI_HOST=$oldHost;$env:NORI_PORT=$oldPort
  if(Test-Path -LiteralPath $base){Remove-Item -LiteralPath $base -Recurse -Force -ErrorAction SilentlyContinue}
}
