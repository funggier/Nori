import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'nori-read-aloud-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const deferred=()=>Promise.withResolvers();
const msg=(id,content='สวัสดีครับ. Hello world.')=>({id,role:'assistant',status:'complete',content,gid:'group',sid:'main'});
test('auto synthesizes even when no browser receives, late subscriber never receives old output',async t=>{
 const {createReadAloud}=await import('../src/core/read-aloud/index.js');const d=temp(t),gate=deferred(),started=deferred();let runs=0;
 const provider={async *synthesizeChunks({textSegments}){runs++;started.resolve(textSegments);await gate.promise;yield {sampleRate:24000,pcm:Buffer.alloc(8)};}};
 const service=createReadAloud({dataDir:d,provider});assert.equal(service.getSettings().enabled,false);assert.equal(service.enqueueAuto(msg('old')),null);
 service.updateSettings({enabled:true,autoRead:true,model:'makham@1.0.0',voice:'paradee'});const job=service.enqueueAuto(msg('new'));assert.ok(job);assert.equal(service.enqueueAuto(msg('new')),null);await started.promise;
 const received=[];service.subscribe('late',e=>received.push(e));gate.resolve();await service.whenIdle();assert.equal(runs,1);assert.deepEqual(received,[]);await service.close();
});
test('manual mode only sends chunks to requesting browser; settings durable; no replay',async t=>{
 const {createReadAloud}=await import('../src/core/read-aloud/index.js');const d=temp(t);const provider={async *synthesizeChunks({textSegments}){assert.ok(textSegments.length);yield {sampleRate:24000,pcm:Buffer.alloc(4,1)};yield {sampleRate:24000,pcm:Buffer.alloc(4,2)};}};
 let s=createReadAloud({dataDir:d,provider});s.updateSettings({enabled:true,autoRead:false,model:'makham@1.0.0',voice:'paradee'});await s.close();s=createReadAloud({dataDir:d,provider});assert.equal(s.getSettings().model,'makham@1.0.0');assert.equal(s.enqueueAuto(msg('auto')),null);
 const a=[],b=[];s.subscribe('a',e=>a.push(e));s.subscribe('b',e=>b.push(e));assert.throws(()=>s.enqueueManual(msg('bad'),'nobody'),/receiver|connected/i);
 const job=s.enqueueManual(msg('manual'),'a');await s.whenIdle();assert.deepEqual(a.map(e=>e.type),['start','chunk','chunk','end']);assert.equal(a[1].pcm.toString('hex'),'01010101');assert.equal(a[3].jobId,job);assert.deepEqual(b,[]);await s.close();
});
test('disabling cancels active TTS job and never starts queued jobs',async t=>{
 const {createReadAloud}=await import('../src/core/read-aloud/index.js');const d=temp(t),started=deferred();let runs=0,aborts=0;const provider={async *synthesizeChunks({signal}){runs++;started.resolve();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborts++;reject(signal.reason);},{once:true}));}};
 const s=createReadAloud({dataDir:d,provider});s.updateSettings({enabled:true,autoRead:true,model:'x@1.0.0',voice:'a'});s.enqueueAuto(msg('a'));s.enqueueAuto(msg('b'));await started.promise;s.updateSettings({enabled:false});await s.whenIdle();assert.equal(runs,1);assert.equal(aborts,1);await s.close();
});

test('Read Aloud Keep loaded is independent durable preference and only preloads when enabled',async t=>{const {createReadAloud}=await import('../src/core/read-aloud/index.js');const d=temp(t),calls=[];let state={state:'unloaded'};const provider={async setKeepLoaded(keep,{model,voice}={}){calls.push({keep,model,voice});state=keep?{state:'ready',model,voice,hostPid:42}:{state:'unloaded'};},async describe(){return {resident:state,keepLoaded:state.state==='ready'}},async *synthesizeChunks(){yield {sampleRate:24000,pcm:Buffer.alloc(4)};},close:async()=>{state={state:'unloaded'};}};let s=createReadAloud({dataDir:d,provider});try{s.updateSettings({enabled:true,keepLoaded:true,model:'thai@1.0.0',voice:'voice'});await s.whenResidencyReady();assert.equal((await s.residencyStatus()).state,'ready');assert.equal(calls.at(-1).keep,true);s.updateSettings({enabled:false});await s.whenResidencyReady();assert.equal((await s.residencyStatus()).state,'unloaded');assert.equal(s.getSettings().keepLoaded,true);await s.close();s=createReadAloud({dataDir:d,provider});assert.equal(s.getSettings().keepLoaded,true);assert.equal(s.getSettings().enabled,false);assert.equal((await s.residencyStatus()).state,'unloaded');}finally{await s.close();}});
