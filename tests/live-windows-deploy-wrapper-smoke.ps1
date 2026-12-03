# Regress Windows deployment-wrapper pipe hang with an isolated, disposable Core.
# No user Workspace/Data and no external Ollama process are modified.
$ErrorActionPreference='Stop'
$root=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$id=[guid]::NewGuid().ToString('N')
$data=Join-Path $root ('.nori-test-temp\deploy-pipe-'+$id+'\Data')
$listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
$listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
$started=$false

function Invoke-LifecycleWrapped([string]$filename) {
  $target=Join-Path $root $filename
  $command="& '" + $target.Replace("'","''") + "'; Write-Output ('WRAPPER_RETURNED code=' + " + [char]36 + "LASTEXITCODE); exit " + [char]36 + "LASTEXITCODE"
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $info=New-Object Diagnostics.ProcessStartInfo
  $info.FileName='powershell.exe'
  $info.Arguments="-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded"
  $info.WorkingDirectory=$root
  $info.CreateNoWindow=$true
  $info.UseShellExecute=$false
  $info.RedirectStandardOutput=$true
  $info.RedirectStandardError=$true
  $info.EnvironmentVariables['NORI_PORT']=[string]$port
  $info.EnvironmentVariables['NORI_HOST']='127.0.0.1'
  $info.EnvironmentVariables['NORI_DATA_DIR']=$data
  $p=New-Object Diagnostics.Process
  $p.StartInfo=$info
  try {
    if(!$p.Start()){throw "Could not launch $filename"}
    $outTask=$p.StandardOutput.ReadToEndAsync()
    $errTask=$p.StandardError.ReadToEndAsync()
    if(!$p.WaitForExit(10000)){try{$p.Kill()}catch{};throw "$filename wrapper process did not exit"}
    if(!$outTask.Wait(2200)){throw "$filename leaked its output pipe to a persistent child"}
    if(!$errTask.Wait(2200)){throw "$filename leaked its error pipe to a persistent child"}
    $stdout=$outTask.Result
    $stderr=$errTask.Result
    if($p.ExitCode -ne 0){throw "$filename failed exit=$($p.ExitCode) out=$stdout err=$stderr"}
    if($stdout -notmatch 'WRAPPER_RETURNED code=0'){throw "No wrapper completion marker for $filename"}
    return $stdout
  } finally {$p.Dispose()}
}

try {
  $startResult=Invoke-LifecycleWrapped 'Start-Nori.cmd'
  $started=$true
  if($startResult -notmatch '\[Nori\] STARTED'){throw 'First start was not reported'}
  $record=Get-Content -LiteralPath (Join-Path $data 'Runtime\nori-process.json') -Raw | ConvertFrom-Json
  $api=Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 5
  if(!$api.ok -or $api.processId -ne $record.processId -or $api.instanceRoot -ne $root){throw 'Health/owner identity mismatch'}
  $node=Get-CimInstance Win32_Process -Filter "ProcessId=$($record.processId)"
  if(!$node -or ([string]$node.CommandLine).Replace('/','\').IndexOf((Join-Path $root 'src\server.js'),[StringComparison]::OrdinalIgnoreCase) -lt 0){throw 'State does not point to this Core Node entry'}
  $outLog=Join-Path $data 'Runtime\nori.stdout.log'
  if(!(Test-Path -LiteralPath $outLog) -or (Get-Item -LiteralPath $outLog).Length -lt 15){throw 'Node stdout file logging was lost'}
  $repeated=Invoke-LifecycleWrapped 'Start-Nori.cmd'
  if($repeated -notmatch 'Already running'){throw 'Second start did not recognize existing Core'}
  $apiAgain=Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 5
  if($apiAgain.processId -ne $api.processId){throw 'Duplicate Core after repeated start'}
  $stopResult=Invoke-LifecycleWrapped 'Stop-Nori.cmd'
  if($stopResult -notmatch 'STOPPED successfully'){throw 'Stop did not report completion'}
  $started=$false
  if(Test-Path -LiteralPath (Join-Path $data 'Runtime\nori-process.json')){throw 'Stop left PID state behind'}
  $still=Get-CimInstance Win32_Process -Filter "ProcessId=$($api.processId)" -ErrorAction SilentlyContinue
  if($still){throw 'Nori server PID still running after Stop'}
  Write-Host "DEPLOY_WRAPPER_PIPE_EXIT_PASS port=$port pid=$($api.processId) start=returned logs=ok duplicate=blocked stop=returned"
} finally {
  if($started){
    # Only the isolated Data PID state is in scope; Stop-Nori verifies exact server path.
    $env:NORI_PORT=[string]$port
    $env:NORI_DATA_DIR=$data
    try {& (Join-Path $root 'Stop-Nori.cmd') | Out-Null}catch{}
  }
  if(Test-Path -LiteralPath $data){
    Remove-Item -LiteralPath (Split-Path -Parent $data) -Recurse -Force -ErrorAction SilentlyContinue
  }
}
