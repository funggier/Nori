import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {KnowledgeStore} from '../Plugins/EpiWeave/vendor/store.mjs';

const PLUGINS=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');
const snapshot={
 goal:'Develop audio routing',requirements:[],
 decisions:['Use 48 kHz in RNNoise processing'],
 current_state:'Under development; never assume all tests passed',
 open_questions:[],next_steps:[],
 evidence:[{claim:'AuralWeave uses RNNoise for microphone noise reduction',source:'user discussion',status:'reported'}]
};
function backend(candidates){
 return {base:'mock://knowledge',async models(){return [{id:'mock-model',name:'Test Mock'}]},
  async chat({messages}){
   if(!messages[0].content.includes('Knowledge extraction'))throw Error('Unexpected model prompt');
   return JSON.stringify({claims:candidates});
  }};
}
async function fixture(t,candidates=[
 {sourceIndex:0,subject:'AuralWeave',predicate:'uses',object:'RNNoise',verification:'verified',confidence:1,
  source:{kind:'repository',ref:'forged'},evidence:[{kind:'test_result',ref:'forged'}]},
 {sourceIndex:1,subject:'RNNoise',predicate:'recommendedSampleRate',object:'48 kHz',confidence:0.92}
],{enableUnderstandingLifecycle=false}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-knowledge-import-'));
 const app=createApp({enableUnderstandingLifecycle,coreManagedMemory:false,dataDir:path.join(dir,'Data'),pluginDir:PLUGINS,modelBackend:backend(candidates)});
 let reachable=false;
 for(let attempt=0;attempt<8;attempt++){
   await listenFetchSafe(app.server);
   try{reachable=(await fetch('http://127.0.0.1:'+app.server.address().port+'/api/health')).ok;}
   catch{reachable=false}
   if(reachable)break;
   await new Promise(resolve=>app.server.close(resolve));
 }
 if(!reachable)throw Error('Could not bind an HTTP test port accepted by fetch');
 t.after(async()=>{
   await new Promise(resolve=>app.server.close(resolve));
   await app.epiweaveBroker.close();await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
   fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 const host='http://127.0.0.1:'+app.server.address().port;
 const request=async(route,method='GET',body)=>{
   const r=await fetch(host+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
   return {status:r.status,data:await r.json()};
 };
 const a=app.store.createGroup('Group A'),b=app.store.createGroup('Group B');
 app.store.setPluginAccess(a.id,'EpiWeave',true,0);
 app.store.setPluginAccess(b.id,'EpiWeave',true,0);
 await app.memory.save(a.id,{expectedRevision:0,understanding:snapshot,changeReason:'Observed project conversation'});
 return {dir,app,a,b,request,base:'/api/groups/'+a.id+'/plugins/EpiWeave'};
}
async function find(app,gid,term){
 const broker=app.epiweaveBroker;
 const ticket=await broker.prepare(gid,'epiweave_search',{query:term});
 return (await broker.execute(gid,ticket.ticketId,true)).result.structuredContent.result;
}
test('Shared Knowledge Allow All imports selected, sourced claims without another global-sharing checkbox',async t=>{
 const {app,a,b,request,base}=await fixture(t);
 assert.equal(app.store.getPluginAccess(a.id).permissions.EpiWeave,'allow');
 const preview=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 const response=await request(base+'/import-apply','POST',{
   token:preview.token,selected:[0],acknowledgedGlobalSharing:false
 });
 assert.equal(response.status,200,JSON.stringify(response.data));
 assert.equal(response.data.savedCount,1);
 const shared=await find(app,b.id,'AuralWeave');
 assert.equal(shared.length,1);
 assert.equal(shared[0].sourceGroup,a.id);
 assert.equal(shared[0].verification,'reported');
});

test('Allow All imports reported source text without a preview or manual selection',async t=>{
 const {request,base,app,a}=await fixture(t,[
  {sourceIndex:0,subject:'AuralWeave',predicate:'isCertifiedToUse',object:'RNNoise',verification:'verified'},
  {sourceIndex:0,subject:'AuralWeave',predicate:'uses',object:'Microwave'}
 ],{enableUnderstandingLifecycle:true});
 const result=await request(base+'/import-auto','POST',{model:'mock-model'});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.savedCount,1);
 const [claim]=await find(app,a.id,'AuralWeave');
 assert.equal(claim.predicate,'reports');
 assert.equal(claim.object,snapshot.evidence[0].claim);
 assert.equal(claim.verification,'reported');
 assert.deepEqual(await find(app,a.id,'Microwave'),[]);
 assert.equal((await request(base+'/import-auto','POST',{model:'mock-model'})).data.duplicateCount,1);
 app.store.setPluginPermission(a.id,'EpiWeave','ask',app.store.getPluginAccess(a.id).revision);
 assert.equal((await request(base+'/import-auto','POST',{model:'mock-model',acknowledgedGlobalSharing:true})).status,403);
});
test('Automatic import skips partial, sensitive and inferred records before model extraction',async t=>{
 const {request,base,app,a}=await fixture(t);
 await app.memory.save(a.id,{expectedRevision:1,changeReason:'Synthetic mixed source fixture',understanding:{
  ...snapshot,decisions:[],evidence:[
   {claim:'AuralWeave uses inferred settings',source:'model interpretation',status:'inferred'},
   {claim:'Temporary example password: synthetic value',source:'synthetic input',status:'reported'},
   {claim:'AuralWeave: '+'x'.repeat(1100),source:'long report',status:'reported'}
  ]
 }});
 let called=false;
 const original=app.ollama.chat;
 app.ollama.chat=(...args)=>{called=true;return original(...args)};
 const result=await request(base+'/import-auto','POST',{model:'mock-model'});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.status,'no_grounded_entries');
 assert.equal(called,false);
 assert.deepEqual(await find(app,a.id,'AuralWeave'),[]);
});
test('OngoingUnderstanding import preview, origin, manual selected-claim approval, no hallucinated verification',async t=>{
 const {app,a,b,request,base}=await fixture(t);
 app.store.setPluginPermission(a.id,'EpiWeave','ask',app.store.getPluginAccess(a.id).revision);
 assert.deepEqual(await find(app,b.id,'AuralWeave'),[]);
 const response=await request(base+'/import-preview','POST',{model:'mock-model'});
 assert.equal(response.status,200,JSON.stringify(response.data));
 const preview=response.data.preview;
 assert.equal(preview.sourceRevision,1);
 assert.equal(preview.mode,'preview_only');
 assert.equal(preview.claims.length,2);
 assert.equal(preview.claims[0].verification,'reported');
 assert.equal(preview.claims[0].source.kind,'ongoing_understanding');
 assert.equal(preview.claims[0].source.groupId,a.id);
 assert.equal(preview.claims[1].predicate,'hasDecision');
 assert.equal(preview.claims[1].object,snapshot.decisions[0]);
 assert.equal(preview.claims[1].verification,'reported');
 assert.equal(preview.claims[1].subject.kind,'sessiongroup');
 assert.deepEqual(await find(app,b.id,'RNNoise'),[]);
 assert.equal((await request(base+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:false})).status,403);
 const applied=await request(base+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,200,JSON.stringify(applied.data));
 assert.equal(applied.data.savedCount,1);
 const records=await find(app,b.id,'AuralWeave');
 assert.equal(records.length,1);
 assert.equal(records[0].verification,'reported');
 assert.equal(records[0].sourceKind,'ongoing_understanding');
 assert.equal(records[0].sourceGroup,a.id);
 assert.match(records[0].sourceRef,/revision:1/);
 assert.match(records[0].evidence[0].ref,/understanding:revision:1/);
 assert.equal(records[0].evidence[0].kind,'user_report');
 assert.deepEqual(await find(app,b.id,'recommendedSampleRate'),[]);
 assert.equal((await request(base+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true})).status,404);
});
test('reject cross-group token, stale source and permission changes',async t=>{
 const {app,a,b,request,base}=await fixture(t);
 const preview=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 assert.equal((await request('/api/groups/'+b.id+'/plugins/EpiWeave/import-apply','POST',{
   token:preview.token,selected:[0],acknowledgedGlobalSharing:true})).status,404);
 const current=await app.memory.read(a.id);
 await app.memory.note(a.id,{kind:'fact',text:'New information arrived',expectedRevision:current.revision});
 assert.equal((await request(base+'/import-apply','POST',{token:preview.token,selected:[0],acknowledgedGlobalSharing:true})).status,409);
 assert.equal((await find(app,b.id,'AuralWeave')).length,0);
 const next=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 app.store.setPluginAccess(a.id,'EpiWeave',false,app.store.getPluginAccess(a.id).revision);
 assert.equal((await request(base+'/import-apply','POST',{token:next.token,selected:[0],acknowledgedGlobalSharing:true})).status,403);
});
test('invalid source index or empty model results cause no mutation',async t=>{
 const {app,b,request,base}=await fixture(t,[{sourceIndex:35,subject:'Fake',predicate:'is',object:'true'}]);
 const response=await request(base+'/import-preview','POST',{model:'mock-model'});
 assert.equal(response.status,422);
 assert.deepEqual(await find(app,b.id,'Fake'),[]);
});
test('related old claims are surfaced without assuming they are contradicted or replaced',async t=>{
 const {app,a,request,base}=await fixture(t);
 const broker=app.epiweaveBroker;
 const old=await broker.prepare(a.id,'epiweave_record',{subject:'AuralWeave',predicate:'uses',object:'OtherNoiseModel',source:{kind:'manual',ref:'older note'},verification:'reported'});
 await broker.execute(a.id,old.ticketId,true);
 const response=await request(base+'/import-preview','POST',{model:'mock-model'});
 assert.equal(response.status,200);
 assert.ok(response.data.preview.claims[0].existingClaims.some(c=>c.object==='OtherNoiseModel'));
 assert.equal((await find(app,a.id,'AuralWeave')).length,1);
});
test('both plugins must be enabled to generate preview',async t=>{
 const {app,a,request,base}=await fixture(t);
 app.store.setPluginAccess(a.id,'EpiWeave',false,app.store.getPluginAccess(a.id).revision);
 assert.equal((await request(base+'/import-preview','POST',{model:'mock-model'})).status,403);
 app.store.setPluginAccess(a.id,'EpiWeave',true,app.store.getPluginAccess(a.id).revision);
 app.store.setPluginAccess(a.id,'OngoingUnderstanding',false,app.store.getPluginAccess(a.id).revision);
 assert.equal((await request(base+'/import-preview','POST',{model:'mock-model'})).status,403);
});
test('re-importing unchanged evidence does not duplicate the stored claim',async t=>{
 const {app,a,b,request,base}=await fixture(t);
 const p1=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 assert.equal((await request(base+'/import-apply','POST',{
   token:p1.token,selected:[0],acknowledgedGlobalSharing:true})).data.savedCount,1);
 const p2=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 const again=await request(base+'/import-apply','POST',{
   token:p2.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(again.status,200);
 assert.equal(again.data.savedCount,0);
 assert.equal(again.data.duplicateCount,1);
 assert.equal((await find(app,b.id,'AuralWeave')).length,1);
});

test('a global knowledge change after preview invalidates stale related-claim review',async t=>{
 const {app,a,request,base}=await fixture(t);
 const preview=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 const ticket=await app.epiweaveBroker.prepare(a.id,'epiweave_record',{
   subject:'AuralWeave',predicate:'uses',object:'NewKnowledge',
   source:{kind:'manual',ref:'concurrent update'}});
 await app.epiweaveBroker.execute(a.id,ticket.ticketId,true);
 const applied=await request(base+'/import-apply','POST',{
   token:preview.token,selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(applied.status,409,'stale prior-knowledge comparison must not be committed');
 assert.equal((await find(app,a.id,'AuralWeave')).length,1);
});
test('Core records a pending review when an import commits but its response is lost',async t=>{
 const {app,a,request,base}=await fixture(t,undefined,{enableUnderstandingLifecycle:true});
 const preview=() => request(base+'/import-preview','POST',{model:'mock-model'});
 const apply=token=>request(base+'/import-apply','POST',{token,selected:[0]});
 const lifecycle='/api/groups/'+a.id+'/understanding/lifecycle';
 const broker=app.epiweaveBroker,execute=broker.execute.bind(broker);
 const originalPrepare=broker.prepare.bind(broker),writeTickets=new Set();
 broker.prepare=async(...args)=>{
  const ticket=await originalPrepare(...args);
  if(ticket.toolName==='epiweave_ingest')writeTickets.add(ticket.ticketId);
  return ticket;
 };
 let dropReply=true,executions=0;
 broker.execute=async(gid,id,confirmed)=>{
  const result=await execute(gid,id,confirmed);
  if(writeTickets.has(id)){
   executions++;
   if(dropReply){dropReply=false;throw new Error('Lost the EpiWeave response after commit');}
  }
  return result;
 };
 const initial=(await preview()).data.preview;
 const failed=await apply(initial.token);
 assert.equal(failed.status,502);
 assert.match(failed.data.error,/outcome uncertain/);
 assert.equal((await apply(initial.token)).status,404);
 const [uncertain]=(await request(lifecycle)).data.lifecycle.unresolved;
 assert.equal(uncertain.toolName,'epiweave_ingest');
 assert.equal(uncertain.status,'uncertain');
 const retry=(await preview()).data.preview;
 assert.equal((await apply(retry.token)).status,409);
 assert.equal(executions,1);
 assert.equal((await find(app,a.id,'AuralWeave')).length,1);
 const review=await request('/api/groups/'+a.id+'/understanding/effects/'+uncertain.id+'/review',
  'POST',{status:'verified_succeeded',note:'Read back the imported AuralWeave claim'});
 assert.equal(review.status,200);
 const result=await apply(retry.token);
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.savedCount,0);
 assert.equal(result.data.duplicateCount,1);
 assert.equal((await find(app,a.id,'AuralWeave')).length,1);
 const effects=(await request(lifecycle)).data.lifecycle;
 assert.equal(effects.unresolved.length,0);
 assert.equal(effects.recent[0].status,'succeeded');
 assert.match(effects.recent[0].externalActionId,/^[0-9a-f-]{36}$/);
});
test('Nori reads back an automatic import that committed before its reply was lost',async t=>{
 const {request,base,app,a,b}=await fixture(t,undefined,{enableUnderstandingLifecycle:true});
 const broker=app.epiweaveBroker,execute=broker.execute.bind(broker);
 broker.execute=async(...args)=>{
  const result=await execute(...args);
  if(result.toolName==='epiweave_ingest')throw new Error('Response lost after commit');
  return result;
 };
 const response=await request(base+'/import-auto','POST',{model:'mock-model'});
 assert.equal(response.status,200,JSON.stringify(response.data));
 assert.equal(response.data.recovered,true);
 assert.equal(response.data.savedCount,2);
 const life=await app.memory.lifecycleView(a.id);
 assert.equal(life.unresolved.length,0);
 assert.equal(life.recent[0].status,'succeeded');
 assert.equal(await broker.readImportReceipt(b.id,life.recent[0].externalActionId),null);
});
test('Pending automatic import is verified on the next action when readback becomes available',async t=>{
 const {request,base,app,a}=await fixture(t,undefined,{enableUnderstandingLifecycle:true});
 const broker=app.epiweaveBroker,execute=broker.execute.bind(broker),read=broker.readImportReceipt.bind(broker);
 let loseReply=true,readbackOnline=false;
 broker.execute=async(...args)=>{
  const result=await execute(...args);
  if(loseReply&&result.toolName==='epiweave_ingest'){loseReply=false;throw new Error('Response lost after commit');}
  return result;
 };
 broker.readImportReceipt=(...args)=>{
  if(!readbackOnline)throw new Error('Readback unavailable');
  return read(...args);
 };
 assert.equal((await request(base+'/import-auto','POST',{model:'mock-model'})).status,502);
 const pending=(await app.memory.lifecycleView(a.id)).unresolved[0];
 assert.match(pending.externalActionId,/^[a-f0-9-]{36}$/);
 await broker.close();
 readbackOnline=true;
 const next=await request(base+'/import-auto','POST',{model:'mock-model'});
 assert.equal(next.status,200,JSON.stringify(next.data));
 assert.equal(next.data.savedCount,0);
 assert.equal(next.data.duplicateCount,2);
 const checked=await app.memory.lifecycleView(a.id);
 assert.equal(checked.unresolved.length,0);
 assert.match(checked.recent.find(effect=>effect.id===pending.id).resolution,/read back by Nori/);
});
test('Unattended import tolerates another Group appending knowledge but honors a store reset',async t=>{
 const {request,base,app,a,b}=await fixture(t,undefined,{enableUnderstandingLifecycle:true});
 const broker=app.epiweaveBroker,prepare=broker.prepare.bind(broker),execute=broker.execute.bind(broker);
 const unrelated=await prepare(b.id,'epiweave_record',{
  subject:'Mixer',predicate:'uses',object:'Line input',source:{kind:'manual',ref:'another Group'}});
 let resetNext=false;
 broker.prepare=async(...args)=>{
  const ticket=await prepare(...args);
  if(ticket.toolName==='epiweave_ingest'){
   if(resetNext){
    const stats=await prepare(b.id,'epiweave_stats',{});
    const result=await execute(b.id,stats.ticketId,true);
    const db=new KnowledgeStore(result.result.structuredContent.result.database);
    try{db.reset();}finally{db.close();}
   }else{
    assert.equal((await execute(b.id,unrelated.ticketId,true)).success,true);
   }
  }
  return ticket;
 };
 const result=await request(base+'/import-auto','POST',{model:'mock-model'});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.savedCount,2);
 assert.equal((await find(app,a.id,'Mixer')).length,1);
 resetNext=true;
 assert.equal((await request(base+'/import-auto','POST',{model:'mock-model'})).status,409);
 assert.deepEqual(await find(app,a.id,'AuralWeave'),[]);
 assert.equal((await app.memory.lifecycleView(a.id)).unresolved.length,0);
});
test('a global write between preview validation and ingest leaves the selected claims untouched',async t=>{
 const {app,a,b,request,base}=await fixture(t,undefined,{enableUnderstandingLifecycle:true});
 const preview=(await request(base+'/import-preview','POST',{model:'mock-model'})).data.preview;
 const broker=app.epiweaveBroker,execute=broker.execute.bind(broker);
 const concurrent=await broker.prepare(b.id,'epiweave_record',{
  subject:'Mixer',predicate:'uses',object:'Line input',source:{kind:'manual',ref:'operator note'}});
 const prepare=broker.prepare.bind(broker);
 broker.prepare=async(...args)=>{
  const ticket=await prepare(...args);
  if(ticket.toolName==='epiweave_ingest'){
   const updated=await execute(b.id,concurrent.ticketId,true);
   assert.equal(updated.success,true);
  }
  return ticket;
 };
 const result=await request(base+'/import-apply','POST',{token:preview.token,selected:[0]});
 assert.equal(result.status,409,JSON.stringify(result.data));
 assert.deepEqual(await find(app,a.id,'AuralWeave'),[]);
 assert.equal((await find(app,a.id,'Mixer')).length,1);
 const effects=(await request('/api/groups/'+a.id+'/understanding/lifecycle')).data.lifecycle;
 assert.equal(effects.unresolved.length,0);
 assert.equal(effects.recent[0].status,'blocked');
});
test('preview visibly warns about novel English terms not found in the cited source',async t=>{
 const {request,base}=await fixture(t,[{
  sourceIndex:0,subject:'RNNoise',predicate:'isUsedAs',
  object:'microwave_noise_reduction_filter_in_project_AuralWeave'
 }]);
 const response=await request(base+'/import-preview','POST',{model:'mock-model'});
 assert.equal(response.status,200);
 assert.ok(response.data.preview.claims[0].groundingWarnings.includes('microwave'));
 assert.equal(response.data.preview.claims[0].verification,'reported');
});