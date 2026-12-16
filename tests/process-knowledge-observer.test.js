import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createWorkspaceKnowledge} from '../src/core/workspace-knowledge.js';
import {createApp} from '../src/server.js';
import {createProcessKnowledgeObserver} from '../src/core/process-knowledge-observer.js';

const uuid=()=>crypto.randomUUID();
const reply=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const startedAt='2026-12-03T14:00:00.000Z',finishedAt='2026-12-03T14:00:02.000Z';
const waitUntil=async(predicate,ms=2500)=>{
 const end=Date.now()+ms;
 while(!predicate()&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,10));
 assert.ok(predicate(),'Expected async observer to reach terminal state');
};
function fixture(t,{permission='allow',risk='read-only',resultCodes=[null,0]}={}){
 const baseDir=path.resolve('dist','observer-fixtures',uuid());
 fs.mkdirSync(baseDir,{recursive:true});
 const gid=uuid(),sid=uuid(),taskId=uuid(),session='proc-123456-7890';
 let currentPermission=permission,currentRisk=risk,enabled=true;
 const store={baseDir,getGroup:()=>({id:gid}),getPluginAccess:()=>({enabled:{EpiWeave:enabled,LocalComputer:enabled},permissions:{LocalComputer:currentPermission}})};
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const startActionId=uuid();
 const project=path.resolve('dist','observer-fixtures','synthetic-project');
 assert.equal(knowledge.observe(gid,{sessionId:sid,taskId,pluginId:'LocalComputer',args:{project_path:project},
  execution:{success:true,actionId:startActionId,toolName:'run_tests',result:reply({
   started:true,operation:'test',project_path:project,
   session:{session_id:session,cwd:project,started_at:startedAt}
  })}}),true);
 let prepared=0,executed=0,discarded=0;
 const tool={
  async prepare(group,name,args){
   assert.equal(group,gid);assert.equal(name,'read_process_events');assert.equal(args.session_id,session);
   prepared++;
   return {ticketId:uuid(),permission:currentPermission,risk:currentRisk,
    requiresConfirmation:currentPermission!=='allow'};
  },
  async execute(group,_ticket,confirmed){
   assert.equal(group,gid);assert.equal(confirmed,false);
   executed++;
   const code=resultCodes[Math.min(executed-1,resultCodes.length-1)];
   return {success:true,actionId:uuid(),toolName:'read_process_events',
    result:reply({session:{session_id:session,started_at:startedAt,
     running:code===null,streams_closed:code!==null,
     completed_at:code===null?null:finishedAt,exit_code:code}})};
  },
  discard(){discarded++;}
 };
 const observer=createProcessKnowledgeObserver({store,tools:tool,knowledge,
  pollIntervalMs:10,maxIntervalMs:20,maxPolls:5});
 t.after(()=>{
  observer.close();knowledge.close();
  fs.rmSync(baseDir,{recursive:true,force:true,maxRetries:6,retryDelay:120});
 });
 return {observer,knowledge,store,gid,startActionId,getCounts:()=>({prepared,executed,discarded}),
  setPermission:v=>{currentPermission=v;},setRisk:v=>{currentRisk=v;},setEnabled:v=>{enabled=v;}};
}
test('Core observer, with confirmed Allow and read-only metadata, gathers terminal receipt without replaying tests',async t=>{
 const f=fixture(t);
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 assert.equal(f.observer.track(f.gid,f.startActionId),false);
 await waitUntil(()=>f.knowledge.listProcesses(f.gid)[0].status==='passed');
 assert.equal(f.getCounts().executed,2);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].exitCode,0);
 assert.equal(f.observer.pendingCount(),0);
 assert.equal(f.getCounts().discarded,0);
});
test('Ask Before Use never grants an implicit tool read or terminal success',async t=>{
 const f=fixture(t,{permission:'ask'});
 assert.equal(f.observer.track(f.gid,f.startActionId),false);
 await new Promise(resolve=>setTimeout(resolve,35));
 assert.equal(f.getCounts().prepared,0);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].status,'started');
});
test('Permission downgrade and disabled plugin stop polling without any new execution',async t=>{
 const f=fixture(t);
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 f.setPermission('ask');
 await waitUntil(()=>f.observer.pendingCount()===0);
 assert.equal(f.getCounts().executed,0);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].status,'started');
});
test('Changed tool risk fails closed even if permission remains Allow',async t=>{
 const f=fixture(t,{risk:'process-control'});
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 await waitUntil(()=>f.observer.pendingCount()===0);
 assert.equal(f.getCounts().discarded,1);
 assert.equal(f.getCounts().executed,0);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].status,'started');
});
test('Core drain pauses scheduled reads and can resume the same watch',async t=>{
 const f=fixture(t,{resultCodes:[0]});
 f.observer.setPaused(true);
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 await new Promise(resolve=>setTimeout(resolve,35));
 assert.equal(f.getCounts().prepared,0);
 assert.equal(f.observer.activeCount(),0);
 assert.equal(f.observer.pendingCount(),1);
 f.observer.setPaused(false);
 await waitUntil(()=>f.knowledge.listProcesses(f.gid)[0].status==='passed');
 assert.equal(f.getCounts().executed,1);
});
test('A stopped Core cancels planned reads, does not resume process monitoring on restart',async t=>{
 const f=fixture(t);
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 f.observer.close();
 await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(f.getCounts().prepared,0);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].status,'started');
});
test('A completed process with nonzero exit code is failed, never passed',async t=>{
 const f=fixture(t,{resultCodes:[15]});
 assert.equal(f.observer.track(f.gid,f.startActionId),true);
 await waitUntil(()=>f.knowledge.listProcesses(f.gid)[0].status==='failed');
 assert.equal(f.knowledge.listProcesses(f.gid)[0].exitCode,15);
});

