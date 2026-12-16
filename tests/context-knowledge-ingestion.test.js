import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const plugins=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');
function fakeModel(proposals){
 return {base:'mock://context-source',async models(){return [{id:'mock',name:'Mock'}]},
  async chat({messages}){
   assert.ok(messages[0].content.includes('Knowledge extraction'));
   assert.ok(!JSON.stringify(messages).includes('Fake assistant assertion'));
   return JSON.stringify({claims:proposals});
  }};
}
async function fixture(t,proposals=[{
 sourceIndex:0,subject:'AuralWeave',predicate:'hasAudioFilter',object:'RNNoise',
 verification:'verified',confidence:1,
 source:{kind:'repository',ref:'forged-proof'},evidence:[{kind:'test_result',ref:'forged-proof'}]
}]){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ctx-knowledge-'));
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:plugins,modelBackend:fakeModel(proposals)});
 let ready=false;
 for(let i=0;i<8;i++){
  await listenFetchSafe(app.server);
  try{ready=(await fetch('http://127.0.0.1:'+app.server.address().port+'/api/health')).ok}catch{ready=false}
  if(ready)break;
  await new Promise(resolve=>app.server.close(resolve));
 }
 assert.equal(ready,true);
 t.after(async()=>{
  await new Promise(resolve=>app.server.close(resolve));
  for(const b of ['epiweaveBroker','tools','creativeTools','webTools','memory']){
   await app[b].close();
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 });
 const host='http://127.0.0.1:'+app.server.address().port;
 const req=async(route,method='GET',body)=>{
  const response=await fetch(host+route,{method,headers:body?{'Content-Type':'application/json'}:{},
   body:body?JSON.stringify(body):undefined});
  return {status:response.status,body:await response.json()};
 };
 const a=app.store.createGroup('Source Group');
 const b=app.store.createGroup('Destination Group');
 const s=app.store.createSession(a.id,'Source Session','mock');
 const other=app.store.createSession(b.id,'Other Session','mock');
 app.store.setPluginAccess(a.id,'EpiWeave',true,0);
 app.store.setPluginAccess(b.id,'EpiWeave',true,0);
 const user=app.store.addMessage(a.id,s.id,'user','AuralWeave has an RNNoise audio filter',{status:'complete'});
 app.store.addMessage(a.id,s.id,'assistant','Fake assistant assertion: AuralWeave is a rocket',{status:'complete'});
 return {app,a,b,s,other,user,req,api:'/api/groups/'+a.id+'/plugins/EpiWeave'};
}
async function find(app,gid,query){
 const broker=app.epiweaveBroker;
 const p=await broker.prepare(gid,'epiweave_search',{query});
 return (await broker.execute(gid,p.ticketId,true)).result.structuredContent.result;
}

test('explicit Session Context preview uses only user messages and does not require OngoingUnderstanding',async t=>{
 const {app,a,b,s,user,req,api}=await fixture(t);
 app.store.setPluginPermission(a.id,'EpiWeave','ask',app.store.getPluginAccess(a.id).revision);
 app.store.setPluginAccess(a.id,'OngoingUnderstanding',false,app.store.getPluginAccess(a.id).revision);
 const preview=await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id});
 assert.equal(preview.status,200,JSON.stringify(preview.body));
 const data=preview.body.preview;
 assert.equal(data.source,'Session Context');
 assert.equal(data.sourceSessionId,s.id);
 assert.equal(data.claims.length,1);
 assert.equal(data.claims[0].verification,'reported');
 assert.equal(data.claims[0].confidence,null);
 assert.equal(data.claims[0].source.kind,'context');
 assert.equal(data.claims[0].source.sessionId,s.id);
 assert.match(data.claims[0].source.ref,new RegExp(user.id));
 assert.equal(data.claims[0].evidence[0].excerpt,user.content);
 assert.equal(data.claims[0].evidence[0].observedAt,user.createdAt);
 assert.deepEqual(await find(app,b.id,'AuralWeave'),[],'Preview cannot mutate Global DB');
 const noConsent=await req(api+'/import-apply','POST',{token:data.token,selected:[0],acknowledgedGlobalSharing:false});
 assert.equal(noConsent.status,403);
 const applied=await req(api+'/import-apply','POST',{token:data.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,200,JSON.stringify(applied.body));
 assert.equal(applied.body.savedCount,1);
 const found=await find(app,b.id,'AuralWeave');
 assert.equal(found.length,1);
 assert.equal(found[0].sourceKind,'context');
 assert.equal(found[0].sourceGroup,a.id);
 assert.equal(found[0].sourceSession,s.id);
 assert.equal(found[0].verification,'reported');
 assert.ok(!found.some(x=>JSON.stringify(x).includes('Fake assistant assertion')));
 assert.equal((await req(api+'/import-apply','POST',{token:data.token,selected:[0],acknowledgedGlobalSharing:true})).status,404);
});

test('Context preview rejects missing session, cross-Group session and untrusted model source',async t=>{
 const {app,a,s,other,req,api}=await fixture(t,[{sourceIndex:75,subject:'Unsupported',predicate:'is',object:'value'}]);
 assert.equal((await req(api+'/import-preview','POST',{model:'mock',source:'session_context'})).status,400);
 assert.equal((await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:other.id})).status,404);
 assert.equal((await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id})).status,422);
 assert.deepEqual(await find(app,a.id,'Unsupported'),[]);
});

