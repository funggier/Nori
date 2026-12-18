import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createAutoMemory} from '../src/core/auto-profile-memory.js';
import {createApp} from '../src/server.js';
import {promptEvidence} from '../src/core/profile-evidence.js';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-automatic-memory-'));
const cleanup=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
const message1='I prefer concise Thai answers in all my projects. For this Nori group, prefer detailed technical logs.';
const itemGlobal={scope:'global',kind:'explicit',topic:'response-language',text:'User says they prefer concise Thai answers across projects',sourceQuote:'I prefer concise Thai answers in all my projects',confidence:null};
const itemGroup={scope:'group',kind:'explicit',topic:'technical-detail-level',text:'User says this Nori group prefers detailed technical logs',sourceQuote:'For this Nori group, prefer detailed technical logs',confidence:null};
const mock=({items=[itemGlobal,itemGroup],delay=0}={})=>({
 base:'mock://automatic-memory',models:async()=>[{id:'mock',name:'Mock'}],
 async chat({format,onToken}){if(format){if(delay)await new Promise(resolve=>setTimeout(resolve,delay));return JSON.stringify({items});}
  onToken?.('A response');return 'A response';}
});
test('Automatic memory learns Global + Group without any human review; source bound to persisted user message',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Nori');
 const s=store.createSession(g.id,'Test','mock'),user=store.addMessage(g.id,s.id,'user',message1);
 const worker=createAutoMemory({store,modelBackend:mock()});
 try{
  assert.equal(worker.getSettings().enabled,true);
  assert.equal(worker.enqueue({groupId:g.id,sessionId:s.id,message:user,model:'mock'}).queued,true);
  await worker.idle();
  const gl=store.getGlobal(),group=store.getGroupMemory(g.id);
  assert.equal(gl.entries.length,1);
  assert.equal(group.entries.length,1);
  const a=gl.entries[0];
  assert.equal(a.status,'active');
  assert.equal(a.reviewedAt,null,'automatic learning must not mislabel a human review');
  assert.equal(a.sourceType,'nori_user_message');
  assert.equal(a.sourceMessageId,user.id);
  assert.equal(a.sourceSessionId,s.id);
  assert.equal(a.sourceGroupId,g.id);
  assert.equal(a.sourceQuote,itemGlobal.sourceQuote);
  assert.equal(group.entries[0].topic,'technical-detail-level');
  assert.equal(promptEvidence(gl).length,1);
  assert.equal(worker.enqueue({groupId:g.id,sessionId:s.id,message:user,model:'mock'}).duplicate,true);
  assert.equal(store.verifyGlobalMemory().valid,true);
  assert.equal(store.verifyGroupMemory(g.id).valid,true);
  assert.equal(worker.status(g.id).done,1);
  store.deleteGroup(g.id);
  assert.equal(store.getGlobal().entries[0].status,'active','Global profile survives deletion of source Group');
 }finally{await worker.close();cleanup(dir)}
});

test('Auto correction supersedes only prior automatic same-topic entry; false/secret/inferred-global claims rejected',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('A');
 const s=store.createSession(g.id,'Chat','mock');
 const invalid=[
  {scope:'global',kind:'inferred',topic:'favorite-language',text:'The user must like Spanish',sourceQuote:'I prefer concise Thai answers in all my projects',confidence:0.8},
  {scope:'global',kind:'explicit',topic:'fake-source',text:'User has an API key',sourceQuote:'This was never said',confidence:null},
  {scope:'global',kind:'explicit',topic:'secret',text:'User password is 12345',sourceQuote:'I prefer concise Thai answers in all my projects',confidence:null}
 ];
 const worker=createAutoMemory({store,modelBackend:mock({items:[itemGlobal,...invalid]})});
 try{
  const first=store.addMessage(g.id,s.id,'user',message1);
  worker.enqueue({groupId:g.id,sessionId:s.id,message:first,model:'mock'});await worker.idle();
  assert.equal(store.getGlobal().entries.length,1);
  const oldId=store.getGlobal().entries[0].id;
  const newer='I now prefer detailed English answers in all my projects.';
  const second=store.addMessage(g.id,s.id,'user',newer);
  const original=worker.getSettings();
  worker.updateSettings({expectedRevision:original.revision,enabled:false});
  assert.equal(worker.enqueue({groupId:g.id,sessionId:s.id,message:second,model:'mock'}).queued,false);
  const newSetting=worker.getSettings();
  worker.updateSettings({expectedRevision:newSetting.revision,enabled:true});
  await worker.close();
  const another=createAutoMemory({store,modelBackend:mock({items:[{scope:'global',kind:'explicit',
   topic:'response-language',text:'User now prefers detailed English answers across projects',
   sourceQuote:newer.slice(0,-1),confidence:null}]})});
  try{
   another.enqueue({groupId:g.id,sessionId:s.id,message:second,model:'mock'});
   await another.idle();
   const all=store.getGlobal().entries;
   assert.equal(all.length,2);
   assert.equal(all.find(e=>e.id===oldId).status,'disputed');
   assert.equal(all.at(-1).status,'active');
   assert.equal(promptEvidence(store.getGlobal()).length,1);
  }finally{await another.close()}
 }finally{cleanup(dir)}
});

