import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createSafeRollover} from '../src/core/safe-rollover.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createApp} from '../src/server.js';
import {summarizeContext,rolloverAdvice} from '../src/core/context-budget.js';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-rollover-'));
const remove=d=>fs.rmSync(d,{recursive:true,force:true,maxRetries:8,retryDelay:100});
const makeModel=(overrides={})=>({base:'mock://rollover',models:async()=>[{id:'mock',name:'Mock'}],
 async chat(options){
  if(!options.format)throw Error('Rollover must require JSON output');
  if(options.tools)throw Error('Rollover must not ask for tools');
  const data=JSON.parse(options.messages[1].content);
  const user=data.conversation.find(m=>m.role==='user');
  const payload={summary:'The user is developing Nori and wants to continue in a safe new Session. Existing Tool results are unverified; inspect before any new action.',
   sourceIds:[user?.id].filter(Boolean),uncertainties:['Do not assume prior Tool actions completed']};
  return JSON.stringify({...payload,...overrides});
 }});

test('Context rollover advice is conservative and explicitly estimates the ratio',()=>{
 const unknown=summarizeContext({messages:[],systemPrompt:'',windowTokens:null});
 assert.equal(rolloverAdvice(unknown).recommended,false);
 const low=summarizeContext({messages:[],systemPrompt:'hi',windowTokens:4096,
  lastUsage:{promptTokens:1300,completionTokens:2}});
 assert.equal(rolloverAdvice(low).recommended,false);
 const near=summarizeContext({messages:[],systemPrompt:'hi',windowTokens:4096,
  lastUsage:{promptTokens:3450,completionTokens:2}});
 const a=rolloverAdvice(near);
 assert.equal(a.recommended,true);
 assert.equal(a.reason,'last_ollama_prompt_usage');
 assert.equal(a.threshold,0.8);
});

test('AI draft is read-only, source-cited and requires operator confirmation; successor inherits settings without replay',async()=>{
 const dir=temp();try{
  const store=createStore(path.join(dir,'Data')),durable=createDurableTasks({store});
  const group=store.createGroup('Nori Project'),s=store.createSession(group.id,'Long Session','mock');
  store.updateSession(group.id,s.id,{contextWindow:8192,thinkMode:'off',useTools:false});
  const first=store.addMessage(group.id,s.id,'user','Please continue building Nori safely');
  store.addMessage(group.id,s.id,'assistant','Work proposed but not verified',{status:'complete',model:'mock'});
  const task=durable.create(group.id,{goal:'Build a safe agent',sessionId:s.id,steps:['Inspect source','Test','Release']});
  const before=store.listSessions(group.id).length;
  const rollover=createSafeRollover({store,durable,modelBackend:makeModel()});
  const draft=await rollover.prepare(group.id,s.id,{model:'mock',taskId:task.id});
  assert.equal(store.listSessions(group.id).length,before);
  assert.equal(draft.sourceMessageIds[0],first.id);
  assert.equal(draft.linkedTaskId,task.id);
  assert.equal(draft.uncertainties.length,1);
  assert.equal(draft.sourceEligibleCount,2);
  assert.equal(store.messages(group.id,s.id).length,2);
  assert.throws(()=>rollover.commit(group.id,s.id,{token:draft.token}),/confirmation/);
  const created=rollover.commit(group.id,s.id,{token:draft.token,confirmed:true,
   summary:draft.summary,title:'ต่อจาก Long Session'});
  assert.equal(created.session.handoff.provenance.kind,'model_generated_operator_confirmed');
  assert.deepEqual(created.session.handoff.provenance.sourceMessageIds,[first.id]);
  assert.equal(created.session.handoff.taskId,task.id);
  assert.equal(created.session.thinkMode,'off');
  assert.equal(created.session.useTools,false);
  assert.equal(created.session.contextWindow,8192);
  assert.equal(store.messages(group.id,created.session.id).length,0);
  assert.equal(store.messages(group.id,s.id).length,2);
  assert.equal(durable.get(group.id,task.id).status,'planned');
  assert.equal(durable.get(group.id,task.id).actions.length,0);
  assert.throws(()=>rollover.commit(group.id,s.id,{token:draft.token,confirmed:true}),/expired or unavailable/);
 }finally{remove(dir)}
});

test('Rollover preview rejects model-forged source IDs and malformed JSON without writing data',async()=>{
 const dir=temp();try{
  const store=createStore(path.join(dir,'Data')),durable=createDurableTasks({store});
  const g=store.createGroup('Grounding'),s=store.createSession(g.id,'Chat');
  store.addMessage(g.id,s.id,'user','Keep this goal and do not claim success');
  const forged=createSafeRollover({store,durable,modelBackend:makeModel({sourceIds:['00000000-0000-4000-8000-000000000000']})});
  await assert.rejects(forged.prepare(g.id,s.id,{model:'mock'}),/missing or non-user-only/);
  assert.equal(store.listSessions(g.id).length,1);
  const invalid=createSafeRollover({store,durable,modelBackend:{chat:async()=>'{broken'}});
  await assert.rejects(invalid.prepare(g.id,s.id,{model:'mock'}),/valid JSON/);
  assert.equal(store.listSessions(g.id).length,1);
 }finally{remove(dir)}
});