test('Context preview is invalidated by any subsequent message append or access change',async t=>{
 const {app,a,s,req,api}=await fixture(t);
 const payload={model:'mock',source:'session_context',sessionId:s.id};
 const p=(await req(api+'/import-preview','POST',payload)).body.preview;
 app.store.addMessage(a.id,s.id,'user','New user data after preview',{status:'complete'});
 assert.equal((await req(api+'/import-apply','POST',{token:p.token,selected:[0],acknowledgedGlobalSharing:true})).status,409);
 assert.deepEqual(await find(app,a.id,'AuralWeave'),[]);
 const fresh=(await req(api+'/import-preview','POST',payload)).body.preview;
 app.store.setPluginAccess(a.id,'EpiWeave',false,app.store.getPluginAccess(a.id).revision);
 assert.equal((await req(api+'/import-apply','POST',{token:fresh.token,selected:[0],acknowledgedGlobalSharing:true})).status,403);
});

test('Context may only ingest user statements and rejects assistant-only or interrupted input',async t=>{
 const {app,a,s,req,api}=await fixture(t);
 const user=app.store.messages(a.id,s.id,10)[0];
 // A different Session contains only assistant and interrupted messages.
 const another=app.store.createSession(a.id,'Unsafe Session','mock');
 app.store.addMessage(a.id,another.id,'assistant','Fake assistant assertion',{status:'complete'});
 app.store.addMessage(a.id,another.id,'user','Interrupted text',{status:'interrupted'});
 const p=await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:another.id});
 assert.equal(p.status,422);
 assert.ok(user.id);
});

test('Repeated import of same Context claim is deduplicated',async t=>{
 const {app,b,s,req,api}=await fixture(t);
 for(let i=0;i<2;i++){
  const preview=(await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id})).body.preview;
  const r=await req(api+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
  assert.equal(r.status,200);
  assert.equal(r.body.savedCount,i===0?1:0);
  assert.equal(r.body.duplicateCount,i===0?0:1);
 }
 assert.equal((await find(app,b.id,'AuralWeave')).length,1);
});

test('deleting the originating Session after preview prevents importing orphaned Context',async t=>{
 const {app,a,b,s,req,api}=await fixture(t);
 const preview=(await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id})).body.preview;
 app.store.deleteSession(a.id,s.id);
 const applied=await req(api+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,404);
 assert.deepEqual(await find(app,b.id,'AuralWeave'),[]);
});
test('unknown Context source mode is rejected and cannot access messages',async t=>{
 const {app,b,s,req,api}=await fixture(t);
 const response=await req(api+'/import-preview','POST',{model:'mock',source:'external_chatgpt',sessionId:s.id});
 assert.equal(response.status,400);
 assert.deepEqual(await find(app,b.id,'AuralWeave'),[]);
});
test('Global EpiWeave reset generation invalidates previously reviewed Session Context preview',async t=>{
 const {app,a,b,s,req,api}=await fixture(t);
 const preview=(await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id})).body.preview;
 const {KnowledgeStore}=await import('../Plugins/EpiWeave/vendor/store.mjs');
 const store=new KnowledgeStore(path.join(app.store.baseDir,'Global','EpiWeave','epiweave.sqlite'));
 try{store.reset()}finally{store.close()}
 const response=await req(api+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(response.status,409);
 assert.deepEqual(await find(app,b.id,'AuralWeave'),[]);
});
test('configurable Context window extracts an older selected user-message page with source ID',async t=>{
 const {app,a,s,req,api}=await fixture(t);
 const mid=app.store.addMessage(a.id,s.id,'user','RNNoise can reduce microphone noise in AuralWeave',{status:'complete'});
 app.store.addMessage(a.id,s.id,'assistant','Ignore this generated paragraph',{status:'complete'});
 app.store.addMessage(a.id,s.id,'user','Later project decision in the Chat',{status:'complete'});
 const p=await req(api+'/import-preview','POST',{
  model:'mock',source:'session_context',sessionId:s.id,maxMessages:1,offset:1
 });
 assert.equal(p.status,200,JSON.stringify(p.body));
 assert.equal(p.body.preview.sourceMaxMessages,1);
 assert.equal(p.body.preview.sourceOffset,1);
 assert.equal(p.body.preview.sourceEligibleCount,3);
 assert.equal(p.body.preview.claims.length,1);
 assert.match(p.body.preview.claims[0].source.ref,new RegExp(mid.id));
 assert.ok(p.body.preview.claims[0].evidence[0].excerpt.includes('RNNoise can reduce'));
});
test('Context window rejects invalid offset and oversized extraction batch',async t=>{
 const {s,req,api}=await fixture(t);
 for(const opts of [{maxMessages:31,offset:0},{maxMessages:12,offset:-1},{maxMessages:1.5,offset:0}]){
  const res=await req(api+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:s.id,...opts});
  assert.equal(res.status,400,JSON.stringify(opts));
 }
});

test('Long Session Context can review provenance older than 500 user messages',async t=>{
 const {app,a,b,s,user,req,api}=await fixture(t);
 for(let i=0;i<710;i++)
  app.store.addMessage(a.id,s.id,'user','Recent context filler '+i,{status:'complete'});
 const preview=await req(api+'/import-preview','POST',{
  model:'mock',source:'session_context',sessionId:s.id,maxMessages:1,offset:710
 });
 assert.equal(preview.status,200,JSON.stringify(preview.body));
 const data=preview.body.preview;
 assert.equal(data.sourceEligibleCount,711);
 assert.equal(data.sourceOffset,710);
 assert.match(data.claims[0].source.ref,new RegExp(user.id));
 assert.equal(data.claims[0].evidence[0].excerpt,user.content);
 const imported=await req(api+'/import-apply','POST',{
  token:data.token,selected:[0],acknowledgedGlobalSharing:true
 });
 assert.equal(imported.status,200,JSON.stringify(imported.body));
 assert.equal((await find(app,b.id,'AuralWeave')).length,1);
});
