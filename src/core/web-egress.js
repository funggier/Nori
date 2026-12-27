import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {parsePublicURL,safeResolve,isPublicIPAddress} from './web-security.js';

const fail=(message,status=403)=>Object.assign(new Error(message),{status});
const CONNECT_PORTS=new Set([80,443,8080,8443]);
const MAX_REQUEST_BYTES=1_000_000;
const MAX_RESPONSE_BYTES=24_000_000;
const REQUEST_TIMEOUT_MS=25_000;

function allowedProxyHeaders(input){
  const result={};
  const forbidden=new Set(['connection','proxy-connection','proxy-authorization','proxy-authenticate',
    'transfer-encoding','upgrade','keep-alive','te','trailer']);
  for(const [key,value] of Object.entries(input)){
    const normalized=key.toLowerCase();
    if(forbidden.has(normalized)||value===undefined)continue;
    result[normalized]=value;
  }
  return result;
}
function rejectHttp(res,status,reason){
  if(res.headersSent){res.destroy();return}
  res.writeHead(status,{'content-type':'text/plain; charset=utf-8','connection':'close',
    'cache-control':'no-store'});
  res.end(reason);
}
function rejectTunnel(socket,status,reason){
  if(socket.destroyed)return;
  socket.end('HTTP/1.1 '+status+' '+reason+'\r\nConnection: close\r\n\r\n');
}
function connectAddress(address,port,{timeoutMs=REQUEST_TIMEOUT_MS}={}){
  return new Promise((resolve,reject)=>{
    const sock=net.connect({host:address,port,timeout:timeoutMs});
    const onError=e=>{sock.destroy();reject(e)};
    // Keep the guard from socket creation through connection handoff. A reset
    // between connect and the caller installing its pipe must not terminate Core.
    sock.on('error',onError);
    sock.once('timeout',()=>onError(fail('Connection timed out',504)));
    sock.once('connect',()=>{sock.setTimeout(timeoutMs);resolve(sock)});
  });
}
async function verifiedResolve(u,resolve){
  const addresses=await resolve(u);
  if(!Array.isArray(addresses)||!addresses.length||addresses.some(x=>
    !x||!isPublicIPAddress(x.address)||net.isIP(x.address)!==x.family))
    throw fail('DNS resolved to a nonpublic or invalid address',403);
  return addresses;
}
async function connectPublicHost(u,{resolve=safeResolve,dial=connectAddress,isCancelled=()=>false}={}){
  const addresses=await verifiedResolve(u,resolve);
  if(!addresses.length)throw fail('DNS resolution returned no public addresses',403);
  let lastError;
  for(const item of addresses){
    if(isCancelled())throw fail('Browser disconnected before upstream connection',499);
    try{return await dial(item.address,Number(u.port||443))}
    catch(e){lastError=e}
  }
  throw fail('Public connection failed: '+String(lastError?.message||'no address available'),502);
}
function parseTunnelAuthority(authority){
  if(typeof authority!=='string'||authority.length>300||
    !/^(?:\[[0-9a-f:.]+\]|[a-zA-Z0-9._-]+):\d{1,5}$/.test(authority))
    throw fail('Malformed CONNECT authority');
  const u=parsePublicURL('https://'+authority+'/');
  const port=Number(u.port||443);
  if(!CONNECT_PORTS.has(port))throw fail('CONNECT port not allowed');
  return u;
}
/**
 * Local proxy used ONLY by the WebAccess managed Playwright browser.
 * No DNS resolution occurs in Chromium for remote web destinations:
 * HTTP is forwarded with a checked, pinned DNS lookup; HTTPS CONNECT is
 * dialed directly to the checked public IP, preserving browser TLS SNI
 * and certificate validation. All requests are authenticated with an
 * ephemeral per-browser token, never exposed through the Tool API.
 *
 * This is application-layer egress enforcement, NOT an OS firewall:
 * compromised Chromium or other native/browser protocols can evade it.
 */
