import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {liveTaskContinuation} from '../src/core/task-continuation.js';

const modelName='mock';
const userText='Complete the two authorized fixture actions.';
const acceptedReceipt='synthetic tool output for the first operation';
const tool='mock_write';
const call=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
const operation=(name,options)=>call('nori_use_tool',{pluginId:'LocalComputer',
 name:tool,arguments:{name,options}});
function scene({failingTool=false}={}){
 const calls=[],prompts=[];
 const rules=[
  call('nori_find_plugins',{query:'local computer'}),
  call('nori_read_skill',{pluginId:'LocalComputer'}),
  call('nori_find_tools',{pluginId:'LocalComputer',query:tool}),
  operation('first',{a:1,b:2}),
  operation('discarded-draft',{}),
  operation('first',{b:2,a:1}),
  operation('second',{})
 ];
 const model={
  models:async()=>[{id:modelName,name:'Mock'}],
  activeContextWindow:async()=>8192,
  async chat(command){
   assert.equal(command.returnMessage,true);
   const index=prompts.length;
   prompts.push(command.messages.map(item=>({...item})));
   command.onUsage?.({promptTokens:index>=4?7400:1100,completionTokens:10});
   return rules[index]||{content:'Work finished.',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){return [{name:tool,description:tool,inputSchema:{type:'object'},
   metadata:{safety:'filesystem-write'}}]},
  async invokeLocalComputer(name,args){
   assert.equal(name,tool);calls.push(args.name);
   return {isError:failingTool,content:[{type:'text',text:acceptedReceipt}]};
  }
 };
 return {model,adapter,calls,prompts};
}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-task-'));
const remove=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
async function listen(app){
 await listenFetchSafe(app.server);
 return 'http://127.0.0.1:'+app.server.address().port;
}
async function close(app){
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
}
async function *events(response){
 let buffer='';
 const decoder=new TextDecoder();
 for await(const part of response.body){
  buffer+=decoder.decode(part,{stream:true});
  let next;
  while((next=buffer.indexOf('\n\n'))!==-1){
   const event=buffer.slice(0,next);buffer=buffer.slice(next+2);
   const name=event.match(/^event: (.*)$/m)?.[1];
   const data=event.match(/^data: (.*)$/m)?.[1];
   if(name&&data)yield [name,JSON.parse(data)];
  }
 }
}
const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
async function fixture(t,{failingTool=false}={}){
 const dir=temp(),setup=scene({failingTool});
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:setup.model,toolAdapter:setup.adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Task continuation workspace','Carry out this one fixture task.');
 const source=app.store.createSession(group.id,'Source',modelName);
 const task=app.durable.create(group.id,{goal:'Complete both fixture actions',steps:['First','Second']});
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 const url=await listen(app),groupUrl=url+'/api/groups/'+group.id;
 t.after(async()=>{
  for(const session of app.store.listSessions(group.id)){
   if(['running','pending_approval'].includes(session.status))
    await post(groupUrl+'/sessions/'+session.id+'/chat/stop',{}).catch(()=>{});
  }
  await close(app);remove(dir);
 });
 return {...setup,app,group,source,task,groupUrl,prefix:groupUrl+'/sessions/'+source.id};
}

test('Live Task resumes under the same run, drops the stale proposal, rejects reordered duplicate args and asks for a fresh approval',async t=>{
 const {app,group,source,task,groupUrl,prefix,calls,prompts}=await fixture(t);
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName});
 assert.equal(response.status,200);
 let dest=null,approvals=0,answer='',workCheckpoint=null;
 for await(const [type,data] of events(response)){
  if(type==='session_continued'){
   dest=data.sessionId;
   assert.equal(data.taskId,task.id);
   const next=app.store.getSession(group.id,dest);
   const current=app.durable.get(group.id,task.id);
   assert.equal(current.status,'running');
   assert.equal(next.handoff.provenance.runId,current.runId);
   assert.equal(current.runningSessionId,dest);
   assert.equal(app.store.getSession(group.id,source.id).status,'idle');
   workCheckpoint=next.handoff.provenance.understandingCheckpoint;
   const saved=await app.memory.readWork(group.id,workCheckpoint.revision);
   assert.equal(saved.hash,workCheckpoint.hash);
   assert.ok(saved.understanding.evidence.at(-1).source.includes('receipt:'+current.actions[0].externalActionId));
   assert.ok(!JSON.stringify(saved).includes(acceptedReceipt));
   const origin=await fetch(groupUrl+'/sessions/'+dest+'/continuation-source').then(result=>result.json());
   assert.equal(origin.message.content,userText);
  }
  if(type==='approval_required'){
   approvals++;
   const old=await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true});
   if(dest){
    assert.equal(old.status,404);
    const next=await post(groupUrl+'/sessions/'+dest+'/chat/approve',{ticketId:data.ticketId,approved:true});
    assert.equal(next.status,200);
   }else assert.equal(old.status,200);
  }
  if(type==='token')answer+=data.text;
  assert.notEqual(type,'error',JSON.stringify(data));
 }
 assert.ok(dest);
 assert.equal(approvals,2);
 assert.deepEqual(calls,['first','second']);
 assert.match(answer,/Work finished/);
 assert.match(prompts[5][0].content,/continuing the same live user request/);
 assert.match(prompts[5][0].content,/synthetic tool output/);
 assert.deepEqual(prompts[5].map(item=>item.role),['system','user']);
 assert.equal(prompts[5][1].content,userText);
 const settled=app.durable.get(group.id,task.id);
 assert.equal(settled.status,'paused');
 assert.equal(settled.actions.length,2);
 assert.equal(new Set(settled.actions.map(action=>action.runId)).size,1);
 assert.deepEqual(settled.checkpoint.continuation.understandingCheckpoint,workCheckpoint);
 assert.equal(app.store.getCheckpoint(group.id,source.id).successorSessionId,dest);
 assert.deepEqual(app.store.messages(group.id,source.id).map(message=>message.role),['user']);
 assert.deepEqual(app.store.messages(group.id,dest).map(message=>message.role),['assistant']);
 assert.equal(app.store.getGroupContinuity(group.id).recent.at(-1).userSessionId,source.id);
 assert.equal(app.store.getAutoRolloverStatus(group.id,source.id).successorSessionId,dest);
});

