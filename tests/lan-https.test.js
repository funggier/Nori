import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import { primaryTlsOptions, requestNoriJson, matchesNoriIdentity } from '../src/core/lan-https.js';
import { generateLanCertificate } from '../scripts/generate-lan-certificate.mjs';
import { acquireInstanceLock } from '../src/core/instance-lock.js';

test('default HTTP, invalid option fail closed', () => {
 assert.deepEqual(primaryTlsOptions({env:{},projectDir:'.'}),{scheme:'http',options:null});
 assert.throws(()=>primaryTlsOptions({env:{NORI_HTTPS_ENABLED:'maybe'},projectDir:'.'}),/NORI_HTTPS_ENABLED/);
 assert.throws(()=>primaryTlsOptions({env:{NORI_HTTPS_ENABLED:'1'},projectDir:'.'}),/TLS/);
});
test('instance lock retains HTTPS scheme and configured CA for lifecycle recovery',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-tls-lock-'));
 let lock;
 try{
  lock=acquireInstanceLock({root,scheme:'https',tlsCaFile:path.join(root,'ca.pem')});
  const record=JSON.parse(fs.readFileSync(path.join(root,'Data','Runtime','nori-instance.lock'),'utf8'));
  assert.match(record.url,/^https:\/\//);
  assert.equal(record.tlsCaFile,path.join(root,'ca.pem'));
 }finally{lock?.release();fs.rmSync(root,{recursive:true,force:true});}
});
test('exact instance identity',()=>{
 assert.equal(matchesNoriIdentity({ok:true,processId:12,instanceRoot:'.'},12,'.'),true);
 assert.equal(matchesNoriIdentity({ok:true,processId:13,instanceRoot:'.'},12,'.'),false);
 assert.equal(matchesNoriIdentity({ok:true,processId:12,instanceRoot:'./different'},12,'.'),false);
});
test('TLS trusted generated fixture, wrong host, wrong CA, HTTP still works', async () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-tls-'));
 let server, classic;
 try {
  const good=path.join(root,'good'), bad=path.join(root,'bad');
  await generateLanCertificate({outputDir:good,host:'127.0.0.1'});
  await generateLanCertificate({outputDir:bad,host:'localhost'});
  await assert.rejects(generateLanCertificate({outputDir:good,host:'127.0.0.1'}),/exist/);
  await assert.rejects(generateLanCertificate({outputDir:path.join(root,'public'),host:'8.8.8.8'}),/private/);
  await assert.rejects(generateLanCertificate({outputDir:path.join(root,'public-name'),host:'192.168.1.2',hostname:'example.com'}),/local DNS/);
  const env={NORI_HTTPS_ENABLED:'1',NORI_HOST:'127.0.0.1',NORI_HTTPS_CERT_FILE:'good/server.pem',NORI_HTTPS_KEY_FILE:'good/server-key.pem',NORI_HTTPS_CA_FILE:'good/ca.pem'};
  const tls=primaryTlsOptions({env,projectDir:root});
  assert.equal(tls.scheme,'https');
  assert.throws(()=>primaryTlsOptions({env:{...env,NORI_HOST:'127.0.0.2'},projectDir:root}),/host/);
  assert.throws(()=>primaryTlsOptions({env:{...env,NORI_HTTPS_KEY_FILE:'bad/server-key.pem'},projectDir:root}),/TLS/);
  const handler=(req,res)=>res.end(JSON.stringify({ok:true}));
  server=https.createServer(tls.options,handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='https://127.0.0.1:'+server.address().port;
  assert.deepEqual(await requestNoriJson({url,caFile:path.join(good,'ca.pem')}),{ok:true});
  await assert.rejects(requestNoriJson({url,caFile:path.join(bad,'ca.pem')}));
  await assert.rejects(requestNoriJson({url:url.replace('127.0.0.1','localhost'),caFile:path.join(good,'ca.pem')}));
  classic=http.createServer(handler);await new Promise(r=>classic.listen(0,'127.0.0.1',r));
  assert.deepEqual(await requestNoriJson({url:'http://127.0.0.1:'+classic.address().port}),{ok:true});
 }finally{
  if(server) await new Promise(r=>server.close(r));
  if(classic) await new Promise(r=>classic.close(r));
  fs.rmSync(root,{recursive:true,force:true});
 }
});
