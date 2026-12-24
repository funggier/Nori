import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {workCheckpoint} from '../src/core/work-checkpoints.js';

const call=(name,args)=>({function:{name,arguments:args}});
const toolRequests=[
 call('nori_find_plugins',{query:'Local Computer'}),
 call('nori_read_skill',{pluginId:'LocalComputer'}),
 call('nori_find_tools',{pluginId:'LocalComputer',query:'mock_work'}),
 call('nori_use_tool',{pluginId:'LocalComputer',name:'mock_work',arguments:{input:'PRIVATE_TOOL_INPUT'}})
];
async function start(app){
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 return async(route,method='GET',body)=>{
  const response=await fetch(base+route,{method,headers:body?{'Content-Type':'application/json'}:undefined,
   body:body?JSON.stringify(body):undefined});
  const data=response.headers.get('content-type')?.includes('json')?await response.json():await response.text();
  return {status:response.status,data};
 };
}
async function stop(app){
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();await app.groupContinuity.close();
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key]?.close?.();
}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-work-checkpoints-'));
const extract=record=>record.understanding.evidence.at(-1);
const rm=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:110});

test('Core checkpoints Task receipts during work and on completion without saving chat claims, arguments or raw outputs',async t=>{
 const dir=temp();
 let app,activeGroup,seenDuringWork=false,toolError=false,invocations=0;
 const adapter={
  async listLocalComputerTools(){return [{name:'mock_work',description:'mock work',inputSchema:{type:'object'},
   metadata:{safety:'filesystem-write'}}]},
  async invokeLocalComputer(){
   invocations++;
   return {isError:toolError,content:[{type:'text',text:'PRIVATE_TOOL_OUTPUT'}]};
  }
 };
 const model={base:'mock://work-evidence',models:async()=>[{id:'mock',name:'Mock'}],
  async chat(command){
   if(command.format?.properties?.intent)return JSON.stringify({intent:'reply',taskLabel:'unspecified'});
   if(command.format)return JSON.stringify({summary:'No verified result in this model summary.',nextSteps:[]});
   if(!command.returnMessage){command.onToken?.('Done');return 'Done';}
   const index=command.messages.filter(message=>message.role==='tool').length;
   if(index<toolRequests.length)return {tool_calls:[toolRequests[index]]};
   if(activeGroup){
    const record=await app.memory.readWork(activeGroup);
    const task=extract(record).claim;
    seenDuringWork=/running.*succeeded=1/.test(task);
   }
   return {content:'UNSUPPORTED_MODEL_CLAIM: tests passed and Git was released',tool_calls:[]};
  }};
 app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:model,toolAdapter:adapter,enableAutomaticMemory:false});
 t.after(async()=>{await stop(app);rm(dir);});
 const req=await start(app);
 const first=app.store.createGroup('Checkpoint A'),second=app.store.createGroup('Private B');
 const session=app.store.createSession(first.id,'Task Session','mock');
 for(const group of [first,second]){
  app.store.setPluginAccess(group.id,'LocalComputer',true,0);
  app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 }
 const root='/api/groups/'+first.id;
 const made=await req(root+'/tasks','POST',{goal:'PRIVATE_TASK_GOAL',sessionId:session.id,steps:['Check output']});
 assert.equal(made.status,201);
 activeGroup=first.id;
 const taskId=made.data.task.id;
 const reply=await req(root+'/sessions/'+session.id+'/chat','POST',{
  model:'mock',content:'PRIVATE_USER_MESSAGE',taskId});
 assert.match(reply.data,/event: done/);
 assert.equal(seenDuringWork,true);
 const task=app.durable.get(first.id,taskId),receipt=task.actions[0].externalActionId;
 const report=(await req(root+'/understanding/work-checkpoints')).data.record;
 const claim=extract(report);
 assert.equal(report.revision,3);
 assert.match(claim.claim,/paused.*1 open step.*succeeded=1/);
 assert.ok(claim.claim.includes(receipt));
 assert.ok(claim.source.includes('run:'+task.checkpoint.runId));
 assert.ok(claim.source.includes('task-action:'+task.actions[0].id));
 assert.ok(claim.source.includes('session:'+session.id));
 for(const privateText of ['PRIVATE_TOOL_INPUT','PRIVATE_TOOL_OUTPUT','PRIVATE_TASK_GOAL',
  'PRIVATE_USER_MESSAGE','UNSUPPORTED_MODEL_CLAIM'])assert.ok(!JSON.stringify(report).includes(privateText));
 assert.equal((await app.memory.read(first.id)).exists,false,'Manual understanding is independent');
 assert.equal((await app.memory.readWork(second.id)).exists,false,'Another Group gets no receipts');

 const captured=await app.memory.saveWork(first.id,workCheckpoint({task:{...task,revision:0}}));
 assert.equal(captured.revision,report.revision,'Older Task readings cannot replace current evidence');
 app.store.deleteSession(first.id,session.id);
 assert.equal((await app.memory.readWork(first.id)).hash,report.hash,'Session deletion does not delete checkpoints');

 const other=app.store.createSession(second.id,'Non-task Session','mock');
 const otherRoot='/api/groups/'+second.id;
 activeGroup=null;
 toolError=true;
 assert.match((await req(otherRoot+'/sessions/'+other.id+'/chat','POST',{
  model:'mock',content:'Try another tool'})).data,/event: failed/);
 const uncertain=extract((await app.memory.readWork(second.id)));
 assert.match(uncertain.claim,/succeeded=0.*uncertain=1/);
 assert.equal(invocations,2);
 const revision=app.store.getPluginAccess(second.id).revision;
 app.store.setPluginAccess(second.id,'OngoingUnderstanding',false,revision);
 const frozen=(await app.memory.readWork(second.id)).hash;
 assert.match((await req(otherRoot+'/sessions/'+other.id+'/chat','POST',{
  model:'mock',content:'Try while checkpoint logging is disabled'})).data,/event: failed/);
 assert.equal((await app.memory.readWork(second.id)).hash,frozen);
 assert.equal((await req(otherRoot+'/understanding/work-checkpoints')).data.enabled,false);
 assert.equal(invocations,3);
});

