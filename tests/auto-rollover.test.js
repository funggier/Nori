import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {request as httpRequest} from 'node:http';
import {createApp} from '../src/server.js';
import {createStore} from '../src/core/storage.js';
import {createAutoRollover,nativeContextUsage} from '../src/core/auto-rollover.js';

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-rollover-'));
const cleanup=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:7,retryDelay:90});
const makeModel=({usage=925,summaryError=false,gate=null}={})=>({
 base:'mock://auto-rollover',models:async()=>[{id:'mock',name:'Mock'}],
 async chat(args){
  if(args.format==='json'){
   if(gate)await gate;
   const input=JSON.parse(args.messages[1].content);
   const user=input.conversation.find(m=>m.role==='user');
   if(summaryError)return '{broken';
   return JSON.stringify({summary:'The user wants to continue development of Nori. Preserve confirmed goals, do not replay Tool effects or claim unverified external outcomes.',
    sourceIds:[user.id],uncertainties:['Project milestones require source verification']});
  }
  if(usage!==null)args.onUsage?.({promptTokens:usage,completionTokens:31});
  args.onToken?.('Response completed');
  return 'Response completed';
 }
});
async function fixture(t,{model=makeModel()}={}){
 const dir=tmp();
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),
  modelBackend:model,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();
  for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
   await app[x]?.close?.();
  cleanup(dir);
 });
 const base='http://127.0.0.1:'+app.server.address().port;
 const req=(route,method='GET',body)=>new Promise((resolve,reject)=>{
  const json=body?JSON.stringify(body):null;
  const headers=json?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(json)}:undefined;
  const response=httpRequest(base+route,{method,headers},incoming=>{
   let payload='';
   incoming.setEncoding('utf8');
   incoming.on('data',chunk=>{payload+=chunk;});
   incoming.on('error',reject);
   incoming.on('end',()=>{
    try{
     resolve({status:incoming.statusCode,data:incoming.headers['content-type']?.includes('json')?
      JSON.parse(payload):payload});
    }catch(error){reject(error);}
   });
  });
  response.on('error',reject);
  response.end(json??undefined);
 });
 const g=app.store.createGroup('Safe group','Build Nori safely'),s=app.store.createSession(g.id,'Source Session','mock');
 app.store.addMessage(g.id,s.id,'user','Previous message about portable Nori');
 app.store.addMessage(g.id,s.id,'assistant','Prior response, no tools',{status:'complete',model:'mock'});
 const pre='/api/groups/'+g.id+'/sessions/'+s.id;
 return {app,dir,req,g,s,pre};
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(req,url,states=['completed','failed','skipped']){
 for(let i=0;i<100;i++){
  const result=await req(url);if(states.includes(result.data.status.state))return result.data;
  await pause(20);
 }
 throw new Error('Auto Rollover did not reach '+states.join(','));
}

test('Provider-neutral native Context usage uses matching provider metadata and catalog/configured windows',()=>{
 for(const provider of ['openrouter','opencode','chatgpt']){
  const model=provider+'://provider/model';
  const session={model,contextWindow:4096,lastUsage:{model,promptTokens:3500,completionTokens:100,source:provider+'_native',at:'2026-12-23T00:00:00.000Z'}};
  const catalog=nativeContextUsage(session,8192);
  assert.equal(catalog.provider,provider);assert.equal(catalog.windowTokens,8192);
  assert.equal(catalog.windowSource,provider+'_model_catalog');assert.equal(catalog.percent,42.7);
  const configured=nativeContextUsage(session,null);
  assert.equal(configured.windowTokens,4096);assert.equal(configured.windowSource,'operator_requested');
  assert.equal(nativeContextUsage({...session,lastUsage:{...session.lastUsage,source:'ollama_native'}},8192),null);
 }
});

