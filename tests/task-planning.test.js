import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-plan-'));
async function fixture(chat){
  const dir=tmp(),calls=[];
  const backend={
    base:'fake://model',
    async models(){return[{id:'mock-planner',name:'Mock Planner'}]},
    async chat(opts){calls.push(opts);return chat(opts)}
  };
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:backend});
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  const req=async(method,url,data)=>{
    const response=await fetch(base+url,{method,headers:{'content-type':'application/json'},
      ...(data!==undefined?{body:JSON.stringify(data)}:{})});
    return{code:response.status,body:await response.json()};
  };
  return{dir,app,calls,req,async close(){
    await new Promise(resolve=>app.server.close(resolve));
    await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  }};
}
test('AI Task planner requires explicit single-use confirmation, never executes tools, and preserves verified steps',async()=>{
 const c=await fixture(async()=>JSON.stringify({steps:[
   'Analyze scope','Write tests','Write tests','Verify output'
 ],rationale:'Review the scope first',risks:['Network side effects require approval']}));
 try{
   const g=c.app.store.createGroup('Planner A'),other=c.app.store.createGroup('Planner B');
   const task=c.app.durable.create(g.id,{goal:'Build a portable application',steps:[
     {title:'Analyze scope',status:'verified'},{title:'Prepare environment',status:'in_progress'}
   ]});
   const url='/api/groups/'+g.id+'/tasks/'+task.id;
   const preview=await c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'mock-planner'});
   assert.equal(preview.code,200,JSON.stringify(preview.body));
   assert.deepEqual(preview.body.proposal.steps,['Write tests','Verify output']);
   assert.equal(c.calls.length,1);
   assert.equal(c.calls[0].tools,undefined,'Planning must not expose Tool Calling');
   assert.equal(c.app.durable.get(g.id,task.id).revision,0,'Preview must be read-only');
   assert.equal(c.app.durable.get(g.id,task.id).actions.length,0);
   const token=preview.body.proposal.token;
   const foreign=await c.req('POST','/api/groups/'+other.id+'/tasks/'+task.id+'/plan-apply',{
     token,expectedRevision:0,steps:['Wrong group'],confirmed:true});
   assert.equal(foreign.code,404);
   const refused=await c.req('POST',url+'/plan-apply',{
     token,expectedRevision:0,steps:['Write tests'],confirmed:false});
   assert.equal(refused.code,400);
   const applied=await c.req('POST',url+'/plan-apply',{
     token,expectedRevision:0,steps:['Write tests','Verify output','Write tests'],confirmed:true});
   assert.equal(applied.code,200,JSON.stringify(applied.body));
   assert.deepEqual(applied.body.task.steps.map(s=>s.status),
     ['verified','in_progress','pending','pending']);
   assert.equal(applied.body.task.lastPlanning.model,'mock-planner');
   assert.equal(applied.body.task.lastPlanning.addedSteps,2);
   assert.equal(applied.body.task.actions.length,0);
   const replay=await c.req('POST',url+'/plan-apply',{
     token,expectedRevision:0,steps:['Unexpected'],confirmed:true});
   assert.equal(replay.code,409,'Preview token must be single-use');
   assert.equal(c.app.durable.get(g.id,task.id).steps.length,4);
 }finally{await c.close()}
});
test('Task planner rejects stale revisions, invalid model output and running tasks without mutating progress',async()=>{
 let response=JSON.stringify({steps:['Draft one new step']});
 const c=await fixture(async()=>response);
 try{
   const g=c.app.store.createGroup('Planner guard'),s=c.app.store.createSession(g.id,'Main','mock-planner');
   const task=c.app.durable.create(g.id,{goal:'Safe next steps'});
   const url='/api/groups/'+g.id+'/tasks/'+task.id;
   let r=await c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'fake-model'});
   assert.equal(r.code,400,'Model must be available');
   response='not JSON';
   r=await c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'mock-planner'});
   assert.equal(r.code,502);assert.equal(c.app.durable.get(g.id,task.id).revision,0);
   response=JSON.stringify({steps:[{title:'Unexpected object',status:'verified'}]});
   r=await c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'mock-planner'});
   assert.equal(r.code,502,'Model output cannot specify completion');
   response=JSON.stringify({steps:['Draft one new step']});
   r=await c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'mock-planner'});
   assert.equal(r.code,200);
   const token=r.body.proposal.token;
   c.app.durable.update(g.id,task.id,{expectedRevision:0,summary:'Updated concurrently'});
   r=await c.req('POST',url+'/plan-apply',{token,expectedRevision:0,steps:['Draft one new step'],confirmed:true});
   assert.equal(r.code,409);
   assert.equal(c.app.durable.get(g.id,task.id).steps.length,0);
   const run=c.app.durable.startTurn(g.id,task.id,s.id);
   r=await c.req('POST',url+'/plan-preview',{expectedRevision:run.task.revision,model:'mock-planner'});
   assert.equal(r.code,409,'Running tasks cannot be planned');
   c.app.durable.finishTurn(g.id,task.id,run.runId);
   const resume=c.app.durable.get(g.id,task.id);
   r=await c.req('POST',url+'/plan-preview',{expectedRevision:resume.revision,model:'mock-planner'});
   assert.equal(r.code,200);
   assert.equal(c.app.durable.get(g.id,task.id).status,'paused');
 }finally{await c.close()}
});
test('An active model plan blocks group deletion until generation completes',async()=>{
 let release;
 const waiting=new Promise(resolve=>release=resolve);
 let entered;
 const started=new Promise(resolve=>entered=resolve);
 const c=await fixture(async()=>{entered();await waiting;return JSON.stringify({steps:['Safe next step']})});
 try{
   const group=c.app.store.createGroup('Do not delete during plan');
   const task=c.app.durable.create(group.id,{goal:'Plan safely'});
   const url='/api/groups/'+group.id+'/tasks/'+task.id;
   const pending=c.req('POST',url+'/plan-preview',{expectedRevision:0,model:'mock-planner'});
   await started;
   const denied=await c.req('DELETE','/api/groups/'+group.id,{permanent:true,confirmName:group.name});
   assert.equal(denied.code,409);
   release();
   const preview=await pending;
   assert.equal(preview.code,200);
 }finally{release?.();await c.close()}
});
