import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createLiveVoice, LIVE_VOICE_DEFAULTS} from '../src/core/live-voice/index.js';

const pcm=(count=3200,speech=false)=>{const b=Buffer.alloc(count*2);if(speech)for(let i=0;i<count;i++)b.writeInt16LE(i%2?4000:-4000,i*2);return b;};
async function fixture(t){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-live-'));
  let opens=0, pushes=0, finals=0, cancels=0, barge=0, allowed=true;
  const service=createLiveVoice({dataDir, validateScope:({gid,sid})=>{assert.equal(gid,'g');assert.equal(sid,'root');if(!allowed)throw Object.assign(Error('split roles required'),{status:409});},resolveAdapter:async settings=>{
    if(settings.sttModel!=='stream-model')throw Object.assign(Error('Streaming model required'),{status:409});
    return {open:async()=>{opens++;return {push:async b=>{assert.ok(Buffer.isBuffer(b));pushes++;return {text:'partial-'+pushes};},finalize:async()=>({text:'final-'+(++finals)}),cancel:async()=>{cancels++;}}}};
  },onBarge:()=>{barge++;}});
  t.after(async()=>{await service.close();await fs.rm(dataDir,{recursive:true,force:true});});
  return {service,dataDir,stats:()=>({opens,pushes,finals,cancels,barge}),disallow:()=>allowed=false};
}
test('Live Voice has independent persistent settings and refuses unavailable streaming model',async t=>{
 const {service,dataDir}=await fixture(t);
 assert.equal(service.getSettings().enabled,false);assert.equal(LIVE_VOICE_DEFAULTS.silenceSeconds,1);
 assert.throws(()=>service.updateSettings({silenceSeconds:5}),/silence/i);
 await assert.rejects(service.start({gid:'g',sid:'root'}),/disabled/i);
 service.updateSettings({enabled:true,sttModel:'whole-clip',ttsModel:'voice',ttsVoice:'th'});
 await assert.rejects(service.start({gid:'g',sid:'root'}),/Streaming model required/);
 service.updateSettings({sttModel:'stream-model',silenceSeconds:.6});
 const reopened=createLiveVoice({dataDir,validateScope(){},resolveAdapter:async()=>{throw Error('not loaded');}});
 t.after(()=>reopened.close());
 assert.equal(reopened.getSettings().sttModel,'stream-model');
 assert.equal(reopened.getSettings().silenceSeconds,.6);
});
test('ordered PCM streams actual partial before final, silence does not send, exact duplicate ACK and lease',async t=>{
 const {service,stats}=await fixture(t);
 service.updateSettings({enabled:true,sttModel:'stream-model',ttsModel:'voice',ttsVoice:'th',silenceSeconds:.6});
 const lease=await service.start({gid:'g',sid:'root'});
 await assert.rejects(service.start({gid:'g',sid:'root'}),/active/i);
 assert.equal(stats().opens,0);
 const silence=await service.frame(lease.id,0,pcm());
 assert.equal(silence.final,undefined);assert.equal(stats().opens,0);
 const f=await service.frame(lease.id,1,pcm(3200,true));assert.match(f.partial,/partial-/);assert.equal(f.final,undefined);
 const snapshot=stats();assert.deepEqual(await service.frame(lease.id,1,pcm(3200,true)),f);assert.deepEqual(stats(),snapshot);
 await assert.rejects(service.frame(lease.id,1,pcm()),/replay/i);
 await assert.rejects(service.frame(lease.id,3,pcm()),/sequence/i);
 await assert.rejects(service.frame(lease.id,2,Buffer.alloc(16002)),/frame/i);
 await service.frame(lease.id,2,pcm());await service.frame(lease.id,3,pcm());
 const end=await service.frame(lease.id,4,pcm());
 assert.equal(end.final.text,'final-1');assert.match(end.final.id,/^[a-f0-9-]{36}$/i);
 assert.deepEqual(await service.frame(lease.id,4,pcm()),end);
 assert.equal(stats().finals,1);assert.equal(stats().barge,1);
 const newTurn=await service.frame(lease.id,5,pcm(3200,true));assert.match(newTurn.partial,/partial-/);
 await service.stop(lease.id);assert.equal(stats().cancels,1);
 await assert.rejects(service.frame(lease.id,6,pcm()),/expired|not found/i);
});
test('changing role eligibility closes the lease without finalizing partial audio',async t=>{
 const {service,stats,disallow}=await fixture(t);
 service.updateSettings({enabled:true,sttModel:'stream-model',ttsModel:'voice',ttsVoice:'th'});
 const lease=await service.start({gid:'g',sid:'root'});
 await service.frame(lease.id,0,pcm(3200,true));disallow();
 await assert.rejects(service.frame(lease.id,1,pcm()),/split roles/);
 assert.equal(stats().finals,0);assert.equal(stats().cancels,1);
 await assert.rejects(service.frame(lease.id,2,pcm()),/expired|not found/i);
});

test('maximum utterance boundary never feeds more than 120 seconds to a streaming adapter',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-max-live-'));let samples=0;
 const service=createLiveVoice({dataDir:dir,validateScope(){},resolveAdapter:async()=>({open:async()=>({async push(b){samples+=b.length/2;assert.ok(samples<=120*16000);return {text:'speech'};},async finalize(){return {text:'done'};},async cancel(){}})})});
 t.after(async()=>{await service.close();await fs.rm(dir,{recursive:true,force:true});});
 service.updateSettings({enabled:true,sttModel:'stream',ttsModel:'voice',ttsVoice:'th'});
 const lease=await service.start({gid:'g',sid:'s'});let end=await service.frame(lease.id,0,pcm(1600,true));
 for(let k=1;k<=600;k++)end=await service.frame(lease.id,k,pcm(3200,true));
 assert.equal(end.final.text,'done');assert.equal(samples,120*16000);
});