test('Hosted Provider model-catalog Context Window can drive guarded automatic rollover',async()=>{
 for(const provider of ['openrouter','opencode','chatgpt']){
  const model=provider+'://provider/model',assistant={id:'assistant-id',role:'assistant',status:'complete',content:'Finished response'};
  const session={id:'session-id',model,status:'idle',contextWindow:null,lastUsage:{model,promptTokens:925,completionTokens:12,
   source:provider+'_native',messageId:assistant.id}};
  const settings={enabled:true,thresholdPercent:85,revision:4,model:''};let status={state:'idle'},catalogCalls=0,committed=false;
  const store={getSession:()=>session,autoRolloverSettings:()=>settings,sessionHasAgentActivity:()=>false,
   messages:(_gid,_sid,limit)=>[ {id:'user-1',role:'user',content:'Prior request'},
    {id:'user-2',role:'user',content:'Continue the work'},assistant].slice(-limit),
   getCheckpoint:()=>({status:'complete',messageId:assistant.id}),
   contextWindow:()=>({messages:[{role:'user',content:'Prior request'},{role:'user',content:'Continue the work'}]}),
   getAutoRolloverStatus:()=>status,writeAutoRolloverStatus:(_gid,_sid,value)=>{status={...status,...value};}};
  const rollover=createAutoRollover({store,durable:{list:()=>[],listForSession:()=>[]},
   safeRollover:{prepare:async()=>({token:'preview-token'}),commitAutomatically:()=>{
    committed=true;return {session:{id:'successor-id',handoff:{summary:'Saved summary',provenance:{sourceMessageIds:['user-1','user-2']}}}};
   }},
   modelBackend:{modelInfo:async selected=>{catalogCalls++;assert.equal(selected,model);return {contextLength:1024};}},
   saveCheckpoint:async()=>({revision:7,hash:'checkpoint-hash'})});
  assert.equal(rollover.afterChat({gid:'group-id',sid:session.id,assistantId:assistant.id}),true);
  await rollover.close();
  assert.equal(catalogCalls,1);assert.equal(committed,true);
  assert.equal(status.state,'completed');assert.equal(status.windowSource,provider+'_model_catalog');
  assert.equal(status.actualPromptTokens,925);assert.equal(status.windowTokens,1024);
 }
});

test('Automatic Safe Rollover defaults ON, allows persistent opt-out and re-enable without extra approval',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 const first=await req(pre+'/auto-rollover');
 assert.equal(first.data.settings.enabled,true);
 assert.equal(first.data.settings.revision,0);
 assert.equal(first.data.status.state,'idle');
 const disabled=await req(pre+'/auto-rollover','PUT',{enabled:false,expectedRevision:0});
 assert.equal(disabled.status,200);
 assert.equal(disabled.data.settings.enabled,false);
 assert.equal((await req(pre+'/auto-rollover','PUT',{enabled:false,expectedRevision:0})).status,409);
 const restarted=createStore(app.store.baseDir);
 assert.equal(restarted.autoRolloverSettings(g.id,s.id).enabled,false);
 const again=await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:1});
 assert.equal(again.status,200);
 assert.equal(again.data.settings.enabled,true);
 assert.equal(app.store.listSessions(g.id).length,1);
});
test('Opted-in Task-free, Tools-OFF Nori creates one empty successor after actual Ollama tokens >=85%; no tool replay',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 assert.equal((await req(pre+'/auto-rollover','PUT',{
  enabled:true,expectedRevision:0,acknowledgedUnattended:true})).status,200);
 const chat=await req(pre+'/chat','POST',{content:'Continue Nori safely',model:'mock',useTools:false});
 assert.equal(chat.status,200);
 assert.match(chat.data,/event: done/);
 const completed=await waitFor(req,pre+'/auto-rollover');
 assert.equal(completed.status.state,'completed',JSON.stringify(completed));
 const sid=completed.status.successorSessionId;
 const successor=app.store.getSession(g.id,sid);
 assert.equal(app.store.listSessions(g.id).length,2);
 assert.equal(successor.handoff.sourceSessionId,s.id);
 assert.equal(successor.handoff.provenance.kind,'model_generated_guarded_auto');
 assert.equal(successor.handoff.confirmedBy,'automatic_safety_policy');
 assert.equal(successor.useTools,false);
 assert.equal(successor.contextWindow,1024);
 assert.equal(successor.autoRollover.enabled,true,'prior opt-in continues on eligible successor');
 assert.equal(app.store.getSession(g.id,s.id).autoRollover.enabled,true,
  'Automatic setting now belongs to the durable Group, not the retired Session');
 assert.equal(app.store.messages(g.id,sid).length,0);
 assert.equal(app.durable.list(g.id).length,0);
 const checkpoint=successor.handoff.provenance.understandingCheckpoint;
 const persisted=(await req('/api/groups/'+g.id+'/understanding/work-checkpoints')).data.record;
 assert.deepEqual(checkpoint,{revision:persisted.revision,hash:persisted.hash});
 assert.equal(persisted.understanding.current_state,successor.handoff.summary);
 assert.ok(successor.handoff.provenance.sourceMessageIds.length>0);
 assert.ok(successor.handoff.provenance.uncertainties.length===1);
 assert.equal(app.autoRollover.afterChat({gid:g.id,sid:s.id,assistantId:completed.status.sourceAssistantId}),false);
 assert.equal(app.store.listSessions(g.id).length,2);
 assert.equal((await req(pre+'/auto-rollover')).data.status.successorSessionId,sid);
});

