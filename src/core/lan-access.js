import crypto from 'node:crypto';
import net from 'node:net';

// Private IPv4 only: do not accidentally publish an agent with OS-level tools
// on 0.0.0.0, a public IPv4 interface, or the entire IPv6 stack.
export function isLoopbackHost(host) {
  return ['localhost','127.0.0.1','::1'].includes(host);
}
export function isPrivateLanHost(host) {
  if (net.isIP(host)!==4) return false;
  const a=host.split('.').map(Number);
  return a[0]===10 || (a[0]===172&&a[1]>=16&&a[1]<=31) ||
    (a[0]===192&&a[1]===168);
}
export function validateBindHost(host,lanPassword) {
  if(isLoopbackHost(host))return;
  if(!isPrivateLanHost(host))throw new Error('NORI_HOST must be localhost or a specific private LAN IPv4 address (10.x, 172.16-31.x, 192.168.x). Do not use 0.0.0.0 or a public IP.');
  if(typeof lanPassword!=='string'||Buffer.byteLength(lanPassword,'utf8')<16)
    throw new Error('Private LAN binding requires NORI_LAN_PASSWORD (at least 16 bytes). Start-Nori.cmd can create one automatically under Data/Runtime.');
}
function failure(message,status){
  return Object.assign(new Error(message),{status});
}
function secureMatch(a,b){
  const left=crypto.createHash('sha256').update(a).digest();
  const right=crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(left,right);
}
// HTTP Basic is supported by the browser's built-in login prompt, including
// its same-origin fetches and streaming POST calls. LAN HTTP is not encrypted:
// use only on a trusted private network; prefer a TLS-terminating proxy when
// credentials might cross untrusted links.
export function checkServerAccess(req,res,bindHost,lanPassword){
  const host=String(req.headers.host||'').replace(/:\d+$/,'').toLowerCase();
  if(isLoopbackHost(bindHost)){
    if(!['localhost','127.0.0.1','[::1]'].includes(host))
      throw failure('Localhost-only Host required',403);
    return;
  }
  if(!isPrivateLanHost(bindHost))throw failure('Unsupported network binding',403);
  if(host!==bindHost.toLowerCase())throw failure('Host does not match configured private LAN address',403);
  if(typeof lanPassword!=='string'||Buffer.byteLength(lanPassword,'utf8')<16)
    throw failure('LAN authentication is not configured',403);
  const authorization=String(req.headers.authorization||'');
  const encoded=/^Basic ([A-Za-z0-9+/]+={0,2})$/.exec(authorization)?.[1];
  let username='',password='';
  if(encoded&&encoded.length<=1024){
    const decoded=Buffer.from(encoded,'base64').toString('utf8');
    const split=decoded.indexOf(':');
    if(split>=0){username=decoded.slice(0,split);password=decoded.slice(split+1);}
  }
  if(username!=='nori'||!secureMatch(password,lanPassword)){
    res.setHeader('WWW-Authenticate','Basic realm="Nori LAN", charset="UTF-8"');
    throw failure('Nori LAN login required',401);
  }
}
