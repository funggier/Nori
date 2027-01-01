# Isolated Windows acceptance for the real Start/Status/Stop scripts.
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$root=Join-Path $repo ('dist\TLS-Lifecycle-'+[guid]::NewGuid().ToString('N'))
$node=(Get-Command node.exe -ErrorAction Stop).Source
$names=@('NORI_HOST','NORI_PORT','NORI_DATA_DIR','NORI_HTTPS_ENABLED','NORI_HTTPS_CERT_FILE','NORI_HTTPS_KEY_FILE','NORI_HTTPS_CA_FILE','NORI_LAN_PASSWORD')
$old=@{};foreach($name in $names){$old[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
try{
 New-Item -ItemType Directory -Path "$root\src\core","$root\scripts","$root\UtilityScripts"|Out-Null
 Copy-Item (Join-Path $repo 'package.json') $root
 Copy-Item (Join-Path $repo 'src\core\lan-https.js') "$root\src\core"
 Copy-Item (Join-Path $repo 'src\core\instance-lock.js') "$root\src\core"
 Copy-Item (Join-Path $repo 'scripts\*.ps1') "$root\scripts"
 Copy-Item (Join-Path $repo 'scripts\*.psm1') "$root\scripts"
 Copy-Item (Join-Path $repo 'scripts\Launch-Nori-Detached.cmd') "$root\scripts"
 Copy-Item (Join-Path $repo 'scripts\generate-lan-certificate.mjs') "$root\scripts"
 Copy-Item (Join-Path $repo 'scripts\nori-lifecycle-request.mjs') "$root\scripts"
 Copy-Item (Join-Path $repo 'UtilityScripts\Generate-Nori-LAN-Certificate.*') "$root\UtilityScripts"
 @'
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {primaryTlsOptions} from './core/lan-https.js';
import {acquireInstanceLock} from './core/instance-lock.js';
const root=process.cwd(),tls=primaryTlsOptions({projectDir:root});
const lock=acquireInstanceLock({root,scheme:tls.scheme,tlsCaFile:tls.scheme==='https'?path.join(root,'Data/TLS/ca.pem'):null});
process.on('exit',lock.release);
const handle=(req,res)=>{
 res.setHeader('Content-Type','application/json');
 if(req.url==='/api/health') res.end(JSON.stringify({ok:true,processId:process.pid,instanceRoot:root,version:'fixture'}));
 else if(req.url==='/api/shutdown'&&req.headers['x-nori-shutdown-token']===process.env.NORI_SHUTDOWN_TOKEN){res.end('{"ok":true,"shutdown":"accepted"}');server.close(()=>process.exit(0));}
 else {res.statusCode=403;res.end('{}');}
};
const server=tls.scheme==='https'?https.createServer(tls.options,handle):http.createServer(handle);
server.listen(+process.env.NORI_PORT,process.env.NORI_HOST);
'@ | Set-Content -LiteralPath "$root\src\server.js" -Encoding UTF8
 foreach($name in $names){Remove-Item "Env:$name" -ErrorAction SilentlyContinue}
 $env:NORI_HOST='127.0.0.1';$env:NORI_DATA_DIR=Join-Path $root 'Data'
 & "$root\UtilityScripts\Generate-Nori-LAN-Certificate.cmd" 127.0.0.1
 if($LASTEXITCODE){throw 'certificate helper failed'}
 $keyAcl=Get-Acl "$root\Data\TLS\server-key.pem"
 $rules=@($keyAcl.Access|Where-Object {$_.AccessControlType -eq 'Allow'})
 if($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne [System.Security.Principal.WindowsIdentity]::GetCurrent().Name){throw 'Unexpected private key ACL'}
 foreach($scheme in @('http','https')){
  $env:NORI_HTTPS_ENABLED=if($scheme -eq 'https'){'1'}else{'0'}
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start();$env:NORI_PORT=[string]$listener.LocalEndpoint.Port;$listener.Stop()
  $out=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$root\scripts\Start-Nori.ps1"
  if($LASTEXITCODE -or ($out -join ' ') -notmatch "STARTED"){throw "Start failed: $out"}
  $record=Get-Content "$root\Data\Runtime\nori-process.json" -Raw|ConvertFrom-Json
  if($record.url -ne ($scheme+'://127.0.0.1:'+$env:NORI_PORT)){throw 'Wrong lifecycle record scheme'}
  $out=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$root\scripts\Status-Nori.ps1"
  if($LASTEXITCODE -or ($out -join ' ') -notmatch 'API: HEALTHY'){throw "Status failed: $out"}
  if($scheme -eq 'https'){
   # Missing state recovery reads the exact URL and CA from the installation lock.
   Remove-Item "$root\Data\Runtime\nori-process.json"
   $out=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$root\scripts\Status-Nori.ps1"
   if($LASTEXITCODE -or ($out -join ' ') -notmatch 'API: HEALTHY'){throw "Recovery status failed: $out"}
  }
  $out=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$root\scripts\Stop-Nori.ps1"
  if($LASTEXITCODE -or ($out -join ' ') -notmatch 'STOPPED successfully.*\(graceful\)'){throw "Stop failed: $out"}
  Write-Output "TLS_LIFECYCLE_PASS $scheme"
 }
}finally{
 try{if(Test-Path "$root\scripts\Stop-Nori.ps1"){& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$root\scripts\Stop-Nori.ps1"|Out-Null}}catch{}
 foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$old[$name],'Process')}
 if(Test-Path $root){Remove-Item -LiteralPath $root -Recurse -Force}
}