test('Automatic system rejects transcript secrets and does not ingest assistant messages',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('A');
 const s=store.createSession(g.id,'Chat','mock');
 const secret='My API key is sk-secret-1234; I prefer concise Thai answers in all my projects';
 const user=store.addMessage(g.id,s.id,'user',secret);
 const fake=store.addMessage(g.id,s.id,'assistant',message1,{status:'complete'});
 const worker=createAutoMemory({store,modelBackend:mock()});
 try{
  assert.throws(()=>worker.enqueue({groupId:g.id,sessionId:s.id,message:fake,model:'mock'}));
  worker.enqueue({groupId:g.id,sessionId:s.id,message:user,model:'mock'});
  await worker.idle();
  assert.equal(store.getGlobal().entries,undefined);
  assert.equal(worker.status(g.id).skipped,1);
 }finally{await worker.close();cleanup(dir)}
});

test('HTTP Chat completes first; independent automatic Memory persists and toggles without review',async()=>{
 const dir=temp(),app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:mock(),
  pluginDir:path.join(dir,'NoPlugins')});
 await listenFetchSafe(app.server);
 const host='http://127.0.0.1:'+app.server.address().port;
 const req=async(url,method='GET',data)=>{const res=await fetch(host+url,{
  method,headers:{'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
  return {status:res.status,body:res.headers.get('content-type')?.includes('json')?await res.json():await res.text()};};
 try{
  const g=app.store.createGroup('Test'),s=app.store.createSession(g.id,'New Session','mock');
  const config=(await req('/api/memory/auto')).body.settings;
  assert.equal(config.enabled,true);
  const response=await req('/api/groups/'+g.id+'/sessions/'+s.id+'/chat','POST',
   {content:message1,model:'mock',useTools:false});
  assert.equal(response.status,200);assert.match(response.body,/event: done/);
  await app.autoMemory.idle();
  assert.equal(app.store.getGlobal().entries.length,1);
  assert.equal(app.store.getGroupMemory(g.id).entries.length,1);
  assert.equal((await req('/api/groups/'+g.id+'/memory/auto')).body.status.done,1);
  assert.equal((await req('/api/memory/auto','PUT',{expectedRevision:config.revision,enabled:false})).status,200);
  assert.equal((await req('/api/memory/auto','PUT',{expectedRevision:config.revision,enabled:true})).status,409);
  const after=await req('/api/groups/'+g.id+'/sessions/'+s.id+'/chat','POST',
   {content:'I prefer concise Thai answers in all my projects',model:'mock',useTools:false});
  assert.equal(after.status,200);await app.autoMemory.idle();
  assert.equal(app.store.getGlobal().entries.length,1,'Disabled mode must not enqueue new learning');
 }finally{
  await new Promise(done=>app.server.close(done));
  await app.autoMemory.close();
  for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
  cleanup(dir);
 }
});

test('Failed automatic extraction retries after Core restart without duplicating source writes',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Recovery');
 const s=store.createSession(g.id,'User Chat','mock');
 const source=store.addMessage(g.id,s.id,'user',message1);
 let fail=true;
 const backend={base:'mock',chat:async()=>{
  if(fail)throw new Error('Synthetic provider not ready');
  return JSON.stringify({items:[itemGlobal]});
 }};
 const first=createAutoMemory({store,modelBackend:backend});
 try{
  first.enqueue({groupId:g.id,sessionId:s.id,message:source,model:'mock'});
  await first.idle();
  assert.equal(first.status(g.id).failed,1);
  assert.equal(store.getGlobal().entries,undefined);
 }finally{await first.close()}
 fail=false;
 const recovered=createAutoMemory({store,modelBackend:backend});
 try{
  recovered.resume();
  await recovered.idle();
  assert.equal(recovered.status(g.id).done,1);
  assert.equal(store.getGlobal().entries.length,1);
  recovered.resume();
  await recovered.idle();
  assert.equal(store.getGlobal().entries.length,1);
 }finally{await recovered.close();cleanup(dir)}
});

