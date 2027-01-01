import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const wait=async fn=>{for(let i=0;i<300;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
for(const mode of ['split_conversation','split_all'])test('Live Voice '+mode+': STOP mic releases speech, keeps working role alive and same durable chat',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-live-role-'));let release=Promise.withResolvers(),workerEntered=Promise.withResolvers(),workerCalls=0;
 const backend={base:'mock://live-role',models:async()=>['talk','analyze','work'].map(id=>({id,name:id})),async chat(options){
  const sys=options.messages[0]?.content||'';
  if(sys.includes('Nori Role Understanding')){const p=JSON.parse(options.messages[1].content);return JSON.stringify({summary:'Test live work',work:p.events.filter(e=>e.kind==='user').map(e=>({sourceIds:[e.id],content:'Perform verified test task'}))});}
  if(sys.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Do task',goal:'Do task',context:'User authorized test',uncertainty:'',approach:'Complete task',continuation:false,answerFirst:false,workIntent:'new',evidenceRequired:false});
  if(sys.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Done',nextSteps:[],userQuotes:[]});
  if(options.model==='talk'){options.onToken?.('Working on it');return 'Working on it';}
  if(options.format)return JSON.stringify({summary:'done',nextSteps:[]});
  workerCalls++;workerEntered.resolve();await release.promise;
  return options.returnMessage?{content:'Test work completed',tool_calls:[]}:'Test work completed';
 }};
 let closed=0;
 const runtime={catalog:()=>[{id:'stream',available:true,streaming:true}],status:()=>({state:'ready'}),configure:async()=>{},close:async()=>{},unload:async()=>{},acquire:async()=>({open:async()=>({push:async()=>({text:'Test work request'}),finalize:async()=>({text:'Test work request'}),cancel:async()=>{}}),close:async()=>{closed++}})};
 const tts={describe:async()=>({models:[{id:'voice',available:true,voices:[{id:'th'}]}]}),async *synthesizeChunks(){yield {sampleRate:24000,pcm:Buffer.alloc(8)};},close:async()=>{}};
 const app=createApp({dataDir:dir,modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false,liveVoiceRuntime:runtime,readAloudProvider:tts});
 t.after(async()=>{release.resolve();if(app.server.listening)await new Promise(r=>app.server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port,api=(url,method='GET',body)=>fetch(base+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const {group}=await(await api('/api/groups','POST',{name:'Live durable'})).json(),gid=group.id,sid=group.rootSessionId;
 app.store.updateSession(gid,sid,{model:'talk'});app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode,understanding:'analyze',working:'work'}});
 const v='/api/live-voice';await api(v+'/settings','PUT',{enabled:true,sttModel:'stream',ttsModel:'voice',ttsVoice:'th',silenceSeconds:.6});
 const {id}=await(await api(v+'/start','POST',{gid,sid})).json();
 const sound=Buffer.alloc(6400);for(let i=0;i<sound.length;i+=2)sound.writeInt16LE(5000,i);
 const frame=(seq,b)=>api(v+'/'+id+'/frame','POST',{seq,pcm:b.toString('base64')});
 await frame(0,sound);await frame(1,Buffer.alloc(6400));await frame(2,Buffer.alloc(6400));const {final}=await(await frame(3,Buffer.alloc(6400))).json();
 const chat=await api('/api/groups/'+gid+'/sessions/'+sid+'/chat','POST',{content:final.text,requestId:final.id,model:'talk',useTools:false});assert.match(await chat.text(),/event: done/);
 await Promise.race([workerEntered.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Worker did not start')),5000))]);
 await api(v+'/'+id+'/stop','POST',{});assert.equal(closed,1);
 const active=app.store.roleJournal(gid).view().work.find(x=>x.status==='running');assert.ok(active,'Background worker must remain active after stopping microphone');release.resolve();
 await wait(()=>app.store.roleJournal(gid).view().work.find(x=>x.status==='completed'));
 assert.equal(app.store.messages(gid,sid,50).filter(x=>x.role==='user'&&x.content===final.text).length,1);assert.ok(workerCalls>=1);
});
