import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const report=output=>({content:[{type:'text',text:JSON.stringify(output)}]});
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const analysis={interpretation:'Understand the request',goal:'Work within the group',context:'Use prior understanding',uncertainty:'Check actual state',approach:'Respond or use authorized tools',continuation:false};
async function fixture(t,{badAnalysis=false,uncertain=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-http-'));
 let app,group,sid,turn=0,invoked=0;
 const phases=[],captured=[];
 const backend={base:'mock://understanding',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
  const system=options.messages[0]?.content??'';
  if(system.includes('pre-action Understanding Analysis module')){
   phases.push('analysis');turn++;
   const context=JSON.parse(options.messages[1].content);captured.push(context);
   if(badAnalysis)return 'bad JSON';
   return JSON.stringify({...analysis,interpretation:'Understand: '+context.newestMessage,continuation:context.newestMessage==='ทำต่อ'});
  }
  if(system.includes('Maintain the CURRENT understanding')){
   phases.push('consolidation');
   const payload=JSON.parse(options.messages[1].content);
   assert.equal(payload.analysis.goal,analysis.goal);
   const source=payload.recent.at(-1);
   assert.equal(app.store.messages(group.id,source.sourceSessionId,1).at(-1).role,'user','Draft not published before consolidation');
   return JSON.stringify({summary:'Current understanding: '+source.userReported+'; outcome: '+source.outcome,nextSteps:['Verify current state'],userQuotes:[]});
  }
  if(options.format)return JSON.stringify({summary:'Other memory',facts:[],decisions:[],nextSteps:[]});
  assert.match(system,/Observable pre-action Understanding Analysis/);
  phases.push('action');
  if(!options.returnMessage){options.onToken?.('Hello from Nori');return 'Hello from Nori';}
  assert.ok(!options.tools.some(x=>x.function.name==='nori_plan_work'),'New chats must not expose legacy Task workflow tools');
  const n=options.messages.filter(x=>x.role==='tool').length;
  if(!n)return tool('nori_find_plugins',{query:'local computer'});
  if(n===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(n===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:root,message:'Fixture'}});
  return {content:'Reported tool result; check receipt.',tool_calls:[]};
 }};
 const adapter={
  async listLocalComputerTools(){return [{name:'git_commit',description:'Fixture git mutation',inputSchema:{type:'object'},metadata:{family:'git',safety:'git-mutation'}},{name:'git_status',description:'Fixture read',inputSchema:{type:'object'},metadata:{family:'git',safety:'read-only'}}]},
  async invokeLocalComputer(name,args){
   if(name==='git_status')return report({status:'read only'});
   invoked++;
   const current=await app.memory.lifecycleView(group.id);
   if(current.current)assert.equal(current.current.phase,'acting');
   assert.equal(current.unresolved[0].status,'dispatching','Persisted before broker execution');
   return uncertain?{isError:true,content:[{type:'text',text:'Unknown outcome'}]}:report({repo_root:root,committed:true,commit_sha:'a'.repeat(40),before_sha:'b'.repeat(40)});
  }
 };
 app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 group=app.store.createGroup('Main');
 const other=app.store.createGroup('Other');
 sid=app.store.createSession(group.id,'First','mock').id;
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 async function chat(content,useTools=true,sessionId=sid){
  const response=await fetch(base+'/api/groups/'+group.id+'/sessions/'+sessionId+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content,model:'mock',useTools})});
  const text=await response.text();assert.equal(response.status,200,text);return text;
 }
 async function view(gid=group.id){return (await (await fetch(base+'/api/groups/'+gid+'/understanding/lifecycle')).json()).lifecycle}
 return {app,group,other,sid,chat,view,phases,captured,base,get invoked(){return invoked}};
}
test('Default lifecycle: analyze -> action -> persisted understanding -> final response, no new Task',async t=>{
 const f=await fixture(t);
 let result=await f.chat('Hello',false);
 assert.match(result,/event: understanding_analysis/);assert.match(result,/event: understanding_update\s+data: \{"state":"saved"\}/);
 assert.doesNotMatch(result,/event: token/);
 assert.ok(result.lastIndexOf('event: understanding_update')<result.lastIndexOf('event: done'));
 assert.deepEqual(f.phases,['analysis','action','consolidation']);
 assert.equal((await f.view()).current.phase,'completed');
 assert.equal((await f.app.memory.read(f.group.id)).revision,1);
 result=await f.chat('Make the fixture commit');
 assert.match(result,/event: done/);assert.equal(f.invoked,1);
 assert.deepEqual(f.app.durable.list(f.group.id),[]);
 let view=await f.view();
 assert.equal(view.recent[0].status,'succeeded');
 assert.equal(view.previous.analysis.interpretation,'Understand: Hello');
 assert.equal((await f.app.memory.read(f.group.id)).revision,2);
 const fresh=f.app.store.createSession(f.group.id,'Fresh','mock');
 result=await f.chat('ทำต่อ',true,fresh.id);
 assert.match(result,/event: done/);assert.equal(f.invoked,1,'Identical completed effect blocked on continuation');
 assert.match(f.captured.at(-1).understanding,/Revision|revision 2/);
 assert.equal(f.captured.at(-1).currentAnalysis.analysis.interpretation,'Understand: Make the fixture commit');
 assert.equal((await f.view(f.other.id)).current,null);
 assert.deepEqual(f.app.durable.list(f.group.id),[]);
});
test('Invalid analysis fails before any tool dispatch, final state and previous Core retained',async t=>{
 const f=await fixture(t,{badAnalysis:true});
 const result=await f.chat('Mutate the fixture');
 assert.match(result,/event: failed/);
 assert.equal(f.invoked,0);
 assert.deepEqual(f.phases,['analysis']);
 assert.equal((await f.view()).current.phase,'failed');
 assert.equal((await f.app.memory.read(f.group.id)).revision,0);
});
test('Uncertain broker outcome persists and prevents future mutation without a Task',async t=>{
 const f=await fixture(t,{uncertain:true});
 const result=await f.chat('Commit fixture');
 assert.match(result,/event: failed/);
 assert.equal(f.invoked,1);
 assert.equal((await f.view()).unresolved.length,1);
 await f.chat('ทำต่อ');
 assert.equal(f.invoked,1);
 assert.deepEqual(f.app.durable.list(f.group.id),[]);
});