test('Queue does not silently lose messages at saturation; status reports overflow',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Queue');
 const session=store.createSession(g.id,'Long Session','mock');
 const worker=createAutoMemory({store,modelBackend:mock(),isChatBusy:()=>true});
 try{
  for(let i=0;i<125;i++){
   const msg=store.addMessage(g.id,session.id,'user','This is a durable preference for topic '+i);
   const reply=worker.enqueue({groupId:g.id,sessionId:session.id,message:msg,model:'mock'});
   assert.equal(reply.queued,true);
   if(i>=120)assert.equal(reply.deferred,true);
  }
  const status=worker.status(g.id);
  assert.equal(status.queued,120);
  assert.equal(status.outstanding,120);
  assert.equal(status.queueOverflowCount,5);
  assert.equal(status.deferred,5);
  const queue=JSON.parse(fs.readFileSync(path.join(dir,'Data','SessionGroups',g.id,'profile-auto-queue.json'),'utf8'));
  assert.equal(queue.jobs.length,120);
  assert.equal(queue.deferred.length,5);
  assert.equal(queue.jobs[0].state,'queued');
 }finally{await worker.close();cleanup(dir)}
});

test('Queued user messages remain retrievable by ID beyond latest 500 transcript messages',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Long history');
 const session=store.createSession(g.id,'Many turns','mock');
 const worker=createAutoMemory({store,modelBackend:mock(),isChatBusy:()=>false});
 try{
  const old=store.addMessage(g.id,session.id,'user',message1);
  assert.equal(worker.enqueue({groupId:g.id,sessionId:session.id,message:old,model:'mock'}).queued,true);
  for(let i=0;i<560;i++)store.addMessage(g.id,session.id,'assistant','filler '+i,{status:'complete'});
  assert.equal(store.messages(g.id,session.id,500).some(x=>x.id===old.id),false);
  assert.equal(store.messageById(g.id,session.id,old.id).id,old.id);
  await worker.idle();
  assert.equal(store.getGlobal().entries[0].sourceMessageId,old.id);
  assert.equal(store.getGroupMemory(g.id).entries[0].sourceMessageId,old.id);
 }finally{await worker.close();cleanup(dir)}
});

test('Manual rejection blocks future automated overwrite for the same topic',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Corrections');
 const session=store.createSession(g.id,'Chat','mock');
 let items=[itemGlobal];
 const backend={base:'mock://memory',chat:async()=>JSON.stringify({items})};
 const worker=createAutoMemory({store,modelBackend:backend});
 try{
  const first=store.addMessage(g.id,session.id,'user',message1);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:first,model:'mock'});
  await worker.idle();
  const old=store.getGlobal().entries[0];
  store.reviewGlobalMemoryEvidence({expectedRevision:store.getGlobal().revision,id:old.id,status:'rejected'});
  const correction='I now prefer detailed English answers in all my projects';
  items=[{scope:'global',kind:'explicit',topic:itemGlobal.topic,
   text:'User now wants detailed English responses in all projects',
   sourceQuote:correction,confidence:null}];
  const second=store.addMessage(g.id,session.id,'user',correction);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:second,model:'mock'});
  await worker.idle();
  const after=store.getGlobal().entries;
  assert.equal(after.length,1,'Reject must not be bypassed by autonomous extraction');
  assert.equal(after[0].status,'rejected');
  assert.equal(after[0].reviewedAt!==null,true);
 }finally{await worker.close();cleanup(dir)}
});

