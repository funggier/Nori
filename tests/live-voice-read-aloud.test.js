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

test('Read Aloud and LiveTalk keep independent voices and rates on one resident model worker',async t=>{
 const {attachLocalPythonResident}=await import('../src/core/voice-input/resident-provider.js');
 const d=await fs.mkdtemp(path.join(os.tmpdir(),'nori-live-shared-'));t.after(()=>fs.rm(d,{recursive:true,force:true}));
 const calls=[],launches=[],stops=[];
 const base={async describe(){return {runtimeReady:true,models:['shared@1.0.0','other@1.0.0'].map(id=>({id,available:true,trusted:true,voices:[{id:'a'},{id:'b'}]}))};},async close(){}};
 const provider=attachLocalPythonResident(base,{dataDir:d,kind:'tts',spawnSession(_root,_kind,selected){
  const id=launches.length+1;launches.push({id,model:selected.model,voice:selected.voice});return {selected,ready:true,async initialize(){},async stop(){this.ready=false;stops.push(id);},status(){return {state:this.ready?'ready':'unloaded',workerPid:id,model:selected.model,voice:selected.voice};},async request(payload){calls.push({id,...payload});return {sampleRate:24000,pcm:Buffer.alloc(8).toString('base64')};}};
 }});
 const service=createReadAloud({dataDir:d,provider});t.after(()=>service.close());
 service.subscribe('live',()=>true);service.subscribe('normal',()=>true);
 service.updateSettings({enabled:true,keepLoaded:true,model:'shared@1.0.0',voice:'a',speed:.8});
 await service.whenResidencyReady();const pid=(await service.residencyStatus()).workerPid;assert.ok(pid);
 const opts={enabled:true,ttsProvider:'localpython',ttsModel:'shared@1.0.0',ttsVoice:'b',ttsKeepLoaded:true,speed:1.4};
 service.configureLive(opts);await service.whenResidencyReady();
 service.enqueueLive(msg('live'),'live',opts);await service.whenIdle();await service.whenResidencyReady();
 service.enqueueManual(msg('normal'),'normal');await service.whenIdle();await service.whenResidencyReady();
 assert.equal(launches.length,1);assert.deepEqual(stops,[]);assert.deepEqual(calls.map(({id,voice,speed})=>({id,voice,speed})),[{id:pid,voice:'b',speed:1.4},{id:pid,voice:'a',speed:.8}]);
 assert.equal(service.getSettings().voice,'a');assert.equal(service.getSettings().speed,.8);
 await assert.rejects(provider.setKeepLoaded(true,{model:'shared@1.0.0',voice:'not-installed'}),/voice is unavailable/);
 assert.equal((await service.residencyStatus()).workerPid,pid);
 // Either independent keep-loaded preference is sufficient for reuse.
 service.updateSettings({keepLoaded:false});await service.whenResidencyReady();
 service.enqueueManual(msg('normal1b'),'normal');await service.whenIdle();await service.whenResidencyReady();
 assert.equal(calls.at(-1).id,pid);assert.equal(calls.at(-1).voice,'a');assert.equal(launches.length,1);
 service.updateSettings({keepLoaded:true});await service.whenResidencyReady();
 service.configureLive({...opts,ttsKeepLoaded:false});await service.whenResidencyReady();
 service.enqueueLive(msg('live1b'),'live',{...opts,ttsKeepLoaded:false});await service.whenIdle();await service.whenResidencyReady();
 assert.equal(calls.at(-1).id,pid);assert.equal(calls.at(-1).voice,'b');assert.equal(launches.length,1);
 // A different LiveTalk model owns its existing resident preference; normal
 // speaking with the other model must restore that preference afterwards.
 service.configureLive({...opts,ttsModel:'other@1.0.0'});await service.whenResidencyReady();
 service.enqueueManual(msg('normal2'),'normal');await service.whenIdle();await service.whenResidencyReady();
 assert.equal((await service.residencyStatus()).model,'other@1.0.0');
 service.configureLive(null);await service.whenResidencyReady();
 assert.equal((await service.residencyStatus()).model,'shared@1.0.0');
 assert.equal(service.getSettings().keepLoaded,true);
});