test('Below-threshold, missing real Ollama usage and interrupted Chat never cause automatic rollover',async t=>{
 const {app,req,g,s,pre}=await fixture(t,{model:makeModel({usage:600})});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true});
 await req(pre+'/chat','POST',{content:'Keep working',model:'mock',useTools:false});
 const auto=(await req(pre+'/auto-rollover')).data;
 assert.equal(auto.status.state,'idle');
 assert.equal(auto.eligibility.reason,'below_threshold');
 assert.equal(app.store.listSessions(g.id).length,1);
});

test('Durable Task, old Agent Tool event or Agent trace blocks auto without blocking ordinary Chat/Settings',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 app.durable.create(g.id,{goal:'Human-governed task',sessionId:s.id,steps:['Review effects']});
 assert.equal(app.autoRollover.eligibility(g.id,s.id).reason,'session_has_durable_tasks');
 const enabled=await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0});
 assert.equal(enabled.status,200);
 const source=app.store.createSession(g.id,'Other Session','mock');
 app.store.updateSession(g.id,source.id,{contextWindow:1024,useTools:false});
 app.store.appendAgentEvent(g.id,source.id,{event:'tool_proposed',toolName:'write_file'});
 const url='/api/groups/'+g.id+'/sessions/'+source.id+'/auto-rollover';
 assert.equal((await req(url)).data.settings.enabled,true);
 assert.equal(app.store.sessionHasAgentActivity(g.id,source.id),true);
 assert.equal(app.autoRollover.eligibility(g.id,source.id).reason,'prior_tool_activity');
});
test('Disabling after model starts invalidates in-flight preview, no new Session and no background retry',async t=>{
 let release;
 const gate=new Promise(resolve=>release=resolve);
 const {app,req,g,s,pre}=await fixture(t,{model:makeModel({gate})});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true});
 await req(pre+'/chat','POST',{content:'Continue after this response',model:'mock',useTools:false});
 try{
  const active=await waitFor(req,pre+'/auto-rollover',['running']);
  assert.equal(active.status.state,'running');
  assert.equal((await req(pre+'/chat','POST',{content:'Do not race',model:'mock',useTools:false})).status,409);
  assert.equal((await req('/api/groups/'+g.id,'DELETE',{permanent:true,confirmName:g.name})).status,409);
  const disabled=await req(pre+'/auto-rollover','PUT',{enabled:false,expectedRevision:1});
  assert.equal(disabled.status,200);
 }finally{release();}
 const stopped=await waitFor(req,pre+'/auto-rollover',['skipped','failed']);
 assert.equal(stopped.status.state,'skipped');
 assert.equal(app.store.listSessions(g.id).length,1);
 const after=app.store.getSession(g.id,s.id);
 assert.equal(after.autoRollover.enabled,false);
});

test('Malformed model summary never creates an automatic successor, records failed state only',async t=>{
 const {app,req,g,s,pre}=await fixture(t,{model:makeModel({summaryError:true})});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true});
 await req(pre+'/chat','POST',{content:'New project requirement',model:'mock',useTools:false});
 const status=await waitFor(req,pre+'/auto-rollover',['failed']);
 assert.equal(status.status.state,'failed');
 assert.equal(app.store.listSessions(g.id).length,1);
 assert.equal(app.store.getSession(g.id,s.id).autoRollover.enabled,true);
});

