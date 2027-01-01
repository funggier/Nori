import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {X509Certificate,createPrivateKey} from 'node:crypto';

export function isPrivateTlsHost(host) {
 if (['localhost','127.0.0.1','::1'].includes(host)) return true;
 if(net.isIP(host)!==4) return false;
 const [a,b]=host.split('.').map(Number);
 return a===10 || (a===172 && b>=16 && b<=31) || (a===192 && b===168);
}
export function primaryTlsOptions({env=process.env,projectDir=process.cwd()}={}) {
 const enabled=String(env.NORI_HTTPS_ENABLED??'').trim().toLowerCase();
 if(['','0','false','off'].includes(enabled)) return {scheme:'http',options:null};
 if(!['1','true','on'].includes(enabled)) throw new Error('NORI_HTTPS_ENABLED must be 0 or 1.');
 const host=env.NORI_HOST || '127.0.0.1';
 if(!isPrivateTlsHost(host)) throw new Error('TLS host must be localhost or a specific private IPv4 address.');
 const read=(value,fallback)=>fs.readFileSync(path.resolve(projectDir,value||fallback));
 try {
  const key=read(env.NORI_HTTPS_KEY_FILE,'Data/TLS/server-key.pem');
  const cert=read(env.NORI_HTTPS_CERT_FILE,'Data/TLS/server.pem');
  const ca=read(env.NORI_HTTPS_CA_FILE,'Data/TLS/ca.pem');
  const leaf=new X509Certificate(cert);
  const authority=new X509Certificate(ca);
  if(!leaf.checkPrivateKey(createPrivateKey(key))) throw new Error('server certificate and private key do not match');
  const now=Date.now();
  for(const x of [leaf,authority]) if(now<Date.parse(x.validFrom)||now>Date.parse(x.validTo)) throw new Error('certificate is outside its validity period');
  if(!authority.ca || !leaf.verify(authority.publicKey) || !leaf.checkIssued(authority)) throw new Error('server certificate must be directly issued by the configured local CA');
  if(!(net.isIP(host)?leaf.checkIP(host):leaf.checkHost(host,{subject:'never'}))) throw new Error('server certificate SAN does not match configured host: '+host);
  const options={key,cert,minVersion:'TLSv1.2'};
  tls.createSecureContext(options); // Fail before listening, never downgrade.
  return {scheme:'https',options};
 }catch(error){throw new Error('Nori TLS configuration invalid: '+error.message,{cause:error});}
}
export function matchesNoriIdentity(value,pid,root) {
 const norm=v=>process.platform==='win32'?path.resolve(v).toLowerCase():path.resolve(v);
 return Boolean(value?.ok && Number(value.processId)===Number(pid) && typeof value.instanceRoot==='string' && norm(value.instanceRoot)===norm(root));
}
export function requestNoriJson({url,caFile,headers={},method='GET',timeoutMs=4000}) {
 return new Promise((resolve,reject)=>{
  const target=new URL(url);
  if(target.username||target.password||!['https:','http:'].includes(target.protocol)) throw new Error('Invalid Nori lifecycle URL');
  const secure=target.protocol==='https:';
  if(!isPrivateTlsHost(target.hostname.replace(/^\[|\]$/g,''))) throw new Error('Nori lifecycle must use a specific private host');
  const options={method,headers,agent:false};
  if(secure){
   if(!caFile) throw new Error('Explicit Nori lifecycle CA required');
   Object.assign(options,{ca:fs.readFileSync(caFile),rejectUnauthorized:true,minVersion:'TLSv1.2',checkServerIdentity:tls.checkServerIdentity});
  }
  const request=(secure?https:http).request(target,options,response=>{
   if(response.statusCode<200||response.statusCode>=300){response.resume();reject(new Error('Nori API HTTP '+response.statusCode));return;}
   let body='';response.setEncoding('utf8');
   response.on('data',chunk=>{body+=chunk;if(body.length>1024*1024)request.destroy(new Error('Nori API response too large'));});
   response.on('end',()=>{try{resolve(JSON.parse(body));}catch(error){reject(error);}});
   response.on('error',reject);
  });
  request.setTimeout(timeoutMs,()=>request.destroy(new Error('Nori API timed out')));
  request.on('error',reject);request.end();
 });
}