for(const stopByTicket of [false,true])test('Stop by '+(stopByTicket?'Ticket':'original Session')+' cancels the transferred round and expires the new approval',async t=>{
 const {app,group,task,groupUrl,prefix,calls}=await fixture(t);
 const requestId=crypto.randomUUID(),ticketRoute=groupUrl+'/chat/requests/'+requestId;
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName,
  ...(stopByTicket?{requestId}:{})});
 let dest=null,expired=null,ended=false,attempt;
 for await(const [type,data] of events(response)){
  if(type==='start')attempt=data;
  if(type==='session_continued'){
   dest=data.sessionId;
   assert.equal(data.ticketId,attempt.ticketId);
   assert.equal(data.attemptId,attempt.attemptId);
  }
  if(type==='approval_required'){
   if(dest){
    expired=data.ticketId;
    const stopUrl=stopByTicket?ticketRoute+'/stop':prefix+'/chat/stop';
    assert.equal((await post(stopUrl,{attemptId:attempt.attemptId}).then(result=>result.json())).stopped,true);
   }else assert.equal((await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
  }
  if(type==='error')ended=true;
 }
 assert.ok(dest&&expired&&ended);
 if(stopByTicket){
  const stopped=(await fetch(ticketRoute).then(result=>result.json())).ticket;
  assert.equal(stopped.status,'cancelled');
  assert.equal(stopped.sessionId,dest);
 }
 assert.deepEqual(calls,['first']);
 assert.equal(app.durable.get(group.id,task.id).actions.at(-1).status,'blocked');
 assert.equal((await post(groupUrl+'/sessions/'+dest+'/chat/approve',{ticketId:expired,approved:true})).status,404);
});

test('A failed Tool result blocks automatic continuation and later Tool dispatch',async t=>{
 const {app,group,task,prefix,calls}=await fixture(t,{failingTool:true});
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName});
 for await(const [type,data] of events(response)){
  assert.notEqual(type,'session_continued');
  if(type==='approval_required')
   assert.equal((await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
 }
 assert.equal(app.store.listSessions(group.id).length,1);
 assert.equal(app.durable.get(group.id,task.id).status,'needs_review');
 assert.deepEqual(calls,['first']);
});

