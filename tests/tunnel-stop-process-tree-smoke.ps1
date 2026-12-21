$ErrorActionPreference='Stop'
$fixture=Join-Path $env:TEMP ('nori-tunnel-stop-'+[guid]::NewGuid().ToString('N'))
$created=@()
$unrelated=$null
try{
  $scripts=Join-Path $fixture 'scripts'
  $runtime=Join-Path $fixture 'Runtime\Tunnel'
  $data=Join-Path $fixture 'Data\Runtime\ChatGPT-MCP-Tunnel'
  New-Item -ItemType Directory -Force -Path $scripts,$runtime,$data|Out-Null
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\scripts\ChatGPT-MCP-Tunnel.psm1') -Destination (Join-Path $scripts 'ChatGPT-MCP-Tunnel.psm1')
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\scripts\Stop-Nori-ChatGPT-MCP-Tunnel.ps1') -Destination (Join-Path $scripts 'Stop-Nori-ChatGPT-MCP-Tunnel.ps1')
  $startScript=Join-Path $scripts 'Start-Nori-ChatGPT-MCP-Tunnel.ps1'
  Set-Content -LiteralPath $startScript -Value 'Start-Sleep -Seconds 120' -Encoding UTF8
  $profile=Join-Path $data 'mcp-conf.yaml'
  Set-Content -LiteralPath $profile -Value 'tunnel_id: "fixture-only"' -Encoding UTF8
  $client=Join-Path $runtime 'tunnel-client.exe'
  $source=@'
using System.Threading;
public static class FakeTunnelClient {
    public static void Main(string[] args) { Thread.Sleep(120000); }
}
'@
  Add-Type -TypeDefinition $source -Language CSharp -OutputAssembly $client -OutputType ConsoleApplication
  $quotedProfile='"'+$profile+'"'
  for($i=0;$i -lt 2;$i++){
    $p=Start-Process -FilePath $client -ArgumentList @('run','--profile-file',$quotedProfile) -PassThru -WindowStyle Hidden
    $created+= $p
  }
  $powershell=Join-Path $PSHOME 'powershell.exe'
  $unrelatedScript=Join-Path $fixture 'unrelated.ps1'
  Set-Content -LiteralPath $unrelatedScript -Value 'Start-Sleep -Seconds 120' -Encoding UTF8
  $unrelated=Start-Process -FilePath $powershell -ArgumentList @('-NoProfile','-NonInteractive','-File',('"'+$unrelatedScript+'"')) -PassThru -WindowStyle Hidden
  $launcher=Start-Process -FilePath $powershell -ArgumentList @('-NoProfile','-NonInteractive','-File',('"'+$startScript+'"')) -PassThru -WindowStyle Hidden
  Start-Sleep -Milliseconds 500

  $processes=@(Get-CimInstance Win32_Process -Filter "Name='tunnel-client.exe'" -ErrorAction SilentlyContinue)
  if(@($processes|Where-Object{[IO.Path]::GetFullPath([string]$_.ExecutablePath) -eq [IO.Path]::GetFullPath($client)}).Count -ne 2){
    throw 'Fixture did not create two exact-installation tunnel processes.'
  }
  $launcherInfo=Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue
  if(-not $launcherInfo -or -not ([string]$launcherInfo.CommandLine).Contains($startScript)){
    throw 'Fixture startup launcher command line does not identify the exact Start script.'
  }

  $stop=Start-Process -FilePath $powershell -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $scripts 'Stop-Nori-ChatGPT-MCP-Tunnel.ps1')+'"')) -PassThru -Wait -WindowStyle Hidden
  if($stop.ExitCode -ne 0){throw "Tunnel stop fixture failed with exit code $($stop.ExitCode)."}
  Start-Sleep -Milliseconds 300
  foreach($p in $created){
    if(Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)" -ErrorAction SilentlyContinue){throw "Tunnel PID $($p.Id) remained after Stop."}
  }
  if(Get-CimInstance Win32_Process -Filter "ProcessId=$($launcher.Id)" -ErrorAction SilentlyContinue){throw 'Tunnel startup launcher remained after Stop.'}
  if(-not (Get-CimInstance Win32_Process -Filter "ProcessId=$($unrelated.Id)" -ErrorAction SilentlyContinue)){throw 'Stop terminated an unrelated PowerShell process.'}
  $markers=@('tunnel-process.json','tunnel-client.pid','health-url.txt')|Where-Object{Test-Path (Join-Path $data $_)}
  if($markers.Count){throw "Tunnel runtime markers remained: $($markers -join ', ')"}
  Write-Output 'TUNNEL_STOP_PROCESS_TREE_OK duplicate-roots=2 startup-launcher=stopped unrelated-process=preserved'
}
finally{
  foreach($p in $created){try{Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue}catch{}}
  if($launcher){try{Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue}catch{}}
  if($unrelated){try{Stop-Process -Id $unrelated.Id -Force -ErrorAction SilentlyContinue}catch{}}
  Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
}