test('Core restart records uncertain Task dispatch from the ledger without replay and without duplicate revisions',async t=>{
 const dir=temp(),moved=dir+' relocated';
 const model={models:async()=>[],chat:async()=>{throw Error('Recovery must not call a model')}};
 let app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:model,enableAutomaticMemory:false});
 t.after(async()=>{await stop(app);rm(dir);rm(moved);});
 const group=app.store.createGroup('Recover Work'),session=app.store.createSession(group.id);
 const task=app.durable.create(group.id,{goal:'Recover an interrupted Tool'});
 const {runId}=app.durable.startTurn(group.id,task.id,session.id);
 const action=app.durable.beforeAction(group.id,task.id,runId,{
  pluginId:'LocalComputer',toolName:'mock_work',args:{input:'PRIVATE_TOOL_INPUT'}});
 app.durable.actionState(group.id,task.id,runId,action.id,'dispatching');
 const settledGroup=app.store.createGroup('Finished before checkpoint'),settledSession=app.store.createSession(settledGroup.id);
 const settledTask=app.durable.create(settledGroup.id,{goal:'Persist a finished turn'});
 const settledRun=app.durable.startTurn(settledGroup.id,settledTask.id,settledSession.id);
 app.durable.finishTurn(settledGroup.id,settledTask.id,settledRun.runId,{result:'success'});
 await stop(app);
 app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:model,enableAutomaticMemory:false});
 const req=await start(app),route='/api/groups/'+group.id+'/understanding/work-checkpoints';
 let saved;
 for(let i=0;i<60;i++){
  saved=(await req(route)).data.record;
  if(saved.exists)break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(app.durable.get(group.id,task.id).status,'needs_review');
 assert.match(extract(saved).claim,/needs_review.*uncertain=1/);
 assert.equal(saved.revision,1);
 const settledRoute='/api/groups/'+settledGroup.id+'/understanding/work-checkpoints';
 let recoveredFinish;
 for(let i=0;i<60;i++){
  recoveredFinish=(await req(settledRoute)).data.record;
  if(recoveredFinish.exists)break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.match(extract(recoveredFinish).claim,/paused.*uncertain=0/);
 await stop(app);
 fs.renameSync(dir,moved);
 app=createApp({enableUnderstandingLifecycle:false,dataDir:moved,modelBackend:model,enableAutomaticMemory:false});
 const reopened=await start(app);
 assert.equal((await reopened(route)).data.record.hash,saved.hash);
 assert.equal((await reopened(settledRoute)).data.record.hash,recoveredFinish.hash);
 assert.equal(app.store.listSessions(group.id).length,1);
});