test('A change to Group permissions during readback leaves the old Session active and dispatches no stale proposal',async t=>{
 const {app,group,task,prefix,calls}=await fixture(t);
 const original=app.memory.saveWork;
 app.memory.saveWork=async(gid,entry)=>{
  const saved=await original(gid,entry);
  if(entry.key.startsWith('live-run:')){
   const access=app.store.getPluginAccess(gid);
   app.store.setPluginPermission(gid,'LocalComputer','allow',access.revision,true);
  }
  return saved;
 };
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName});
 let failure=null;
 for await(const [type,data] of events(response)){
  assert.notEqual(type,'session_continued');
  if(type==='approval_required')
   assert.equal((await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
  if(type==='error')failure=data.error;
 }
 assert.match(failure,/สิทธิ์เปลี่ยน/);
 assert.deepEqual(calls,['first']);
 assert.equal(app.store.listSessions(group.id).length,1);
 assert.equal(app.durable.get(group.id,task.id).status,'paused');
});

test('Core restart after a verified live transfer recovers the checkpoint without replaying the interrupted run',async t=>{
 const dir=temp();
 let modelCalls=0;
 const model={activeContextWindow:async()=>8192,async chat(){modelCalls++;throw Error('Restart must not run the model');}};
 let app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:model,enableAutomaticMemory:false});
 t.after(async()=>{await close(app);remove(dir);});
 const g=app.store.createGroup('Recover the active move');
 const s=app.store.createSession(g.id,'Old',modelName);
 app.store.updateSession(g.id,s.id,{status:'running',model:modelName});
 const task=app.durable.create(g.id,{goal:'One known action'});
 const {runId}=app.durable.startTurn(g.id,task.id,s.id);
 const record=app.durable.beforeAction(g.id,task.id,runId,{pluginId:'LocalComputer',toolName:tool,
  args:{name:'first'},risk:'filesystem-write'});
 const receipt=crypto.randomUUID();
 app.durable.actionState(g.id,task.id,runId,record.id,'dispatching');
 app.durable.actionState(g.id,task.id,runId,record.id,'succeeded',{externalActionId:receipt});
 const m=app.store.addMessage(g.id,s.id,'user',userText);
 const transfer=liveTaskContinuation({store:app.store,durable:app.durable,memory:app.memory,modelBackend:model,
  gid:g.id,sid:s.id,taskId:task.id,runId,userMessage:m,signal:new AbortController().signal,
  canMove:()=>true,onMove:()=>{}});
 const next=await transfer({usage:{promptTokens:7400},trace:[
  {status:'success',pluginId:'LocalComputer',toolName:tool,actionId:receipt}],recentResults:[]});
 assert.equal(app.durable.get(g.id,task.id).runningSessionId,next.sessionId);
 await close(app);
 app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:model,enableAutomaticMemory:false});
 const recovered=app.durable.get(g.id,task.id);
 assert.equal(recovered.status,'paused');
 assert.equal(recovered.runId,null);
 assert.equal(recovered.actions.length,1);
 assert.equal(recovered.checkpoint.continuation.successorSessionId,next.sessionId);
 assert.equal(app.store.getSession(g.id,next.sessionId).status,'interrupted');
 assert.equal(app.store.listSessions(g.id).length,2);
 assert.equal(modelCalls,0);
});

test('A failed Task transfer keeps the verified checkpoint and leaves no empty successor or stale Tool dispatch',async t=>{
 const {app,group,task,prefix,calls}=await fixture(t);
 app.durable.transferTurn=()=>{throw Error('fixture could not write the Task transfer');};
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName});
 let failure=null;
 for await(const [type,data] of events(response)){
  assert.notEqual(type,'session_continued');
  if(type==='approval_required')
   assert.equal((await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
  if(type==='error')failure=data.error;
 }
 assert.match(failure,/ย้ายรอบงานเดิม/);
 assert.deepEqual(calls,['first']);
 assert.equal(app.store.listSessions(group.id).length,1);
 const record=await app.memory.readWork(group.id);
 assert.ok(record.understanding.evidence.some(item=>item.source.startsWith('live-run:')));
});

test('Unknown Tool activity from before the selected Task prevents a transfer',async t=>{
 const {app,group,source,task,prefix,calls}=await fixture(t);
 app.store.appendAgentEvent(group.id,source.id,{event:'tool_result',status:'success',
  toolName:'legacy_external',actionId:crypto.randomUUID()});
 const response=await post(prefix+'/chat',{taskId:task.id,content:userText,model:modelName});
 let approvals=0;
 for await(const [type,data] of events(response)){
  assert.notEqual(type,'session_continued');
  if(type==='approval_required'){
   if(++approvals===1)
    assert.equal((await post(prefix+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
   else assert.equal((await post(prefix+'/chat/stop',{}).then(result=>result.json())).stopped,true);
  }
 }
 assert.equal(approvals,2);
 assert.deepEqual(calls,['first']);
 assert.equal(app.store.listSessions(group.id).length,1);
});
