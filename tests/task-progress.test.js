import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createApp} from '../src/server.js';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-progress-'));
const setup=()=>{
  const dir=temp(),store=createStore(path.join(dir,'Data'));
  const a=store.createGroup('Evidence Group'),b=store.createGroup('Other Group');
  const s=store.createSession(a.id,'Evidence Session','mock');
  const tasks=createDurableTasks({store});
  return{dir,store,a,b,s,tasks,close:()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})};
};

test('Evidence-backed step progress is operator-confirmed, journaled, persisted, and preserves evidence on harmless edits',()=>{
 const f=setup();
 try{
   const task=f.tasks.create(f.a.id,{goal:'Build and verify a module',steps:['Write code','Run tests','Publish']});
   const turn=f.tasks.startTurn(f.a.id,task.id,f.s.id);
   const action=f.tasks.beforeAction(f.a.id,task.id,turn.runId,{pluginId:'LocalComputer',toolName:'run_tests',args:{script:'test'},risk:'read-only'});
   f.tasks.actionState(f.a.id,task.id,turn.runId,action.id,'dispatching');
   f.tasks.actionState(f.a.id,task.id,turn.runId,action.id,'succeeded');
   f.tasks.finishTurn(f.a.id,task.id,turn.runId);
   let current=f.tasks.get(f.a.id,task.id);
   assert.equal(f.tasks.progress(f.a.id,task.id).verifiedWithAttestation,0);
   const done=f.tasks.recordProgress(f.a.id,task.id,{expectedRevision:current.revision,
     stepId:2,status:'verified',note:'Operator reviewed the real passing test report in the actual terminal',
     actionIds:[action.id],confirmed:true});
   assert.equal(done.steps[1].status,'verified');
   assert.equal(done.steps[1].verification.kind,'operator_attestation');
   assert.deepEqual(done.steps[1].verification.actionIds,[action.id]);
   assert.equal(done.progressEvents.length,1);
   assert.equal(done.progressEvents[0].source,'operator_confirmation');
   assert.equal(f.tasks.progress(f.a.id,task.id).verifiedWithAttestation,1);
   assert.equal(f.tasks.progress(f.a.id,task.id).legacyVerifiedWithoutAttestation,0);
   const edit=f.tasks.update(f.a.id,task.id,{expectedRevision:done.revision,
     summary:'Observed pass and still need packaging',
     steps:[{title:'Write code',status:'pending'},{title:'Run tests',status:'verified'},{title:'Publish',status:'pending'}]});
   assert.equal(edit.steps[1].verification.eventId,done.steps[1].verification.eventId,
     'Task UI save must preserve operator verification evidence');
   const restarted=createDurableTasks({store:createStore(f.store.baseDir)});
   assert.equal(restarted.get(f.a.id,task.id).steps[1].verification.kind,'operator_attestation');
   assert.equal(restarted.progress(f.a.id,task.id).verifiedWithAttestation,1);
   assert.equal(restarted.get(f.a.id,task.id).progressEvents.length,1);
   const changed=restarted.update(f.a.id,task.id,{expectedRevision:edit.revision,
     steps:[{title:'Write code',status:'pending'},{title:'Run extended tests',status:'verified'},{title:'Publish',status:'pending'}]});
   assert.equal(changed.steps[1].verification,undefined,
     'Renaming the verified step invalidates evidence association');
   assert.equal(restarted.progress(f.a.id,task.id).legacyVerifiedWithoutAttestation,1);
 }finally{f.close()}
});

test('Operator step progress rejects false confirmations, unsupported evidence, stale/unsafe Task state and cross-group access',()=>{
 const f=setup();
 try{
   const t=f.tasks.create(f.a.id,{goal:'Verify without trusting the model',steps:['First','Second']});
   const input={expectedRevision:t.revision,stepId:1,status:'verified',
     note:'Operator checked the result against the expected output',confirmed:true};
   assert.throws(()=>f.tasks.recordProgress(f.b.id,t.id,input),e=>e.status===404);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,confirmed:false}),e=>e.status===400);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,note:'Looks okay'}),e=>e.status===400);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,actionIds:[cryptoId()]}),e=>e.status===400);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,stepId:9}),e=>e.status===404);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,expectedRevision:999}),e=>e.status===409);
   assert.equal(f.tasks.get(f.a.id,t.id).revision,0);
   const run=f.tasks.startTurn(f.a.id,t.id,f.s.id);
   assert.throws(()=>f.tasks.recordProgress(f.a.id,t.id,{...input,expectedRevision:run.task.revision}),e=>e.status===409);
   const action=f.tasks.beforeAction(f.a.id,t.id,run.runId,{pluginId:'CreativeApps',toolName:'create_object',args:{n:1},risk:'write'});
   f.tasks.actionState(f.a.id,t.id,run.runId,action.id,'dispatching');
   const recovered=createDurableTasks({store:createStore(f.store.baseDir)});
   const uncertain=recovered.get(f.a.id,t.id);
   assert.equal(uncertain.status,'needs_review');
   assert.throws(()=>recovered.recordProgress(f.a.id,t.id,{...input,expectedRevision:uncertain.revision}),e=>e.status===409);
 }finally{f.close()}
});

