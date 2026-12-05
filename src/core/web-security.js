import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

const failure=(message,status=400)=>Object.assign(new Error(message),{status});
const MAX_REDIRECTS=4;
const MAX_HTML_BYTES=2_500_000;
const MAX_FILE_BYTES=20_000_000;

function parseIPv4(value){
  if(!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value))return null;
  const octets=value.split('.').map(Number);
  return octets.every(x=>x>=0&&x<=255)?octets:null;
}
function globalIPv4(address){
  const b=parseIPv4(address);
  if(!b)return false;
  const [a,c,d]=b;
  if(a===0||a===10||a===127||a>=224||a===169&&c===254)return false;
  if(a===172&&c>=16&&c<=31||a===192&&c===168)return false;
  if(a===100&&c>=64&&c<=127)return false;
  if(a===198&&(c===18||c===19))return false;
  // IETF protocol-assignment range: fail closed on the entire /24.
  if(a===192&&c===0&&d===0)return false;
  if(a===192&&c===0&&d===2||a===198&&c===51&&d===100||a===203&&c===0&&d===113)return false;
  if(a===192&&c===88&&d===99)return false;
  return true;
}
export function isPublicIPAddress(input){
  let address=String(input).toLowerCase();
  if(address.includes('%'))return false;
  if(net.isIP(address)===4)return globalIPv4(address);
  if(net.isIP(address)!==6)return false;
  try{address=new URL('http://['+address+']/').hostname.slice(1,-1)}
  catch{return false}
  if(address.startsWith('::ffff:')){
    const mapped=address.slice(7);
    if(net.isIP(mapped)===4)return globalIPv4(mapped);
    // RFC 4291 IPv4-mapped hex notation, e.g. ::ffff:7f00:1.
    const h=mapped.split(':');
    if(h.length===2&&h.every(x=>/^[a-f0-9]{1,4}$/.test(x))){
      const first=parseInt(h[0],16),second=parseInt(h[1],16);
      return globalIPv4([first>>8,first&255,second>>8,second&255].join('.'));
    }
    return false;
  }
  // IPv6 global unicast is 2000::/3. Reject ULA, link-local, multicast,
  // loopback, documentation 2001:db8::/32, and embedded special ranges.
  if(!/^[23][0-9a-f]{0,3}:/.test(address))return false;
  if(/^2001:db8:/i.test(address))return false;
  // Reject transition/benchmark/documentation ranges that can tunnel
  // or encode nonpublic addresses even when they resemble global IPv6.
  if(/^2002:/i.test(address)||/^2001:(?::|0:|2:|1[0-9a-f]:|2[0-9a-f]:)/i.test(address))return false;
  if(/^3ffe:/i.test(address))return false;
  return true;
}
const suspiciousHost=(host)=>{
  host=host.replace(/\.$/,'');
  return host==='localhost'||host.endsWith('.localhost')||
  host.endsWith('.local')||host.endsWith('.internal')||host.endsWith('.home.arpa')||
  host.endsWith('.test')||host.endsWith('.invalid')||host.endsWith('.onion');
};
export function parsePublicURL(value,{allowLocalOrigin=null}={}){
  let u;
  try{u=new URL(value)}catch{throw failure('Invalid URL',400)}
  if(!['http:','https:'].includes(u.protocol))throw failure('Only HTTP(S) public URLs are allowed',400);
  if(u.username||u.password)throw failure('Credential-bearing URLs are blocked',403);
  if(!u.hostname||suspiciousHost(u.hostname.toLowerCase()))throw failure('Local/private hostnames are blocked',403);
  if(u.hash)u.hash='';
  const configuredLoopback=u.origin===allowLocalOrigin&&['127.0.0.1','[::1]'].includes(u.hostname);
  if(!configuredLoopback&&u.port&&!['80','443','8080','8443'].includes(u.port))throw failure('This URL port is not allowed',403);
  if(u.hostname.length>253||u.href.length>4096)throw failure('URL too long',400);
  return u;
}
export async function safeResolve(u,{resolver=dns.lookup,allowLoopbackTest=false}={}){
  const hostname=u.hostname.replace(/^\[|\]$/g,'');
  if(net.isIP(hostname)){
    if(!isPublicIPAddress(hostname)&&!(allowLoopbackTest&&['127.0.0.1','::1'].includes(hostname)))
      throw failure('Private/local IP address is blocked',403);
    return [{address:hostname,family:net.isIP(hostname)}];
  }
  let results;
  try{results=await resolver(hostname,{all:true,verbatim:true})}
  catch(e){throw failure('DNS lookup failed for '+hostname+': '+e.message,502)}
  if(!Array.isArray(results)||!results.length)throw failure('No DNS addresses returned',502);
  for(const item of results){
    if(!isPublicIPAddress(item.address))throw failure('DNS resolved to a private, local or reserved IP address',403);
  }
  return results;
}
const cleanHeaders=({accept,extraHeaders={}})=>({
  'user-agent':'Nori-WebAccess/0.1 (+local user-requested research)',
  'accept':accept||'text/html,application/xhtml+xml,text/plain,application/json;q=0.8,*/*;q=0.4',
  'accept-encoding':'identity',
  ...extraHeaders
});
function oneRequest(u,addresses,{signal,timeoutMs=16000,maxBytes=MAX_HTML_BYTES,accept,extraHeaders={},method='GET'}={}){
  const transport=u.protocol==='https:'?https:http;
  return new Promise((resolve,reject)=>{
    let finished=false,received=0;
    const headers=cleanHeaders({accept,extraHeaders});
    const req=transport.request(u,{
      method,headers,agent:false,timeout:timeoutMs,
      lookup:(_hostname,options,callback)=>{
        // Node 24+ can use lookup({all:true}) for Happy Eyeballs.
        // Return only the IPs that passed DNS safety checks, without a new DNS query.
        if(options?.all)callback(null,addresses.map(a=>({address:a.address,family:a.family})));
        else{const chosen=addresses[0];callback(null,chosen.address,chosen.family);}
      }
    },res=>{
      const pieces=[];
      const status=res.statusCode||0;
      res.on('data',chunk=>{
        received+=chunk.length;
        if(received>maxBytes){req.destroy(failure('Response exceeds maximum size',413));return}
        pieces.push(chunk);
      });
      res.on('end',()=>{
        if(finished)return;finished=true;
        resolve({status,headers:res.headers,body:Buffer.concat(pieces)});
      });
      res.on('error',e=>{if(!finished){finished=true;reject(e)}});
    });
    req.on('timeout',()=>req.destroy(failure('Request timed out',504)));
    req.on('error',e=>{if(!finished){finished=true;reject(e)}});
    const abort=()=>req.destroy(failure('Request cancelled',499));
    if(signal?.aborted)abort();
    else signal?.addEventListener('abort',abort,{once:true});
    req.once('close',()=>signal?.removeEventListener('abort',abort));
    req.end();
  });
}
export async function safeHttpGet(address,{
  signal, resolver, requestImpl=oneRequest,
  maxBytes=MAX_HTML_BYTES,timeoutMs=16000,accept,extraHeaders={},
  allowLocalOrigin=null
}={}){
  let current=parsePublicURL(address,{allowLocalOrigin});
  const redirects=[];
  for(let index=0;index<=MAX_REDIRECTS;index++){
    // The exception exists only for an explicitly configured local search
    // provider. A redirected URL may NEVER inherit access to other local hosts.
    const allowedLocal=allowLocalOrigin&&current.origin===allowLocalOrigin;
    const addresses=await safeResolve(current,{resolver,allowLoopbackTest:!!allowedLocal});
    const response=await requestImpl(current,addresses,{
      signal,maxBytes,timeoutMs,accept,
      extraHeaders:index===0?extraHeaders:{}
    });
    if([301,302,303,307,308].includes(response.status)&&response.headers.location){
      if(index===MAX_REDIRECTS)throw failure('Too many redirects',508);
      const target=new URL(response.headers.location,current);
      // Each redirect is independently parsed and resolved through guarded DNS.
      current=parsePublicURL(target.href,{allowLocalOrigin});
      redirects.push(current.href);
      continue;
    }
    if(response.status<200||response.status>=300)throw failure('Remote website returned HTTP '+response.status,502);
    const type=String(response.headers['content-type']||'application/octet-stream').toLowerCase();
    return{url:current.href,status:response.status,headers:response.headers,
      contentType:type,body:response.body,redirects};
  }
  throw failure('Redirect loop detected',508);
}
export function assertReadableContent(type){
  if(!/^(text\/(html|plain|markdown)|application\/(xhtml\+xml|json|ld\+json))(;|$)/i.test(type))
    throw failure('Web Reader supports HTML/text/JSON only; this is '+type,415);
}
export function responseText(buffer,contentType){
  const encoding=/charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType)?.[1]||'utf-8';
  try{return new TextDecoder(encoding,{fatal:false}).decode(buffer)}
  catch{return new TextDecoder('utf-8').decode(buffer)}
}
export const LIMITS={maxHTMLBytes:MAX_HTML_BYTES,maxFileBytes:MAX_FILE_BYTES};
