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
 const dir=temp(),app=createApp({dataDir:path.join(dir,'Data'),modelBackend:mock(),
  pluginDir:path.join(dir,'NoPlugins')});
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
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