test('Group-only preferences cannot be promoted to Global by a malformed model scope',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Private project');
 const session=store.createSession(g.id,'Chat','mock');
 const phrase='For this group I prefer detailed technical logs';
 const backend={base:'mock',chat:async()=>JSON.stringify({items:[{
  scope:'global',kind:'explicit',topic:'local-technical-logs',
  text:'User prefers detailed logs for this group',
  sourceQuote:phrase,confidence:null
 }]})};
 const worker=createAutoMemory({store,modelBackend:backend});
 try{
  const user=store.addMessage(g.id,session.id,'user',phrase);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:user,model:'mock'});
  await worker.idle();
  assert.equal(store.getGlobal().entries,undefined);
  assert.equal(store.getGroupMemory(g.id).entries[0].sourceMessageId,user.id);
 }finally{await worker.close();cleanup(dir)}
});

test('Automatic extraction skips personal email/secret sources conservatively',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Private');
 const session=store.createSession(g.id,'Chat','mock'),worker=createAutoMemory({store,modelBackend:mock()});
 try{
  const user=store.addMessage(g.id,session.id,'user','Email me at hello@example.com; '+message1);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:user,model:'mock'});
  await worker.idle();
  assert.equal(store.getGlobal().entries,undefined);
  assert.equal(worker.status(g.id).skipped,1);
 }finally{await worker.close();cleanup(dir)}
});

for(const configured of [undefined,'0'])test('New Chat preempts unlimited Memory ('+(configured===undefined?'default':'explicit zero')+') and pending extraction resumes after Chat completes',async t=>{
 const prior=process.env.NORI_AUTOMEMORY_TIMEOUT_MS;
 if(configured===undefined)delete process.env.NORI_AUTOMEMORY_TIMEOUT_MS;else process.env.NORI_AUTOMEMORY_TIMEOUT_MS=configured;
 t.after(()=>{if(prior===undefined)delete process.env.NORI_AUTOMEMORY_TIMEOUT_MS;else process.env.NORI_AUTOMEMORY_TIMEOUT_MS=prior;});
 const realTimer=globalThis.setTimeout;
 const timers=t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>realTimer(fn,ms===90000?8:ms,...args));
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Latency');
 const session=store.createSession(g.id,'Chat','mock');
 let busy=false,calls=0,started;
 const onceStarted=new Promise(resolve=>{started=resolve});
 const backend={base:'mock',chat:async({signal})=>{
  calls++;
  if(calls===1){
   started();
   await new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(new Error('Abort expected'));
    signal?.addEventListener('abort',()=>reject(new Error('Auto Memory cancelled for active Chat')),{once:true});
   });
  }
  return JSON.stringify({items:[itemGlobal]});
 }};
 const worker=createAutoMemory({store,modelBackend:backend,isChatBusy:()=>busy});
 try{
  const user=store.addMessage(g.id,session.id,'user',message1);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:user,model:'mock'});
  await onceStarted;
  await new Promise(resolve=>setTimeout(resolve,35));
  assert.equal(worker.status(g.id).running,1);
  assert.equal(timers.mock.calls.filter(c=>c.arguments[1]===90000).length,0);
  busy=true;worker.chatStarted();
  await worker.idle();
  assert.equal(worker.status(g.id).queued,1);
  busy=false;worker.chatFinished();
  await worker.idle();
  assert.equal(worker.status(g.id).done,1);
  assert.equal(store.getGlobal().entries.length,1);
  assert.equal(calls,2);
 }finally{await worker.close();cleanup(dir)}
});

test('A positive Automatic Memory timeout still bounds the extraction attempt',async t=>{
 const prior=process.env.NORI_AUTOMEMORY_TIMEOUT_MS;process.env.NORI_AUTOMEMORY_TIMEOUT_MS='10000';
 t.after(()=>{if(prior===undefined)delete process.env.NORI_AUTOMEMORY_TIMEOUT_MS;else process.env.NORI_AUTOMEMORY_TIMEOUT_MS=prior;});
 const realTimer=globalThis.setTimeout;
 const timers=t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>realTimer(fn,ms===10000?12:ms,...args));
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Bounded memory');
 const session=store.createSession(g.id,'Chat','mock');
 const backend={base:'mock',chat:async({signal})=>await new Promise((resolve,reject)=>{
  if(signal.aborted)return reject(signal.reason);
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
 })};
 const worker=createAutoMemory({store,modelBackend:backend});
 try{
  const user=store.addMessage(g.id,session.id,'user',message1);
  worker.enqueue({groupId:g.id,sessionId:session.id,message:user,model:'mock'});
  await worker.idle();
  assert.equal(worker.status(g.id).failed,1);
  assert.ok(timers.mock.calls.some(c=>c.arguments[1]===10000));
  assert.equal(store.getGlobal().entries,undefined);
 }finally{await worker.close();cleanup(dir)}
});

