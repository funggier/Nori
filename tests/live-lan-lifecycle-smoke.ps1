param([string]$HostIP='')
# Prefer the operator's real LAN address for this acceptance. Other machines
# may use a different RFC1918 subnet; skip only when no LAN interface exists.
if(!$HostIP){
  $lanIPs=@(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.AddressState -eq 'Preferred' -and (
        $_.IPAddress -match '^10\\.' -or
        $_.IPAddress -match '^192\\.168\\.' -or
        $_.IPAddress -match '^172\\.(1[6-9]|2[0-9]|3[0-1])\\.'
      )
    } | Select-Object -ExpandProperty IPAddress)
  $HostIP=if($lanIPs -contains '192.168.1.165'){'192.168.1.165'}else{$lanIPs|Select-Object -First 1}
  if(!$HostIP){Write-Output 'LAN_LIFECYCLE_SKIPPED_NO_PRIVATE_IPV4';exit 0}
}
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$temp=Join-Path $repo ('dist\LAN Acceptance '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp -Force|Out-Null
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Parse($HostIP),0)
$listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
$old=@{}
foreach($name in @('NORI_HOST','NORI_PORT','NORI_DATA_DIR','NORI_LAN_PASSWORD')){
  $old[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
}
$env:NORI_HOST=$HostIP
$env:NORI_PORT=[string]$port
$env:NORI_DATA_DIR=Join-Path $temp 'Data'
Remove-Item Env:NORI_LAN_PASSWORD -ErrorAction SilentlyContinue
try {
  & (Join-Path $repo 'scripts\Start-Nori.ps1')
  if(-not $?) {throw 'Start-Nori did not succeed'}
  $record=Get-Content (Join-Path $temp 'Data\Runtime\nori-process.json') -Raw|ConvertFrom-Json
  if($record.url -ne ('http://'+$HostIP+':'+$port)){throw 'Incorrect LAN record URL'}
  $secretFile=Join-Path $temp 'Data\Runtime\lan-password.txt'
  if(-not(Test-Path $secretFile)){throw 'Auto-generated password file missing'}
  $secret=[IO.File]::ReadAllText($secretFile)
  if($secret.Length -lt 32){throw 'Generated password is too short'}
  $uri='http://'+$HostIP+':'+$port+'/api/health'
  try {
    $none=Invoke-WebRequest $uri -UseBasicParsing -TimeoutSec 3
    throw 'Unauthenticated LAN HTTP request was incorrectly accepted'
  }catch [System.Net.WebException]{
    if([int]$_.Exception.Response.StatusCode -ne 401){throw 'Unauthenticated request did not return 401'}
  }
  $headers=@{Authorization='Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('nori:'+$secret))}
  $check=Invoke-RestMethod $uri -UseBasicParsing -Headers $headers -TimeoutSec 3
  if(-not $check.ok -or $check.processId -ne $record.processId){throw 'Authorized LAN health failed'}
  & (Join-Path $repo 'scripts\Status-Nori.ps1')
  Write-Output ('LAN_LIFECYCLE_AUTH_PASS http://'+$HostIP+':'+$port+' PID='+$record.processId)
}finally{
  try{& (Join-Path $repo 'scripts\Stop-Nori.ps1')|Out-Host}catch{Write-Warning 'Stop test failed'}
  foreach($name in $old.Keys){
    if($null -eq $old[$name]){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
    else{[Environment]::SetEnvironmentVariable($name,$old[$name],'Process')}
  }
  # Only remove the isolated ephemeral test Data, never the installed user's Data.
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}