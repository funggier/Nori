import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
test('Voice input only transcribes binary WAV on explicit request and never creates chat messages',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-voice-http-'));let settings={enabled:false,provider:'localonnx',model:'paxa-poopeyasr-50m',autoStop:true,silenceSeconds:1.5},seen=[];
 const voiceInputService={getSettings:()=>settings,updateSettings:patch=>(settings={...settings,...patch}),catalog:async()=>({providers:[{id:'localonnx',label:'LocalONNX',models:[]}]}),transcribe:async({wav})=>{seen.push(wav);return{text:'dictated only',provider:'localonnx',model:'paxa-poopeyasr-50m'}},close:async()=>{}};
 const app=createApp({dataDir:dir,modelBackend:{base:'mock://voice',models:async()=>[]},voiceInputService,enableAutomaticMemory:false});
 try{await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const g=app.store.createGroup('Voice');
 const settingsRes=await fetch(base+'/api/voice-input/settings');assert.equal(settingsRes.status,200);assert.equal((await settingsRes.json()).settings.enabled,false);
 const settingsUpdate=await fetch(base+'/api/voice-input/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:true})});assert.equal(settingsUpdate.status,200);
 const catalog=await fetch(base+'/api/voice-input/models');assert.equal((await catalog.json()).providers[0].id,'localonnx');
 const pcm=Buffer.alloc(44);const voice=await fetch(base+'/api/voice-input/transcribe',{method:'POST',headers:{'content-type':'audio/wav'},body:pcm});assert.equal(voice.status,200);assert.equal((await voice.json()).text,'dictated only');assert.deepEqual(seen[0],pcm);assert.equal(app.store.listSessions(g.id).length,0);
 const bad=await fetch(base+'/api/voice-input/transcribe',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(bad.status,415);assert.equal(seen.length,1);
 }finally{await new Promise(done=>app.server.close(done));fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

import {primaryTlsOptions,requestNoriJson} from '../src/core/lan-https.js';
import {generateLanCertificate} from '../scripts/generate-lan-certificate.mjs';
test('real Nori primary listener serves trusted HTTPS without downgrading',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-voice-tls-'));let app;
 try{const tlsDir=path.join(dir,'Data','TLS');await generateLanCertificate({outputDir:tlsDir,host:'127.0.0.1'});const primaryTLS=primaryTlsOptions({projectDir:dir,env:{NORI_HOST:'127.0.0.1',NORI_HTTPS_ENABLED:'1'}});app=createApp({dataDir:path.join(dir,'Data'),primaryTLS,modelBackend:{base:'mock://voice',models:async()=>[]},enableAutomaticMemory:false});await listenFetchSafe(app.server);const url='https://127.0.0.1:'+app.server.address().port;const caFile=path.join(tlsDir,'ca.pem');assert.equal((await requestNoriJson({url:url+'/api/health',caFile})).ok,true);assert.equal((await requestNoriJson({url:url+'/api/voice-input/settings',caFile})).settings.enabled,false);await assert.rejects(fetch('http://127.0.0.1:'+app.server.address().port+'/api/health'));await assert.rejects(fetch(url+'/api/health'));}finally{if(app)await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});