test('A stale worker from a previous PID reports interrupted but never resumes on restart',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.writeAutoRolloverStatus(g.id,s.id,{state:'running',sourceAssistantId:'pretend',processId:-123});
 const file=path.join(app.store.baseDir,'SessionGroups',g.id,'Sessions',s.id,'auto-rollover-status.json');
 const record=JSON.parse(fs.readFileSync(file,'utf8'));record.processId=-123;
 fs.writeFileSync(file,JSON.stringify(record));
 const restarted=createStore(app.store.baseDir);
 const state=restarted.getAutoRolloverStatus(g.id,s.id);
 assert.equal(state.state,'interrupted');
 assert.equal(restarted.listSessions(g.id).length,1);
});
test('v0.22 default-OFF revision zero migrates to automatic, explicitly disabled sessions remain disabled',async()=>{
 const dir=tmp();
 try{
  const store=createStore(path.join(dir,'Data')),g=store.createGroup('Legacy');
  const s=store.createSession(g.id,'Old Session','mock');
  const file=path.join(dir,'Data','SessionGroups',g.id,'Sessions',s.id,'session.json');
  const raw=JSON.parse(fs.readFileSync(file,'utf8'));
  const workspaceFile=path.join(dir,'Data','SessionGroups',g.id,'workspace.json');
  raw.autoRollover={enabled:false,revision:0,thresholdPercent:85,model:''};
  fs.writeFileSync(file,JSON.stringify(raw));
  fs.rmSync(workspaceFile);
  assert.equal(store.autoRolloverSettings(g.id,s.id).enabled,true);
  raw.autoRollover={enabled:false,revision:2,thresholdPercent:85,model:''};
  fs.writeFileSync(file,JSON.stringify(raw));
  fs.rmSync(workspaceFile);
  assert.equal(store.autoRolloverSettings(g.id,s.id).enabled,false);
 }finally{cleanup(dir)}
});

test('No explicit num_ctx: active Ollama runtime window triggers autonomous Session only when native usage crosses threshold',async t=>{
 const model=makeModel({usage:925});
 model.activeContextWindow=async()=>1024;
 const {app,req,g,s,pre}=await fixture(t,{model});
 // Do not force a context size or turn off the Agent Tools setting.
 assert.equal(app.store.getSession(g.id,s.id).contextWindow,null);
 assert.equal(app.store.getSession(g.id,s.id).useTools,true);
 app.store.addMessage(g.id,s.id,'user','Please continue safely after this message');
 const assistant=app.store.addMessage(g.id,s.id,'assistant','This completed answer had no Tool calls',
  {status:'complete',model:'mock',agentTrace:[]});
 app.store.recordContextUsage(g.id,s.id,{promptTokens:925,completionTokens:12,model:'mock',messageId:assistant.id});
 app.store.setCheckpoint(g.id,s.id,{status:'complete',messageId:assistant.id,model:'mock'});
 assert.equal(app.autoRollover.afterChat({gid:g.id,sid:s.id,assistantId:assistant.id,usedTools:true}),true);
 const done=await waitFor(req,pre+'/auto-rollover');
 assert.equal(done.status.state,'completed');
 const newSession=app.store.getSession(g.id,done.status.successorSessionId);
 assert.equal(newSession.contextWindow,null);
 assert.equal(newSession.useTools,true);
 assert.equal(newSession.handoff.provenance.kind,'model_generated_guarded_auto');
 assert.equal(app.store.messages(g.id,newSession.id).length,0);
});

test('Without a verifiable active Ollama window or configured context, automatic policy refuses to guess',async t=>{
 const model=makeModel({usage:4000});model.activeContextWindow=async()=>null;
 const {app,req,g,s,pre}=await fixture(t,{model});
 const assistant=app.store.addMessage(g.id,s.id,'assistant','Another complete assistant response',
  {status:'complete',model:'mock'});
 app.store.recordContextUsage(g.id,s.id,{promptTokens:4000,completionTokens:1,model:'mock',messageId:assistant.id});
 app.store.setCheckpoint(g.id,s.id,{status:'complete',messageId:assistant.id});
 assert.equal(app.autoRollover.afterChat({gid:g.id,sid:s.id,assistantId:assistant.id}),true);
 const result=await waitFor(req,pre+'/auto-rollover',['idle']);
 assert.equal(result.status.state,'idle');
 assert.equal(result.status.reason,'runtime_window_unknown');
 assert.equal(app.store.listSessions(g.id).length,1);
});
test('Automatic rollover stays in the original Session if the OngoingUnderstanding write fails',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 app.memory.saveWork=async()=>{throw Error('synthetic disk failure')};
 const chat=await req(pre+'/chat','POST',{content:'Continue after checking the saved work',model:'mock',useTools:false});
 assert.match(chat.data,/event: done/);
 const interrupted=await waitFor(req,pre+'/auto-rollover');
 assert.equal(interrupted.status.state,'failed');
 assert.equal(app.store.listSessions(g.id).length,1);
 assert.equal((await app.memory.readWork(g.id)).exists,false);
});