test('Direct broker calls reserve the group, journal mutation before dispatch and allow read-only review',async t=>{
 const f=await fixture(t,{uncertain:true});
 async function post(gid,endpoint,data){const res=await fetch(f.base+'/api/groups/'+gid+'/plugins/LocalComputer/'+endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});return {status:res.status,body:await res.json()}}
 const prepared=await post(f.group.id,'prepare',{toolName:'git_commit',arguments:{repo_path:'fixture',message:'direct'}});
 assert.equal(prepared.status,200);const ticketId=prepared.body.approval.ticketId;
 assert.equal((await post(f.other.id,'execute',{ticketId,confirmed:true})).status,404);
 const result=await post(f.group.id,'execute',{ticketId,confirmed:true});
 assert.equal(result.status,200);assert.equal(result.body.execution.success,false);assert.equal(f.invoked,1);
 const view=await f.view();assert.equal(view.current,null);assert.equal(view.unresolved.length,1);assert.match(view.unresolved[0].turnId,/^direct:/);
 assert.equal(await f.app.memory.countUnresolved(),1);
 assert.equal((await post(f.group.id,'execute',{ticketId,confirmed:true})).status,404);
 const next=await post(f.group.id,'prepare',{toolName:'git_commit',arguments:{repo_path:'fixture',message:'another'}});
 assert.equal((await post(f.group.id,'execute',{ticketId:next.body.approval.ticketId,confirmed:true})).status,409);assert.equal(f.invoked,1);
 const read=await post(f.group.id,'prepare',{toolName:'git_status',arguments:{repo_path:'fixture'}});
 assert.equal((await post(f.group.id,'execute',{ticketId:read.body.approval.ticketId,confirmed:true})).status,200);
 assert.deepEqual(f.app.durable.list(f.group.id),[]);
});