test('Rollover draft becomes stale after new message, Task revision changes or Group deletion',async()=>{
 const dir=temp();try{
  const store=createStore(path.join(dir,'Data')),durable=createDurableTasks({store});
  const g=store.createGroup('Source'),s=store.createSession(g.id,'Chat');
  store.addMessage(g.id,s.id,'user','Continue current project safely');
  const task=durable.create(g.id,{goal:'Integrate Nori'});
  const rollover=createSafeRollover({store,durable,modelBackend:makeModel()});
  let p=await rollover.prepare(g.id,s.id,{model:'mock',taskId:task.id});
  store.addMessage(g.id,s.id,'user','New requirements invalidate summary');
  assert.throws(()=>rollover.commit(g.id,s.id,{token:p.token,confirmed:true}),/Source Session changed/);
  p=await rollover.prepare(g.id,s.id,{model:'mock',taskId:task.id});
  const x=durable.startTurn(g.id,task.id,s.id);
  assert.throws(()=>rollover.commit(g.id,s.id,{token:p.token,confirmed:true}),/revision changed/);
  durable.finishTurn(g.id,task.id,x.runId);
  rollover.clearGroup(g.id);
  assert.throws(()=>rollover.commit(g.id,s.id,{token:p.token,confirmed:true}),/expired or unavailable/);
  assert.equal(store.listSessions(g.id).length,1);
 }finally{remove(dir)}
});

test('Rollover refuses pending, busy or uncertain Tool actions even when selected by caller',async()=>{
 const dir=temp();try{
  const store=createStore(path.join(dir,'Data')),durable=createDurableTasks({store});
  const g=store.createGroup('Task'),s=store.createSession(g.id,'Chat');
  store.addMessage(g.id,s.id,'user','Never replay a previous tool operation');
  let busy=true;
  const rollover=createSafeRollover({store,durable,modelBackend:makeModel(),isBusy:()=>busy});
  await assert.rejects(rollover.prepare(g.id,s.id,{model:'mock'}),/idle/);
  busy=false;
  const task=durable.create(g.id,{goal:'Do not repeat write'});
  const started=durable.startTurn(g.id,task.id,s.id);
  const action=durable.beforeAction(g.id,task.id,started.runId,{
   pluginId:'LocalComputer',toolName:'write_file',args:{path:'sample'},risk:'write'});
  durable.actionState(g.id,task.id,started.runId,action.id,'dispatching');
  durable.actionState(g.id,task.id,started.runId,action.id,'uncertain');
  durable.finishTurn(g.id,task.id,started.runId);
  await assert.rejects(rollover.prepare(g.id,s.id,{model:'mock',taskId:task.id}),/uncertain/);
  assert.equal(store.listSessions(g.id).length,1);
 }finally{remove(dir)}
});

test('Concurrent browser Chat cannot start while rollover model is generating',async()=>{
 const dir=temp();
 let started;
 const began=new Promise(resolve=>started=resolve);
 let settle;
 const gate=new Promise(resolve=>settle=resolve);
 const model={base:'mock://busy',models:async()=>[{id:'mock',name:'Mock'}],
  chat:async({messages,format,onToken})=>{
   if(!format){onToken?.('test');return 'test'}
   started();
   await gate;
   const sample=JSON.parse(messages[1].content).conversation.find(x=>x.role==='user');
   return JSON.stringify({summary:'A valid long summary to continue safely without replaying prior work.',sourceIds:[sample.id],uncertainties:[]});
  }};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'plugins'),
  modelBackend:model,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 const root='http://127.0.0.1:'+app.server.address().port;
 const req=async(route,body)=>fetch(root+route,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 try{
  const g=app.store.createGroup('Concurrent'),s=app.store.createSession(g.id,'Chat','mock');
  app.store.addMessage(g.id,s.id,'user','Safely prepare the rollover');
  const prefix='/api/groups/'+g.id+'/sessions/'+s.id;
  const preview=req(prefix+'/rollover/preview',{model:'mock'});
  await began;
  const denied=await req(prefix+'/chat',{content:'Must not race',model:'mock',useTools:false});
  assert.equal(denied.status,409);
  const blocked=await req('/api/groups/'+g.id,{content:'noop'});
  assert.ok(blocked.status>=400);
  settle();
  const draft=await preview;
  assert.equal(draft.status,200);
  assert.equal((await draft.json()).preview.sourceMessageCount,1);
  assert.equal(app.store.listSessions(g.id).length,1);
 }finally{
  settle?.();
  await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key]?.close?.();
  remove(dir);
 }
});
test('Generated handoff cannot persist an email or credential; changed Group goals invalidate an old draft',async()=>{
 const dir=temp();try{
  const store=createStore(path.join(dir,'Data')),durable=createDurableTasks({store});
  const g=store.createGroup('Project','Initial operator goal'),sid=store.createSession(g.id,'Chat');
  store.addMessage(g.id,sid.id,'user','Please summarize project goals without secrets');
  const poisoned=createSafeRollover({store,durable,modelBackend:makeModel({
   summary:'The user prefers feedback at secret@example.com for this specific private project.'
  })});
  await assert.rejects(poisoned.prepare(g.id,sid.id,{model:'mock'}),/private identifiers/);
  assert.equal(store.listSessions(g.id).length,1);
  const safe=createSafeRollover({store,durable,modelBackend:makeModel()});
  const draft=await safe.prepare(g.id,sid.id,{model:'mock'});
  store.updateGroup(g.id,{goal:'The operator revised the project goal'});
  assert.throws(()=>safe.commit(g.id,sid.id,{token:draft.token,confirmed:true}),/Source Session changed/);
  assert.equal(store.listSessions(g.id).length,1);
 }finally{remove(dir)}
});