test('Manual retry resets exhausted Memory attempts after source/model issue is resolved',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Error recovery');
 const session=store.createSession(g.id,'Chat','mock');
 let fails=true;
 const backend={base:'mock',chat:async()=>{if(fails)throw new Error('Model offline');return JSON.stringify({items:[itemGlobal]})}};
 const worker=createAutoMemory({store,modelBackend:backend});
 try{
  const message=store.addMessage(g.id,session.id,'user',message1);
  worker.enqueue({groupId:g.id,sessionId:session.id,message,model:'mock'});
  await worker.idle();
  assert.equal(worker.status(g.id).failed,1);
  fails=false;
  const retry=worker.retryFailed(g.id);
  assert.equal(retry.retried,1);
  await worker.idle();
  assert.equal(worker.status(g.id).done,1);
  assert.equal(store.getGlobal().entries.length,1);
  assert.equal(worker.retryFailed(g.id).retried,0);
 }finally{await worker.close();cleanup(dir)}
});

test('Deferred overflow tasks are drained without silently losing source IDs',async()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data')),g=store.createGroup('Overflow drain');
 const session=store.createSession(g.id,'Long chat','mock');
 let busy=true,processed=0;
 const backend={base:'mock',chat:async()=>{processed++;return JSON.stringify({items:[]})}};
 const worker=createAutoMemory({store,modelBackend:backend,isChatBusy:()=>busy});
 try{
  for(let i=0;i<126;i++){
   const source=store.addMessage(g.id,session.id,'user','Test preference '+i);
   const result=worker.enqueue({groupId:g.id,sessionId:session.id,message:source,model:'mock'});
   assert.equal(result.queued,true);
  }
  assert.equal(worker.status(g.id).queued,120);
  assert.equal(worker.status(g.id).deferred,6);
  busy=false;worker.chatFinished();
  await worker.idle();
  const st=worker.status(g.id);
  assert.equal(processed,126);
  assert.equal(st.done,80,'Retain a bounded history of completed jobs');
  assert.equal(st.deferred,0);
  assert.equal(st.queued,0);
  assert.equal(st.outstanding,0);
  assert.equal(st.failed,0);
 }finally{await worker.close();cleanup(dir)}
});

test('HTTP auto queue reports errors and supports voluntary retry without per-item review',async()=>{
 const dir=temp();
 let available=false;
 const backend={base:'mock://memory',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async({format,onToken})=>{
   if(format){if(!available)throw new Error('Synthetic offline extractor');return JSON.stringify({items:[itemGroup]})}
   onToken?.('OK');return 'OK';
  }};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'Plugins'),modelBackend:backend});
 const server=app.server;
 await listenFetchSafe(server);
 const base='http://127.0.0.1:'+server.address().port;
 const query=async(route,method='GET',value)=>{
  const resp=await fetch(base+route,{method,headers:{'content-type':'application/json'},
   body:value?JSON.stringify(value):undefined});
  return {code:resp.status,body:await resp.json()};
 };
 try{
  const g=app.store.createGroup('HTTP retry'),session=app.store.createSession(g.id,'Chat','mock');
  const prefix='/api/groups/'+g.id+'/memory/auto';
  const turn=await fetch(base+'/api/groups/'+g.id+'/sessions/'+session.id+'/chat',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({content:message1,model:'mock',useTools:false})});
  assert.equal(turn.status,200);
  assert.match(await turn.text(),/event: done/);
 }catch(e){throw e;}
 try{
  await app.autoMemory.idle();
  const g=app.store.listGroups()[0];
  const prefix='/api/groups/'+g.id+'/memory/auto';
  const failed=await query(prefix);
  assert.equal(failed.code,200);
  assert.equal(failed.body.status.failed,1);
  assert.match(failed.body.status.lastError,/Synthetic offline/);
  available=true;
  const retried=await query(prefix+'/retry','POST',{});
  assert.equal(retried.code,200);
  assert.equal(retried.body.retried,1);
  await app.autoMemory.idle();
  assert.equal((await query(prefix)).body.status.done,1);
  assert.equal(app.store.getGroupMemory(g.id).entries.length,1);
 }finally{
  await new Promise(done=>server.close(done));await app.autoMemory.close();
  for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
  cleanup(dir);
 }
});