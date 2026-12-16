import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
const plugins=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');
async function fixture(t,proposals=[{sourceIndex:0,subject:'RNNoise',predicate:'processingRate',object:'48 kHz',verification:'verified',confidence:0.98,source:{kind:'experiment',ref:'fake-proof'},evidence:[{kind:'test_result',ref:'fake-proof'}]}]){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ai-knowledge-'));
 let seen=null;
 const backend={base:'mock://AI-knowledge',async models(){return [{id:'mock',name:'Mock'}]},async chat({messages}){seen=messages;return JSON.stringify({claims:proposals})}};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(temp,'Data'),pluginDir:plugins,modelBackend:backend});
 await listenFetchSafe(app.server);
 t.after(async()=>{await new Promise(resolve=>app.server.close(resolve));
  for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 });
 const host='http://127.0.0.1:'+app.server.address().port;
 const req=async(url,method='GET',body)=>{
  const res=await fetch(host+url,{method,headers:body?{'Content-Type':'application/json'}:{},
   body:body?JSON.stringify(body):undefined});
  return {status:res.status,data:await res.json()};
 };
 const a=app.store.createGroup('Research'),b=app.store.createGroup('Consumer');
 const session=app.store.createSession(a.id,'RNNoise research','mock');
 app.store.setPluginAccess(a.id,'EpiWeave',true,0);
 app.store.setPluginAccess(b.id,'EpiWeave',true,0);
 const user=app.store.addMessage(a.id,session.id,'user','ช่วยค้นคว้า RNNoise และอัตราสุ่มสัญญาณ',{status:'complete'});
 const answer=app.store.addMessage(a.id,session.id,'assistant','RNNoise uses 48 kHz processing. Details at https://example.org/rnnoise-docs',{status:'complete',provider:'ollama',model:'qwen3.5:4b'});
 const interrupted=app.store.addMessage(a.id,session.id,'assistant','AI claims impossible cure',{status:'interrupted',provider:'ollama',model:'qwen3.5:4b'});
 const failed=app.store.addMessage(a.id,session.id,'assistant','AI claims false verified result',{status:'error',provider:'ollama',model:'qwen3.5:4b'});
 return {app,req,a,b,session,user,answer,interrupted,failed,seen:()=>seen,
  route:'/api/groups/'+a.id+'/plugins/EpiWeave'};
}
async function find(app,gid,query){
 const p=await app.epiweaveBroker.prepare(gid,'epiweave_search',{query});
 return (await app.epiweaveBroker.execute(gid,p.ticketId,true)).result.structuredContent.result;
}
test('assistant-only answer is a valid source, but never verified or treated as primary research proof',async t=>{
 const {app,req,a,b,session,user,answer,seen,route}=await fixture(t);
 const p=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:session.id,messageRoles:'assistant'});
 assert.equal(p.status,200,JSON.stringify(p.data));
 const preview=p.data.preview;
 assert.equal(preview.sourceMessageRoles,'assistant');
 assert.equal(preview.sourceEligibleCount,1);
 assert.equal(preview.claims.length,1);
 const c=preview.claims[0];
 assert.equal(c.verification,'reported');
 assert.equal(c.confidence,null);
 assert.equal(c.source.kind,'agent_synthesis');
 assert.equal(c.source.groupId,a.id);
 assert.equal(c.source.sessionId,session.id);
 assert.equal(c.sourceRole,'assistant');
 assert.equal(c.sourceModel,'qwen3.5:4b');
 assert.equal(c.sourceProvider,'ollama');
 assert.match(c.source.ref,new RegExp(answer.id));
 assert.equal(c.evidence[0].kind,'research');
 assert.equal(c.evidence[0].observedAt,answer.createdAt);
 assert.equal(c.evidence[0].excerpt,answer.content);
 assert.deepEqual(c.citedUrls,['https://example.org/rnnoise-docs']);
 assert.match(c.notes,/unverified/i);
 const modelInput=JSON.parse(seen()[1].content);
 assert.equal(modelInput.sources.length,1);
 assert.equal(modelInput.sources[0].type,'assistant_message');
 assert.equal(modelInput.sources[0].text,answer.content);
 assert.ok(!seen()[1].content.includes(user.content),'assistant-only selection must exclude user');
 assert.ok(!seen()[1].content.includes('impossible cure'));
 assert.deepEqual(await find(app,b.id,'RNNoise'),[],'Preview cannot write');
 const applied=await req(route+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,200,JSON.stringify(applied.data));
 assert.equal(applied.data.savedCount,1);
 const saved=await find(app,b.id,'RNNoise');
 assert.equal(saved.length,1);
 assert.equal(saved[0].sourceKind,'agent_synthesis');
 assert.equal(saved[0].verification,'reported');
 assert.equal(saved[0].sourceSession,session.id);
 assert.match(saved[0].notes,/Model-generated/);
 assert.ok(saved[0].evidence.some(e=>e.kind==='research'));
});
test('both roles can be included with original source index retained in source and independent dedupe',async t=>{
 const {app,req,b,session,user,answer,route}=await fixture(t,[
  {sourceIndex:0,subject:'ResearchTask',predicate:'requestedBy',object:'User'},
  {sourceIndex:1,subject:'RNNoise',predicate:'processingRate',object:'48 kHz'}
 ]);
 const p=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:session.id,messageRoles:'both'});
 assert.equal(p.status,200,JSON.stringify(p.data));
 const v=p.data.preview;
 assert.equal(v.sourceEligibleCount,2);
 assert.equal(v.claims.length,2);
 assert.match(v.claims[0].source.ref,new RegExp(user.id));
 assert.equal(v.claims[0].sourceRole,'user');
 assert.equal(v.claims[0].source.kind,'context');
 assert.match(v.claims[1].source.ref,new RegExp(answer.id));
 assert.equal(v.claims[1].sourceRole,'assistant');
 assert.equal(v.claims[1].source.kind,'agent_synthesis');
 const applied=await req(route+'/import-apply','POST',{token:v.token,selected:[1],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,200);
 assert.equal((await find(app,b.id,'RNNoise')).length,1);
 assert.deepEqual(await find(app,b.id,'ResearchTask'),[]);
});
test('default user-only behavior remains and invalid roles fail safely',async t=>{
 const {app,req,b,session,route}=await fixture(t);
 const p=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:session.id});
 assert.equal(p.status,200);
 assert.equal(p.data.preview.sourceMessageRoles,'user');
 assert.equal(p.data.preview.claims[0].source.kind,'context');
 for(const mode of ['tool','system','admin','all',null,42]){
  const response=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:session.id,messageRoles:mode});
  assert.equal(response.status,400,JSON.stringify({mode,response:response.data}));
 }
 assert.deepEqual(await find(app,b.id,'RNNoise'),[]);
});
test('AI answer Preview becomes stale after any Session changes, including error output',async t=>{
 const {app,req,a,b,session,route}=await fixture(t);
 const p=(await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:session.id,messageRoles:'assistant'})).data.preview;
 app.store.addMessage(a.id,session.id,'assistant','AI additional answer',{status:'complete',provider:'ollama',model:'test'});
 const apply=await req(route+'/import-apply','POST',{token:p.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(apply.status,409);
 assert.deepEqual(await find(app,b.id,'RNNoise'),[]);
});
test('assistant-only mode excludes incomplete or errored answers and prohibits cross-Group Session',async t=>{
 const {app,req,a,b,session,route}=await fixture(t);
 const unknown=app.store.createSession(a.id,'Only failed','mock');
 app.store.addMessage(a.id,unknown.id,'assistant','unfinished AI answer',{status:'interrupted',model:'bad'});
 const p=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:unknown.id,messageRoles:'assistant'});
 assert.equal(p.status,422);
 const other=app.store.createSession(b.id,'Other','mock');
 const cross=await req(route+'/import-preview','POST',{model:'mock',source:'session_context',sessionId:other.id,messageRoles:'assistant'});
 assert.equal(cross.status,404);
});