test('Normal authorized Chat run_tests produces one automatic completion receipt without a second user instruction',async t=>{
 const baseDir=path.resolve('dist','observer-integration',uuid());
 fs.mkdirSync(baseDir,{recursive:true});
 const project=path.resolve('dist','observer-integration','synthetic-project');
 let modelRound=0,startCalls=0,readCalls=0;
 const rounds=[
  {tool_calls:[{function:{name:'nori_find_plugins',arguments:{query:'local computer'}}}]},
  {tool_calls:[{function:{name:'nori_read_skill',arguments:{pluginId:'LocalComputer'}}}]},
  {tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'run_tests'}}}]},
  {tool_calls:[{function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'run_tests',
   arguments:{project_path:project}}}}]},
  {content:'Test started; result must be observed separately.',tool_calls:[]}
 ];
 const model={models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>8192,
  async chat(o){
   if(o.format)return JSON.stringify({summary:'Synthetic group summary',nextSteps:[]});
   o.onUsage?.({promptTokens:200,completionTokens:10});
   return rounds[modelRound++]||rounds.at(-1);
  }};
 const process='proc-555123-18';
 const adapter={listLocalComputerTools:async()=>[
   {name:'run_tests',description:'Start tests',inputSchema:{type:'object'},metadata:{safety:'process-control',family:'development'}},
   {name:'read_process_events',description:'Read managed process',inputSchema:{type:'object'},metadata:{safety:'read-only',family:'process'}}
  ],
  async invokeLocalComputer(name,args){
   if(name==='run_tests'){
    startCalls++;assert.equal(args.project_path,project);
    return reply({started:true,operation:'test',project_path:project,
     session:{session_id:process,cwd:project,running:true,started_at:startedAt}});
   }
   assert.equal(name,'read_process_events');readCalls++;
   return reply({session:{session_id:process,started_at:startedAt,running:false,streams_closed:true,
    completed_at:finishedAt,exit_code:0}});
  }};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:baseDir,modelBackend:model,toolAdapter:adapter,enableAutomaticMemory:false});
 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(baseDir,{force:true,recursive:true,maxRetries:7,retryDelay:130});
 });
 const g=app.store.createGroup('Test Workspace');
 const s=app.store.createSession(g.id,'Chat','mock');
 app.store.setPluginAccess(g.id,'LocalComputer',true,0);
 app.store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);
 const chat=await fetch('http://127.0.0.1:'+app.server.address().port+
  '/api/groups/'+g.id+'/sessions/'+s.id+'/chat',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({model:'mock',content:'Run the synthetic tests'})
  });
 assert.equal(chat.status,200);
 await chat.text();
 await waitUntil(()=>app.workspaceKnowledge.listProcesses(g.id)[0]?.status==='passed',7500);
 assert.equal(startCalls,1,'no rerun of Test process');
 assert.equal(readCalls,1,'one Core broker-authorized status read');
 const run=app.workspaceKnowledge.listProcesses(g.id)[0];
 assert.equal(run.status,'passed');assert.equal(run.exitCode,0);
 assert.ok(run.source.startActionId&&run.source.endActionId);
 assert.equal(app.processObserver.pendingCount(),0);
 assert.equal(app.durable.list(g.id).length,1,'Tool mutation created a Task once');
});