test('Legacy manually marked verified steps are counted separately, never mistaken for evidence-attested',()=>{
 const f=setup();
 try{
   const t=f.tasks.create(f.a.id,{goal:'Import historic task status',
     steps:[{title:'Old manually verified step',status:'verified'},'New step']});
   const progress=f.tasks.progress(f.a.id,t.id);
   assert.equal(progress.verified,1);
   assert.equal(progress.verifiedWithAttestation,0);
   assert.equal(progress.legacyVerifiedWithoutAttestation,1);
   const x=f.tasks.recordProgress(f.a.id,t.id,{expectedRevision:t.revision,stepId:2,
     status:'in_progress',note:'Waiting for confirmed tests',confirmed:true});
   assert.equal(f.tasks.progress(f.a.id,t.id).inProgress,1);
   assert.equal(x.progressEvents[0].source,'operator_confirmation');
 }finally{f.close()}
});

test('Legacy verified step can be upgraded with an operator attestation; untrusted payload cannot forge proof',()=>{
 const f=setup();
 try{
   const t=f.tasks.create(f.a.id,{goal:'Attest legacy data',steps:[{title:'Old verified',status:'verified'}]});
   const current=f.tasks.get(f.a.id,t.id);
   const forged=f.tasks.update(f.a.id,t.id,{expectedRevision:current.revision,
     steps:[{title:'Old verified',status:'verified',
       verification:{kind:'operator_attestation',evidenceNote:'FAKE',verifiedAt:'now'}}]});
   assert.equal(forged.steps[0].verification,undefined,'A PATCH payload cannot forge evidence metadata');
   const certified=f.tasks.recordProgress(f.a.id,t.id,{expectedRevision:forged.revision,
     stepId:1,status:'verified',note:'Operator inspected the previously completed artifact and verified the state',
     confirmed:true});
   assert.equal(certified.steps[0].verification.kind,'operator_attestation');
   assert.equal(certified.progressEvents[0].fromStatus,'verified');
   assert.equal(certified.progressEvents[0].toStatus,'verified');
   assert.equal(f.tasks.progress(f.a.id,t.id).legacyVerifiedWithoutAttestation,0);
 }finally{f.close()}
});

test('Task progress REST API uses the same Group and revision gates',async()=>{
 const dir=temp();
 const fake={base:'fake://',async models(){return[]},async chat(){return '{}'}};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:fake});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(method,url,data)=>{
   const res=await fetch(base+url,{method,headers:{'content-type':'application/json'},
     ...(data?{body:JSON.stringify(data)}:{})});
   return{code:res.status,body:await res.json()};
 };
 try{
   const group=app.store.createGroup('HTTP Evidence Group');
   const other=app.store.createGroup('Unrelated Group');
   const task=app.durable.create(group.id,{goal:'Record proof per group',steps:['Verify output']});
   const url='/api/groups/'+group.id+'/tasks/'+task.id+'/progress';
   let r=await req('GET',url);
   assert.equal(r.code,200);assert.equal(r.body.progress.total,1);
   r=await req('POST',url,{expectedRevision:0,stepId:1,status:'verified',
     note:'Operator checked actual output against expected requirements',confirmed:true});
   assert.equal(r.code,200);assert.equal(r.body.task.steps[0].verification.kind,'operator_attestation');
   r=await req('GET',url);
   assert.equal(r.body.progress.verifiedWithAttestation,1);
   r=await req('GET','/api/groups/'+other.id+'/tasks/'+task.id+'/progress');
   assert.equal(r.code,404);
   r=await req('POST',url,{expectedRevision:0,stepId:1,status:'blocked',confirmed:true});
   assert.equal(r.code,409);
 }finally{
   await new Promise(resolve=>app.server.close(resolve));
   await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
   fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
 }
});

function cryptoId(){return '00000000-0000-4000-8000-000000000001'}
