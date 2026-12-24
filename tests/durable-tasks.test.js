import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createApp} from '../src/server.js';
import {runAgentTurn} from '../src/core/agent.js';
import {createPluginRegistry} from '../src/core/plugins.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-durable-'));
const setup=()=>{
 const dir=temp(),store=createStore(path.join(dir,'Data'));
 const a=store.createGroup('Alpha'),b=store.createGroup('Beta');
 const s1=store.createSession(a.id,'Session 1','test'),s2=store.createSession(a.id,'Session 2','test');
 const tasks=createDurableTasks({store});
 return{dir,store,tasks,a,b,s1,s2,cleanup:()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})};
};
const fakeTool=(name,args)=>({function:{name,arguments:args}});
test('Durable Tasks: SessionGroup isolation, revisions, manual steps and Session ownership',()=>{
 const c=setup();
 try{
  const t=c.tasks.create(c.a.id,{goal:'Build a useful portable program',sessionId:c.s1.id,
    steps:['Analyze requirements','Write source','Test behavior']});
  assert.equal(t.status,'planned');assert.equal(t.steps.length,3);
  assert.deepEqual(c.tasks.list(c.b.id),[]);
  assert.throws(()=>c.tasks.get(c.b.id,t.id),e=>e.status===404);
  assert.throws(()=>c.tasks.startTurn(c.b.id,t.id,c.s1.id),e=>e.status===404);
  const first=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
  assert.equal(first.task.status,'running');
  c.tasks.finishTurn(c.a.id,t.id,first.runId,{result:'success',answer:'First verified analysis'});
  const paused=c.tasks.get(c.a.id,t.id);
  assert.equal(paused.status,'paused');
  assert.equal(paused.lastAnswer,'First verified analysis');
  const edit=c.tasks.update(c.a.id,t.id,{expectedRevision:paused.revision,
    summary:'Analysis complete; next step is source',steps:[
      {title:'Analyze requirements',status:'verified'},'Write source','Test behavior']});
  assert.equal(edit.steps[0].status,'verified');
  assert.throws(()=>c.tasks.update(c.a.id,t.id,{expectedRevision:paused.revision,summary:'stale'}),e=>e.status===409);
  assert.throws(()=>c.tasks.startTurn(c.a.id,t.id,c.s2.id),e=>e.status===409);
  const second=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
  assert.equal(second.task.runningSessionId,c.s1.id);
  assert.throws(()=>c.tasks.startTurn(c.a.id,t.id,c.s2.id),e=>e.status===409);
  c.tasks.finishTurn(c.a.id,t.id,second.runId,{result:'success',answer:'Second verified stage'});
  assert.equal(c.tasks.get(c.a.id,t.id).originSessionId,c.s1.id);
 }finally{c.cleanup()}
});
test('Write-ahead Tool Action journal contains only hashes and no secrets, and actions are one-way',()=>{
 const c=setup();
 try{
   const t=c.tasks.create(c.a.id,{goal:'Safely operate a tool'});
   const {runId}=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const a=c.tasks.beforeAction(c.a.id,t.id,runId,{
     pluginId:'LocalComputer',toolName:'write_file',args:{password:'SECRET_NEVER_PERSIST',path:'T:/out.txt'}
   });
   assert.match(a.argsSha256,/^[0-9a-f]{64}$/);
   const file=path.join(c.store.baseDir,'SessionGroups',c.a.id,'Tasks',t.id,'task.json');
   assert(!fs.readFileSync(file,'utf8').includes('SECRET_NEVER_PERSIST'));
   c.tasks.actionState(c.a.id,t.id,runId,a.id,'dispatching');
   c.tasks.actionState(c.a.id,t.id,runId,a.id,'succeeded',{externalActionId:'result-123'});
   assert.throws(()=>c.tasks.actionState(c.a.id,t.id,runId,a.id,'dispatching'),e=>e.status===409);
   c.tasks.finishTurn(c.a.id,t.id,runId,{result:'success'});
   const result=c.tasks.get(c.a.id,t.id);
   assert.equal(result.actions[0].status,'succeeded');
   assert.equal(result.status,'paused');
 }finally{c.cleanup()}
});
test('Existing Tasks can log more than 500 Tool actions and still reject a duplicate write',()=>{
 const c=setup();
 try{
   const task=c.tasks.create(c.a.id,{goal:'Continue a Task with a long Tool history'});
   const {runId}=c.tasks.startTurn(c.a.id,task.id,c.s1.id);
   const call={pluginId:'LocalComputer',toolName:'write_file',args:{path:'fixture.txt'},risk:'file-write'};
   const prior=c.tasks.beforeAction(c.a.id,task.id,runId,call);
   c.tasks.actionState(c.a.id,task.id,runId,prior.id,'dispatching');
   c.tasks.actionState(c.a.id,task.id,runId,prior.id,'succeeded');
   const fixture=c.tasks.get(c.a.id,task.id);
   for(let index=1;index<500;index++){
     fixture.actions.push({...fixture.actions[0],id:crypto.randomUUID(),toolName:'read_text_file',risk:'read-only'});
   }
   const filename=path.join(c.store.baseDir,'SessionGroups',c.a.id,'Tasks',task.id,'task.json');
   fs.writeFileSync(filename,JSON.stringify(fixture));
   assert.throws(()=>c.tasks.beforeAction(c.a.id,task.id,runId,call),/already succeeded/);
   const next=c.tasks.beforeAction(c.a.id,task.id,runId,{...call,args:{path:'remaining.txt'}});
   c.tasks.actionState(c.a.id,task.id,runId,next.id,'dispatching');
   c.tasks.actionState(c.a.id,task.id,runId,next.id,'succeeded');
   c.tasks.finishTurn(c.a.id,task.id,runId,{result:'success'});
   const latest=c.tasks.get(c.a.id,task.id);
   assert.equal(latest.actions.length,501);
   assert.equal(latest.actions.at(-1).status,'succeeded');
 }finally{c.cleanup()}
});
test('Crash after external tool dispatch is uncertain and blocks new turns until evidence-based reconciliation',()=>{
 const c=setup();
 try{
   const t=c.tasks.create(c.a.id,{goal:'Do not duplicate an external transaction'});
   const {runId}=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const a=c.tasks.beforeAction(c.a.id,t.id,runId,{pluginId:'CreativeApps',toolName:'create_item',args:{id:4}});
   c.tasks.actionState(c.a.id,t.id,runId,a.id,'dispatching');
   const restartedStore=createStore(c.store.baseDir);
   const recovered=createDurableTasks({store:restartedStore});
   const item=recovered.get(c.a.id,t.id);
   assert.equal(item.status,'needs_review');
   assert.equal(item.actions[0].status,'uncertain');
   assert.throws(()=>recovered.startTurn(c.a.id,t.id,c.s2.id),e=>e.status===409);
   assert.throws(()=>recovered.update(c.a.id,t.id,{expectedRevision:item.revision,status:'completed'}),e=>e.status===409);
   assert.throws(()=>recovered.reconcile(c.a.id,t.id,{expectedRevision:item.revision,actionId:a.id,
     outcome:'verified_succeeded',note:'short'}),e=>e.status===400);
   const reviewed=recovered.reconcile(c.a.id,t.id,{expectedRevision:item.revision,actionId:a.id,
     outcome:'verified_succeeded',note:'Verified external object exists and compared stable external ID'});
   assert.equal(reviewed.status,'paused');assert.equal(reviewed.actions[0].status,'succeeded');
   const next=recovered.startTurn(c.a.id,t.id,c.s1.id);
   assert.equal(next.task.runningSessionId,c.s1.id);
   recovered.finishTurn(c.a.id,t.id,next.runId,{result:'success'});
 }finally{c.cleanup()}
});
test('Dismissal clears only the selected review and retains the unknown outcome without replay',()=>{
 const c=setup();
 try{
   const task=c.tasks.create(c.a.id,{goal:'Review effects without repeating them'});
   const {runId}=c.tasks.startTurn(c.a.id,task.id,c.s1.id);
   const call={pluginId:'WebAccess',toolName:'web_browser_click',args:{selector:'.original'},risk:'website-interaction'};
   const first=c.tasks.beforeAction(c.a.id,task.id,runId,call);
   const second=c.tasks.beforeAction(c.a.id,task.id,runId,{...call,args:{selector:'.another'}});
   c.tasks.actionState(c.a.id,task.id,runId,first.id,'dispatching');
   c.tasks.actionState(c.a.id,task.id,runId,second.id,'dispatching');
   const inFlight=c.tasks.actionState(c.a.id,task.id,runId,first.id,'uncertain');
   const dismiss=actionId=>({actionId,outcome:'dismissed'});

   assert.throws(()=>c.tasks.reconcile(c.a.id,task.id,{...dismiss(first.id),expectedRevision:inFlight.revision}),
     e=>e.status===409);
   const recovered=createDurableTasks({store:createStore(c.store.baseDir)});
   const before=recovered.get(c.a.id,task.id);
   const partial=recovered.reconcile(c.a.id,task.id,{...dismiss(first.id),expectedRevision:before.revision});
   assert.equal(partial.status,'needs_review');
   assert.equal(recovered.list(c.a.id)[0].unresolved,1);
   assert.deepEqual(partial.actions.map(action=>action.status),['dismissed','uncertain']);
   assert.equal(partial.actions[0].id,first.id);
   assert.equal(partial.actions[0].reconciliation.outcome,'dismissed');
   assert.equal(partial.actions[0].reconciliation.note,null);
   assert.throws(()=>recovered.reconcile(c.a.id,task.id,{...dismiss(second.id),expectedRevision:before.revision}),
     e=>e.status===409);
   const final=recovered.reconcile(c.a.id,task.id,{...dismiss(second.id),expectedRevision:partial.revision});
   assert.equal(final.status,'paused');
   assert.equal(final.checkpoint.status,'paused');
   assert.equal(recovered.list(c.a.id)[0].unresolved,0);

   const restarted=createDurableTasks({store:createStore(c.store.baseDir)});
   assert.equal(restarted.get(c.a.id,task.id).actions[0].status,'dismissed');
   const next=restarted.startTurn(c.a.id,task.id,c.s1.id);
   assert.throws(()=>restarted.beforeAction(c.a.id,task.id,next.runId,call),/user dismissed review/);
   assert.equal(restarted.get(c.a.id,task.id).actions.length,2);
   restarted.finishTurn(c.a.id,task.id,next.runId,{result:'success'});
 }finally{c.cleanup()}
});
test('Crash while awaiting approval never reuses old approval or invokes the tool',()=>{
 const c=setup();
 try{
   const t=c.tasks.create(c.a.id,{goal:'Approval safety'});
   const {runId}=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const a=c.tasks.beforeAction(c.a.id,t.id,runId,{pluginId:'WebAccess',toolName:'web_download',args:{url:'https://example.com'}});
   const recovered=createDurableTasks({store:createStore(c.store.baseDir)});
   const after=recovered.get(c.a.id,t.id);
   assert.equal(after.status,'paused');
   assert.equal(after.actions[0].status,'blocked');
   assert.equal(after.actions[0].id,a.id);
 }finally{c.cleanup()}
});
test('Model-driven tool attempt cannot execute without a successful write-ahead journal',async()=>{
 const c=setup();
 try{
   const responses=[
     fakeTool('nori_find_plugins',{query:'Local Computer'}),
     fakeTool('nori_read_skill',{pluginId:'LocalComputer'}),
     fakeTool('nori_find_tools',{pluginId:'LocalComputer',query:'mock_write'}),
     fakeTool('nori_use_tool',{pluginId:'LocalComputer',name:'mock_write',arguments:{secret:'TOP_SECRET'}})
   ];
   let prepared=0,executed=0,journalBefore=0;
   const tool={name:'mock_write',description:'mock_write local file operation',
     inputSchema:{type:'object',properties:{secret:{type:'string'}},required:['secret']}};
   const broker={
     tools:async()=>[tool],
     prepare:async()=>{prepared++;return{ticketId:'ticket',plugin:'Local Computer',
       toolName:'mock_write',permission:'allow',requiresConfirmation:false,risk:'filesystem-write'}},
     execute:async()=>{executed++;return{success:true,actionId:'external-action-1',
       toolName:'mock_write',result:{ok:true}}}
   };
   const model={async chat({messages}){const n=messages.filter(x=>x.role==='tool').length;
     return{role:'assistant',content:n<responses.length?'':'finished',tool_calls:n<responses.length?[responses[n]]:[]};
   }};
   const run=async journal=>runAgentTurn({
     modelBackend:model,model:'fake',messages:[{role:'user',content:'Write a file'}],
     registry:createPluginRegistry(path.join(root,'Plugins')),broker,groupId:c.a.id,
     isPluginEnabled:p=>p.id==='LocalComputer',toolJournal:journal
   });
   const t=c.tasks.create(c.a.id,{goal:'Write file carefully'});
   const {runId}=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const durableJournal={
     beforeAction:args=>{journalBefore++;return c.tasks.beforeAction(c.a.id,t.id,runId,args)},
     actionState:(id,status,details)=>c.tasks.actionState(c.a.id,t.id,runId,id,status,details)
   };
   await run(durableJournal);
   assert.equal(prepared,1);assert.equal(executed,1);assert.equal(journalBefore,1);
   assert.equal(c.tasks.get(c.a.id,t.id).actions[0].status,'succeeded');
   const bad=await run({beforeAction:()=>{throw Error('Disk write failed')},
     actionState:()=>{throw Error('unreachable')}});
   assert.equal(executed,1,'No tool dispatched after the ledger write failed');
   assert(bad.trace.some(x=>x.status==='blocked'));
 }finally{c.cleanup()}
});
test('Durable Task Core REST API persists through restart and rejects cross-group access',async()=>{
 const dir=temp();
 const backend={base:'fake://',async models(){return[]},async chat(){return 'okay'}};
 let app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:backend});
 const start=async()=>{
   await listenFetchSafe(app.server);
   return 'http://127.0.0.1:'+app.server.address().port;
 };
 let base=await start();
 const req=async(method,url,data)=>{
   const response=await fetch(base+url,{method,headers:{'content-type':'application/json'},
     ...(data?{body:JSON.stringify(data)}:{})});
   return{code:response.status,body:await response.json()};
 };
 try{
   const g=app.store.createGroup('Task Group'),other=app.store.createGroup('Different Group');
   const s=app.store.createSession(g.id,'First','test');
   const tasksUrl='/api/groups/'+g.id+'/tasks';
   const unbound=await req('POST',tasksUrl,{goal:'Unbound work is not allowed'});
   assert.equal(unbound.code,400);
   const created=await req('POST',tasksUrl,{goal:'Build a modular application',sessionId:s.id,steps:['Design','Test']});
   assert.equal(created.code,201);
   const tid=created.body.task.id;
   const unscopedList=await req('GET',tasksUrl);
   assert.equal(unscopedList.code,400);
   const listed=await req('GET',tasksUrl+'?sessionId='+s.id);
   assert.equal(listed.body.tasks.length,1);
   const foreign=await req('GET','/api/groups/'+other.id+'/tasks/'+tid);
   assert.equal(foreign.code,404);
   const changed=await req('PATCH',tasksUrl+'/'+tid,{
     expectedRevision:0,summary:'A useful verified summary',steps:['Design','Test','Release']});
   assert.equal(changed.code,200);
   await new Promise(resolve=>app.server.close(resolve));
   await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
   app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:backend});base=await start();
   const persisted=await req('GET',tasksUrl+'/'+tid);
   assert.equal(persisted.body.task.summary,'A useful verified summary');
   const oldRevision=await req('PATCH',tasksUrl+'/'+tid,{expectedRevision:0,summary:'Wrong'});
   assert.equal(oldRevision.code,409);
 }finally{
   await new Promise(resolve=>app.server.close(resolve));
   await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
   fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
 }
});
test('Duplicate side-effect executions are blocked across turns, but repeated read-only calls remain possible',()=>{
 const c=setup();
 try{
   const t=c.tasks.create(c.a.id,{goal:'Idempotent write and repeatable reads'});
   const run1=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const data={pluginId:'LocalComputer',toolName:'write_file',args:{path:'T:/demo.txt',content:'hello'},risk:'filesystem-write'};
   const action=c.tasks.beforeAction(c.a.id,t.id,run1.runId,data);
   c.tasks.actionState(c.a.id,t.id,run1.runId,action.id,'dispatching');
   c.tasks.actionState(c.a.id,t.id,run1.runId,action.id,'succeeded');
   c.tasks.finishTurn(c.a.id,t.id,run1.runId,{result:'success'});
   const run2=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   assert.throws(()=>c.tasks.beforeAction(c.a.id,t.id,run2.runId,data),e=>e.status===409);
   const read={pluginId:'WebAccess',toolName:'web_read',args:{url:'https://example.com'},risk:'read-only'};
   const first=c.tasks.beforeAction(c.a.id,t.id,run2.runId,read);
   c.tasks.actionState(c.a.id,t.id,run2.runId,first.id,'dispatching');
   c.tasks.actionState(c.a.id,t.id,run2.runId,first.id,'succeeded');
   assert.doesNotThrow(()=>c.tasks.beforeAction(c.a.id,t.id,run2.runId,read));
   c.tasks.finishTurn(c.a.id,t.id,run2.runId,{result:'success'});
 }finally{c.cleanup()}
});
test('Task-bound live HTTP Chat persists context and rejects a different Session',async()=>{
 const dir=temp(),seen=[];
 const backend={
   base:'fake://',
   async models(){return[{id:'fake-model',name:'Fake Model'}]},
   async chat({messages}){
     seen.push(messages.map(m=>m.content).join('\n'));
     return 'Verified turn '+seen.length;
   }
 };
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(method,url,data)=>{
   const response=await fetch(base+url,{method,headers:{'content-type':'application/json'},
     ...(data?{body:JSON.stringify(data)}:{})});
   return{code:response.status,body:await response.text()};
 };
 try{
   const group=app.store.createGroup('Continuity');
   const one=app.store.createSession(group.id,'Session A','fake-model');
   const two=app.store.createSession(group.id,'Session B','fake-model');
   const task=app.durable.create(group.id,{goal:'Develop a real program',sessionId:one.id,steps:['Read requirements','Test module']});
   assert.equal(app.durable.get(group.id,task.id).status,'planned');
   assert.equal(seen.length,0,'Creating Task must not start an agent');
   const url=s=>'/api/groups/'+group.id+'/sessions/'+s+'/chat';
   const first=await req('POST',url(one.id),{taskId:task.id,content:'Analyze first phase',model:'fake-model',useTools:false});
   assert.equal(first.code,200);assert.match(first.body,/event: done/);
   assert.match(seen[0],/Develop a real program/);
   let paused=app.durable.get(group.id,task.id);
   assert.equal(paused.status,'paused');
   const amended=app.durable.update(group.id,task.id,{expectedRevision:paused.revision,summary:'First phase verified'});
   const wrongSession=await req('POST',url(two.id),{taskId:task.id,content:'Continue with the next phase',model:'fake-model',useTools:false});
   assert.equal(wrongSession.code,409);
   const second=await req('POST',url(one.id),{taskId:task.id,content:'Continue with the next phase',model:'fake-model',useTools:false});
   assert.equal(second.code,200);
   assert.match(seen[1],/First phase verified/);
   assert.match(seen[1],/Verified turn 1/);
   paused=app.durable.get(group.id,task.id);
   assert.equal(paused.status,'paused');
   assert.match(paused.lastAnswer,/Verified turn 2/);
   assert.equal(app.store.messages(group.id,one.id).filter(x=>x.role==='assistant').length,2);
   assert.equal(app.store.messages(group.id,two.id).filter(x=>x.role==='assistant').length,0);
   assert.equal(seen.length,2,'Only two explicitly submitted turns can run');
   const complete=await req('PATCH','/api/groups/'+group.id+'/tasks/'+task.id,{expectedRevision:paused.revision,status:'completed'});
   assert.equal(complete.code,200);
   const third=await req('POST',url(two.id),{taskId:task.id,content:'Keep going',model:'fake-model',useTools:false});
   assert.equal(third.code,409,'Closed Task must not resume without explicit new Task');
 }finally{
   await new Promise(resolve=>app.server.close(resolve));
   await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
   fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
 }
});
test('Deleting a Session deletes its owned Tasks; deleting Group removes only its Tasks',()=>{
 const c=setup();
 try{
   const a=c.tasks.create(c.a.id,{goal:'Work that must outlive a Session',sessionId:c.s1.id});
   const b=c.tasks.create(c.b.id,{goal:'Unrelated Group Task'});
   const removed=c.tasks.deleteForSession(c.a.id,c.s1.id);
   assert.equal(removed.count,1);
   c.store.deleteSession(c.a.id,c.s1.id);
   assert.throws(()=>c.tasks.get(c.a.id,a.id),e=>e.status===404);
   const pathA=path.join(c.store.baseDir,'SessionGroups',c.a.id,'Tasks');
   const pathB=path.join(c.store.baseDir,'SessionGroups',c.b.id,'Tasks');
   c.store.deleteGroup(c.a.id);
   assert.equal(fs.existsSync(pathA),false);
   assert.equal(fs.existsSync(pathB),true);
   assert.equal(c.tasks.get(c.b.id,b.id).goal,'Unrelated Group Task');
 }finally{c.cleanup()}
});
test('OngoingUnderstanding notes also use the Task write-ahead ledger before memory mutation',async()=>{
 const c=setup();
 try{
   let notes=0;
   const memory={
     enabled:()=>true,permission:()=> 'allow',accessRevision:()=>0,
     async read(){return{revision:0,understanding:{decisions:[]}}},
     async note(){notes++;return{saved:true,unchanged:false,revision:1}}
   };
   const calls=[
     fakeTool('nori_find_plugins',{query:'OngoingUnderstanding'}),
     fakeTool('nori_read_skill',{pluginId:'OngoingUnderstanding'}),
     fakeTool('nori_read_understanding',{}),
     fakeTool('nori_record_understanding',{kind:'decision',text:'Use portable task ledger',expectedRevision:0})
   ];
   const model={async chat({messages}){
     const n=messages.filter(x=>x.role==='tool').length;
     return{role:'assistant',content:n===calls.length?'Acknowledged':'',
       tool_calls:n<calls.length?[calls[n]]:[]};
   }};
   const t=c.tasks.create(c.a.id,{goal:'Save a lasting decision'});
   const {runId}=c.tasks.startTurn(c.a.id,t.id,c.s1.id);
   const journal={
     beforeAction:args=>c.tasks.beforeAction(c.a.id,t.id,runId,args),
     actionState:(id,status,details)=>c.tasks.actionState(c.a.id,t.id,runId,id,status,details)
   };
   const result=await runAgentTurn({
     modelBackend:model,model:'mock',messages:[{role:'user',content:'Remember a decision'}],
     registry:createPluginRegistry(path.join(root,'Plugins')),broker:{},
     memory,groupId:c.a.id,isPluginEnabled:p=>p.id==='OngoingUnderstanding',
     toolJournal:journal
   });
   assert.equal(notes,1);
   assert.match(result.content,/Acknowledged/);
   let current=c.tasks.get(c.a.id,t.id);
   assert.equal(current.actions.length,1);
   assert.equal(current.actions[0].pluginId,'OngoingUnderstanding');
   assert.equal(current.actions[0].status,'succeeded');
   c.tasks.finishTurn(c.a.id,t.id,runId,{result:'success'});
 }finally{c.cleanup()}
});
