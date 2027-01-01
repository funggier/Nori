import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createReadAloud} from '../src/core/read-aloud/index.js';
const msg=id=>({id,role:'assistant',status:'complete',content:'Live voice answer',gid:'g',sid:'s'});
test('Live Voice has independent TTS settings with exact receiver, message dedup and no normal setting change',async t=>{
 const d=await fs.mkdtemp(path.join(os.tmpdir(),'nori-live-tts-'));t.after(()=>fs.rm(d,{recursive:true,force:true}));
 const calls=[];const events=[],normal=[];
 const service=createReadAloud({dataDir:d,provider:{async *synthesizeChunks(options){calls.push(options);yield {sampleRate:24000,pcm:Buffer.alloc(8)};}}});t.after(()=>service.close());
 service.subscribe('live',e=>events.push(e));service.subscribe('normal',e=>normal.push(e));
 const opts={ttsProvider:'localpython',ttsModel:'different@1.0.0',ttsVoice:'voice',speed:.8,ttsKeepLoaded:false};
 const id=service.enqueueLive(msg('1'),'live',opts);assert.ok(id);assert.equal(service.enqueueLive(msg('1'),'live',opts),null);
 await service.whenIdle();assert.equal(calls[0].speed,.8);assert.equal(calls[0].model,opts.ttsModel);assert.equal(service.getSettings().enabled,false);assert.deepEqual(events.map(x=>x.type),['start','chunk','end']);assert.deepEqual(normal,[]);
});
test('barge-in cancels only Live Voice jobs for the exact session and drops queued audio',async t=>{
 const d=await fs.mkdtemp(path.join(os.tmpdir(),'nori-live-tts-'));t.after(()=>fs.rm(d,{recursive:true,force:true}));
 const started=Promise.withResolvers();let n=0;const service=createReadAloud({dataDir:d,provider:{async *synthesizeChunks({signal}){n++;started.resolve();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}}});t.after(()=>service.close());
 service.subscribe('live',()=>true);const opts={ttsProvider:'localpython',ttsModel:'model@1.0.0',ttsVoice:'voice'};
 service.enqueueLive(msg('1'),'live',opts);service.enqueueLive(msg('2'),'live',opts);await started.promise;
 assert.equal(service.cancelLive('other'),0);assert.equal(service.cancelLive('live'),2);await service.whenIdle();assert.equal(n,1);
});