export async function createWebEgressProxy({resolve=safeResolve,dial=connectAddress}={}){
  const username='nori';
  const password=crypto.randomBytes(24).toString('base64url');
  const expected='Basic '+Buffer.from(username+':'+password).toString('base64');
  const valid=req=>req.headers['proxy-authorization']===expected;
  const sockets=new Set();
  const server=http.createServer((req,res)=>{
    if(!valid(req)){
      res.writeHead(407,{'Proxy-Authenticate':'Basic realm="Nori Web Access"','connection':'close'});
      res.end('Proxy authentication required');return;
    }
    let dest;
    try{
      dest=parsePublicURL(req.url);
      if(dest.protocol!=='http:')throw fail('HTTPS requests must use CONNECT');
    }catch(e){rejectHttp(res,e.status||403,'Blocked by Nori Web Access');return}
    (async()=>{
      const ips=await verifiedResolve(dest,resolve);
      const transport=dest.protocol==='https:'?https:http;
      const headers=allowedProxyHeaders(req.headers);
      headers.host=dest.host;
      const request=transport.request(dest,{method:req.method,headers,agent:false,
        timeout:REQUEST_TIMEOUT_MS,
        lookup:(hostname,options,cb)=>{
          if(options?.all)cb(null,ips.map(x=>({address:x.address,family:x.family})));
          else cb(null,ips[0].address,ips[0].family);
        }
      },remote=>{
        if(res.headersSent)return;
        res.writeHead(remote.statusCode||502,allowedProxyHeaders(remote.headers));
        let received=0;
        remote.on('data',chunk=>{
          received+=chunk.length;
          if(received>MAX_RESPONSE_BYTES){remote.destroy(fail('Browser response too large',413));res.destroy();return}
          if(!res.write(chunk))remote.pause();
        });
        res.on('drain',()=>remote.resume());
        remote.on('end',()=>res.end());
        remote.on('error',()=>res.destroy());
      });
      let sent=0;
      req.on('data',chunk=>{
        sent+=chunk.length;
        if(sent>MAX_REQUEST_BYTES){request.destroy(fail('Browser request too large',413));rejectHttp(res,413,'Request too large');return}
        if(!request.write(chunk))req.pause();
      });
      request.on('drain',()=>req.resume());
      req.on('end',()=>request.end());
      req.on('error',()=>request.destroy());
      request.on('timeout',()=>request.destroy(fail('Browser request timed out',504)));
      request.on('error',()=>rejectHttp(res,502,'Upstream request failed'));
    })().catch(()=>rejectHttp(res,403,'Blocked by Nori Web Access'));
  });
  server.on('connection',socket=>{
    sockets.add(socket);
    // CONNECT detaches the HTTP parser while DNS/dial are still asynchronous.
    // Install an error guard at acceptance, including unauthorized CONNECTs.
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>sockets.delete(socket));
    socket.setTimeout(REQUEST_TIMEOUT_MS,()=>socket.destroy());
  });
  // Fail closed on protocol upgrades rather than opening raw WebSockets.
  server.on('upgrade',(_req,socket)=>socket.destroy());
  server.on('connect',(req,client,head)=>{
    if(!valid(req)){
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Nori Web Access"\r\nConnection: close\r\n\r\n');
      return;
    }
    (async()=>{
      const u=parseTunnelAuthority(req.url);
      const remote=await connectPublicHost(u,{resolve,dial,isCancelled:()=>client.destroyed});
      if(client.destroyed){remote.destroy();return}
      remote.on('error',()=>client.destroy());
      client.on('error',()=>remote.destroy());
      remote.on('close',()=>client.destroy());
      client.on('close',()=>remote.destroy());
      remote.on('timeout',()=>{client.destroy();remote.destroy()});
      client.on('timeout',()=>{client.destroy();remote.destroy()});
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head?.length)remote.write(head);
      client.pipe(remote);
      remote.pipe(client);
    })().catch(()=>rejectTunnel(client,403,'Blocked by Nori Web Access'));
  });
  try{
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve()});
    });
  }catch(e){server.close();throw e}
  const port=server.address().port;
  return{
    server,port,username,password,
    proxyOptions:{server:'http://127.0.0.1:'+port,username,password},
    async close(){
      for(const socket of sockets)socket.destroy();
      await new Promise(resolve=>server.close(()=>resolve()));
    }
  };
}
