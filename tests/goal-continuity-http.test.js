import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const post=(url,body,method='POST')=>fetch(url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const get=url=>fetch(url).then(async r=>{assert.equal(r.status,200);return r.json()});
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const wait=async(fn,timeout=12000)=>{const start=Date.now();while(Date.now()-start<timeout){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,100));}throw Error('Timed out waiting for durable goal continuation')};
async function fixture(t,{delayMs=2500,conversation=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-goal-continuity-'));
 let app,base,actions=0,resumptions=0,analysis=0;
 const toolAdapter={async listLocalComputerTools(){return [{name:'git_status',description:'Check repository status',inputSchema:{type:'object'},metadata:{family:'git',safety:'read-only'}}]},async invokeLocalComputer(name){assert.equal(name,'git_status');actions++;return {content:[{type:'text',text:'{"status":"clean","observed":true}'}]}}};
 const backend={base:'mock://goal-continuity',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
  const system=options.messages[0].content;
  if(system.includes('pre-action Understanding Analysis module')){analysis++;const revise=JSON.parse(options.messages[1].content).newestMessage.startsWith('Additional instruction:');return JSON.stringify({interpretation:'Understand task',goal:'Inspect repo',context:'Original scope',uncertainty:'Need evidence',approach:'Inspect',continuation:revise,answerFirst:false,evidenceRequired:!conversation,toolContext:conversation?'deferred':'full',workIntent:conversation?'conversation':revise?'revise':'new'})}
  if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Current state with evidence',nextSteps:[],userQuotes:[]});
  if(conversation)return {content:'Hello!',tool_calls:[]};
  const n=options.messages.filter(x=>x.role==='tool').length;
  if(system.includes('Core-scheduled goal continuation')||system.includes('Core goal continuity user update')){
   if(!n){resumptions++;return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'})}
   if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});
   return {content:'Observed clean repository.',tool_calls:[]};
  }
  if(!n&&options.tools.some(x=>x.function.name==='nori_defer_goal'))return tool('nori_defer_goal',{method:'research',reason:'Wait for next observation',experiment:'Inspect actual repository status',delayMs,update:'The next experiment is scheduled.'});
  return {content:'No tool result yet.',tool_calls:[]};
 }};
 const make=async()=>{app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter,enableScopedSessions:true,enableAutomaticMemory:false});await listenFetchSafe(app.server);base='http://127.0.0.1:'+app.server.address().port};
 const close=async()=>{if(app?.server.listening)await new Promise((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));};
 await make();
 const group=(await (await post(base+'/api/groups',{name:'Goal Continuity fixture'})).json()).group,sid=group.rootSessionId;
 app.store.updateWorkspace(group.id,{expectedRevision:0,model:'mock',useTools:true});app.store.updateSession(group.id,sid,{model:'mock',useTools:true});
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 t.after(async()=>{await close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:150})});
 const groupURL=()=>base+'/api/groups/'+group.id,sessionURL=()=>groupURL()+'/sessions/'+sid;
 const chat=async content=>{const id=crypto.randomUUID(),r=await post(sessionURL()+'/chat',{requestId:id,content,model:'mock',useTools:true});assert.equal(r.status,200);return {requestId:id,sse:await r.text()}};
 return {group,sid,chat,groupURL,sessionURL,goal:()=>get(sessionURL()+'/goal-continuity').then(x=>x.goal),reopen:async()=>{await close();await make()},get app(){return app},get actions(){return actions},get resumptions(){return resumptions},get analysis(){return analysis}};
}
test('Deferred goal survives runtime restart, resumes same Session once and retains exact user source',async t=>{
 const f=await fixture(t,{delayMs:4000});
 const first=await f.chat('Inspect the actual repository; continue independently.');
 const state=await f.goal();assert.equal(state.state,'scheduled');assert.equal(state.goal,'Inspect repo');assert.ok(state.nextRequestId);
 assert.match(first.sse,/goal_continuity/);assert.equal((await get(f.groupURL()+'/chat/requests/'+first.requestId)).ticket.reason,'goal_deferred');
 const user=f.app.store.messages(f.group.id,f.sid,20).filter(m=>m.role==='user');assert.equal(user.length,1);assert.equal(state.sourceMessageId,user[0].id);
 const next=state.nextRequestId;await f.reopen();
 await wait(async()=>{const g=await f.goal();return g?.state==='result_reported'});
 assert.equal(f.actions,1);assert.equal(f.resumptions,1);
 const ticket=(await get(f.groupURL()+'/chat/requests/'+next)).ticket;assert.equal(ticket.status,'completed');assert.equal(ticket.userMessageId,user[0].id);assert.equal(ticket.assistant.content,'Observed clean repository.');
 assert.equal(f.app.store.messages(f.group.id,f.sid,20).filter(m=>m.role==='user').length,1,'no invented duplicate user message');
 await f.reopen();await new Promise(r=>setTimeout(r,300));assert.equal(f.actions,1);
});
test('User stops scheduled goal before its wake without replay or inference',async t=>{
 const f=await fixture(t,{delayMs:1300});await f.chat('Inspect the actual repository; continue independently.');
 const state=await f.goal();assert.equal(state.state,'scheduled');
 const stopped=await post(f.sessionURL()+'/goal-continuity/stop',{goalId:state.goalId});assert.equal(stopped.status,200);
 assert.equal((await f.goal()).state,'stopped');await new Promise(r=>setTimeout(r,1600));assert.equal(f.actions,0);assert.equal(f.resumptions,0);
});
test('Ordinary conversation creates no durable goal or background inference',async t=>{
 const f=await fixture(t,{conversation:true});await f.chat('Hello');
 assert.equal(await f.goal(),null);assert.equal(f.analysis,1);assert.equal(f.resumptions,0);
});
test('Natural pause stops a waiting goal without another action-model generation',async t=>{
 const f=await fixture(t,{delayMs:1600});await f.chat('Inspect actual repository and continue independently.');
 const before=f.analysis;
 const r=await f.chat('pause for now');assert.ok(r.sse);
 assert.equal((await f.goal()).state,'stopped');assert.equal(f.analysis,before);
 await new Promise(r=>setTimeout(r,1800));assert.equal(f.actions,0);assert.equal(f.resumptions,0);
});
test('A claimed goal with an existing terminal ticket is never replayed on restart',async t=>{
 const f=await fixture(t,{delayMs:5000});const first=await f.chat('Inspect actual repository and continue independently.');
 const record=await f.goal();f.app.store.writeGoalContinuity(f.group.id,f.sid,{...record,state:'running',nextRequestId:first.requestId});
 await f.reopen();await wait(async()=> (await f.goal()).state==='needs_strategy');
 assert.equal(f.actions,0);assert.equal(f.resumptions,0);
 assert.equal((await get(f.groupURL()+'/chat/requests/'+first.requestId)).ticket.status,'paused');
});
test('A user update while waiting adopts the same goal without a second scheduled execution',async t=>{
 const f=await fixture(t,{delayMs:2300});await f.chat('Inspect actual repository and continue independently.');
 const queued=await f.goal();
 await f.chat('Additional instruction: inspect current repository status now.');
 const goal=await f.goal();assert.equal(goal.goalId,queued.goalId);assert.equal(goal.sourceMessageId,queued.sourceMessageId);assert.equal(goal.state,'result_reported');
 await new Promise(r=>setTimeout(r,2600));assert.equal(f.actions,1);assert.equal(f.resumptions,1);
 assert.equal(f.app.store.messages(f.group.id,f.sid,20).filter(m=>m.role==='user').length,2);
});