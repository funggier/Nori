import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const wait=async fn=>{for(let i=0;i<300;i++){const r=await fn();if(r)return r;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
for(const mode of ['split_conversation','split_all'])test('Native STS '+mode+' commits exactly one utterance and voice answer directly to Supervisor',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-sts-http-'));let call=0,subs=0,cascade=0,ttsCalls=0,seen;
 const backend={base:'mock://sts',models:async()=>['talk','analyze','work'].map(id=>({id,name:id})),async chat(options){
  if(options.messages[0]?.content.includes('Nori Role Understanding')){subs++;const p=JSON.parse(options.messages[1].content);seen=p.events;return JSON.stringify({summary:'User asked arithmetic',work:[]});}
  throw Error('Unexpected ordinary Conversation generation');
 }};
 const nativeSTSRuntime={catalog:async()=>({available:true,models:[{id:'native-test',available:true}]}),open:async(settings,{onAudio})=>({push:async()=>{},finalize:async()=>{call++;onAudio(Buffer.alloc(4),24000);return {userText:'What is two plus three?',assistantText:'Five.',nativeResponseCount:1,transcriptSource:'same-model-asr'};},cancel:async()=>{}})};
 const liveVoiceRuntime={catalog:()=>[],configure:async()=>{},status:()=>({}),close:async()=>{},acquire:async()=>{cascade++;throw Error('Unexpected cascade');}};
 const readAloudProvider={describe:async()=>({models:[]}),async *synthesizeChunks(){ttsCalls++;yield {pcm:Buffer.alloc(4),sampleRate:24000};},close:async()=>{}};
 const app=createApp({dataDir:dir,enableScopedSessions:true,enableAutomaticMemory:false,modelBackend:backend,nativeSTSRuntime,liveVoiceRuntime,readAloudProvider});
 t.after(async()=>{if(app.server.listening)await new Promise(r=>app.server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port,api=(url,method='GET',body)=>fetch(base+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const {group}=await(await api('/api/groups','POST',{name:'Native dialogue'})).json(),gid=group.id,sid=group.rootSessionId;
 app.store.updateSession(gid,sid,{model:'talk'});app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode,understanding:'analyze',working:'work'}});
 const v='/api/live-voice';assert.equal((await api(v+'/settings','PUT',{mode:'sts',enabled:true,stsModel:'native-test',language:'en',silenceSeconds:.6})).status,200);
 const start=await api(v+'/start','POST',{gid,sid});assert.equal(start.status,200);const {id}=await start.json();
 const sound=Buffer.alloc(6400);for(let i=0;i<sound.length;i+=2)sound.writeInt16LE(5000,i);
 const frame=(seq,b)=>api(v+'/'+id+'/frame','POST',{seq,pcm:b.toString('base64')});
 await frame(0,sound);await frame(1,Buffer.alloc(6400));await frame(2,Buffer.alloc(6400));const ack=await(await frame(3,Buffer.alloc(6400))).json();assert.equal(ack.final,undefined);
 await wait(()=>app.store.messages(gid,sid,50).some(m=>m.content==='Five.'));
 await wait(()=>subs>0&&seen?.some(e=>e.content==='Five.'));
 assert.equal(call,1);assert.equal(cascade,0);assert.equal(ttsCalls,0);assert.equal(app.store.messages(gid,sid,50).filter(m=>m.content==='What is two plus three?').length,1);
 assert.equal(app.store.messages(gid,sid,50).filter(m=>m.content==='Five.').length,1);
 assert.ok(seen.some(e=>e.kind==='user'&&e.content==='What is two plus three?'));
 await api(v+'/'+id+'/stop','POST',{});
});