test('Automatic rollover ignores a previous turn\'s native token usage when the latest turn did not report any',async t=>{
 const {app,req,g,s,pre}=await fixture(t,{model:makeModel({usage:null})});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 const prior=app.store.messages(g.id,s.id,1).at(-1);
 app.store.recordContextUsage(g.id,s.id,{promptTokens:925,completionTokens:12,model:'mock',messageId:prior.id});
 const chat=await req(pre+'/chat','POST',{content:'This turn does not report tokens',model:'mock',useTools:false});
 assert.match(chat.data,/event: done/);
 assert.equal(app.autoRollover.eligibility(g.id,s.id).reason,'no_matching_native_usage');
 assert.equal(app.store.listSessions(g.id).length,1);
 assert.equal((await app.memory.readWork(g.id)).exists,false);
});

test('A successor reads the pinned OngoingUnderstanding revision even after the source Session is deleted',async t=>{
 const model=makeModel();
 const baseChat=model.chat;
 let nextPrompt='';
 model.chat=async command=>{
  if(!command.format)nextPrompt=command.messages[0].content;
  return baseChat(command);
 };
 const {app,req,g,s,pre}=await fixture(t,{model});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 await req(pre+'/chat','POST',{content:'Keep the source summary across Sessions',model:'mock',useTools:false});
 const completed=await waitFor(req,pre+'/auto-rollover',['completed']);
 const successor=app.store.getSession(g.id,completed.status.successorSessionId);
 const persisted=await app.memory.readWork(g.id,successor.handoff.provenance.understandingCheckpoint.revision);
 const savedSummary=persisted.understanding.current_state;
 const filename=path.join(app.store.baseDir,'SessionGroups',g.id,'Sessions',successor.id,'session.json');
 const copy=JSON.parse(fs.readFileSync(filename,'utf8'));
 copy.handoff.summary='Stale cached summary used only as a test sentinel';
 fs.writeFileSync(filename,JSON.stringify(copy));
 await app.memory.saveWork(g.id,{key:'rollover:other',sequence:0,refs:['fixture:later-work'],
  claim:'Later fake rollover checkpoint to change the head',status:'observed',summary:'Unrelated newer summary sentinel'});
 app.store.deleteSession(g.id,s.id);
 const response=await req('/api/groups/'+g.id+'/sessions/'+successor.id+'/chat','POST',
  {content:'Continue with the saved context',model:'mock',useTools:false});
 assert.match(response.data,/event: done/);
 assert.ok(nextPrompt.includes(savedSummary));
 assert.ok(!nextPrompt.includes('Stale cached summary used only as a test sentinel'));
 assert.ok(!nextPrompt.includes('Unrelated newer summary sentinel'));
});

test('A failure after saving the rollover checkpoint leaves no successor and does not replay the turn',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 app.safeRollover.commitAutomatically=()=>{throw Error('synthetic commit failure')};
 const chat=await req(pre+'/chat','POST',{content:'Persist a useful checkpoint',model:'mock',useTools:false});
 assert.match(chat.data,/event: done/);
 const interrupted=await waitFor(req,pre+'/auto-rollover');
 assert.equal(interrupted.status.state,'failed');
 const locked=await app.memory.readWork(g.id);
 assert.ok(locked.hash);
 assert.equal(app.store.listSessions(g.id).length,1);
 assert.equal(app.autoRollover.afterChat({gid:g.id,sid:s.id,assistantId:interrupted.status.sourceAssistantId}),false);
 assert.equal((await app.memory.readWork(g.id)).hash,locked.hash);
});
