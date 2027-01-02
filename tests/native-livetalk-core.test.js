import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createLiveVoice} from '../src/core/live-voice/index.js';
const pcm=(active=true)=>{const b=Buffer.alloc(3200);if(active)for(let i=0;i<b.length;i+=2)b.writeInt16LE(4000,i);return b;};
const waitFor=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}throw Error('Timed out');};
test('native LiveTalk mode has separate settings and completes user+assistant transcript once without cascade STT/TTS',async()=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-native-livetalk-')),turns=[],events=[];let cascade=0,opens=0,finals=0;
 const svc=createLiveVoice({dataDir,validateScope:()=>{},resolveAdapter:async()=>{cascade++;throw Error('unexpected cascade')},
  resolveNativeAdapter:async()=>({open:async({onAudio})=>{opens++;return {push:async()=>({}),finalize:async()=>{finals++;onAudio(Buffer.from([1,0,2,0]),24000);return {userText:'What is 2 plus 3?',assistantText:'Five.',transcriptSource:'same-model-asr',nativeResponseCount:1,audioBytes:4,sampleRate:24000};},cancel:async()=>{}}},close:async()=>{}}),
  onNativeAudio:(e)=>events.push(e),onNativeTurn:async e=>turns.push(e)});
 try{
  assert.equal(svc.getSettings().mode,'cascade');svc.updateSettings({mode:'sts',enabled:true,stsProvider:'llamacpp',stsEndpoint:'http://127.0.0.1:19847',stsModel:'lfm',silenceSeconds:.5});
  const lease=await svc.start({gid:'root',sid:'main'});assert.equal(lease.mode,'sts');
  await svc.frame(lease.id,0,pcm());let a;for(let i=1;i<=5;i++)a=await svc.frame(lease.id,i,pcm(false));assert.equal(a.final,undefined,'native response must not send cascade user final');
  await waitFor(()=>turns.length===1);assert.equal(opens,1);assert.equal(finals,1);assert.equal(cascade,0);assert.equal(turns[0].userText,'What is 2 plus 3?');assert.equal(turns[0].assistantText,'Five.');assert.equal(turns[0].gid,'root');assert.equal(events.filter(e=>e.type==='chunk').length,1);
  const duplicate=await svc.frame(lease.id,5,pcm(false));assert.deepEqual(duplicate,a);assert.equal(turns.length,1);await svc.stop(lease.id);
  const stored=JSON.parse(fs.readFileSync(path.join(dataDir,'Global','live-voice.json'),'utf8'));assert.equal(stored.mode,'sts');assert.equal(stored.sttModel,'');
 }finally{await svc.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});
test('native mode is unavailable without actual native model and does not fall back to cascade',async()=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-native-gate-'));let cascade=0;const svc=createLiveVoice({dataDir,validateScope:()=>{},resolveAdapter:async()=>{cascade++;}});
 try{svc.updateSettings({mode:'sts',enabled:true,stsModel:'lfm'});await assert.rejects(svc.start({gid:'g',sid:'s'}),/native STS|native LiveTalk/i);assert.equal(cascade,0);}finally{await svc.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});
