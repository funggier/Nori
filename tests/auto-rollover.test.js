import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {createStore} from '../src/core/storage.js';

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
 const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'Plugins'),
  modelBackend:model,enableAutomaticMemory:false});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();
  for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
   await app[x]?.close?.();
  cleanup(dir);
 });
 const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(route,method='GET',body)=>{
  const result=await fetch(base+route,{method,
   headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const payload=await result.text();
  return {status:result.status,data:result.headers.get('content-type')?.includes('json')?
   JSON.parse(payload):payload};
 };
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

test('Automatic Safe Rollover is disabled by default, requires opt-in and configured Tool-free context',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 const config=await req(pre+'/auto-rollover');
 assert.equal(config.data.settings.enabled,false);
 assert.equal(config.data.status.state,'idle');
 assert.equal((await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0})).status,403);
 assert.equal((await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true})).status,409);
 app.store.updateSession(g.id,s.id,{useTools:false,contextWindow:1024});
 const enabled=await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,model:'mock',acknowledgedUnattended:true});
 assert.equal(enabled.status,200);
 assert.equal(enabled.data.settings.thresholdPercent,85);
 assert.equal(enabled.data.settings.revision,1);
 assert.equal((await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true})).status,409);
 const disabled=await req(pre+'/auto-rollover','PUT',{enabled:false,expectedRevision:1});
 assert.equal(disabled.status,200);
 assert.equal(disabled.data.settings.enabled,false);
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
 assert.equal(successor.handoff.provenance.kind,'model_generated_opt_in_auto');
 assert.equal(successor.handoff.confirmedBy,'operator_prior_opt_in');
 assert.equal(successor.useTools,false);
 assert.equal(successor.contextWindow,1024);
 assert.equal(successor.autoRollover.enabled,true,'prior opt-in continues on eligible successor');
 assert.equal(app.store.getSession(g.id,s.id).autoRollover.enabled,false);
 assert.equal(app.store.messages(g.id,sid).length,0);
 assert.equal(app.durable.list(g.id).length,0);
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

test('Durable Tasks and earlier Tool activity prevent enabling unattended mode, even if not actively executing',async t=>{
 const {app,req,g,s,pre}=await fixture(t);
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 app.durable.create(g.id,{goal:'User-governed goal',steps:['Inspect Tool effects']});
 const denied=await req(pre+'/auto-rollover','PUT',{
  enabled:true,expectedRevision:0,acknowledgedUnattended:true});
 assert.equal(denied.status,409);
 const source=app.store.createSession(g.id,'Other Session','mock');
 app.store.updateSession(g.id,source.id,{contextWindow:1024,useTools:false});
 app.store.appendAgentEvent(g.id,source.id,{event:'tool_proposed',toolName:'write_file'});
 const url='/api/groups/'+g.id+'/sessions/'+source.id+'/auto-rollover';
 assert.equal((await req(url,'PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true})).status,409);
});

test('Disabling after model starts invalidates in-flight preview, no new Session and no background retry',async t=>{
 let release;
 const gate=new Promise(resolve=>release=resolve);
 const {app,req,g,s,pre}=await fixture(t,{model:makeModel({gate})});
 app.store.updateSession(g.id,s.id,{contextWindow:1024,useTools:false});
 await req(pre+'/auto-rollover','PUT',{enabled:true,expectedRevision:0,acknowledgedUnattended:true});
 await req(pre+'/chat','POST',{content:'Continue after this response',model:'mock',useTools:false});
 let active=await waitFor(req,pre+'/auto-rollover',['running']);
 assert.equal(active.status.state,'running');
 assert.equal((await req(pre+'/chat','POST',{content:'Do not race',model:'mock',useTools:false})).status,409);
 assert.equal((await req('/api/groups/'+g.id,'DELETE',{permanent:true,confirmName:g.name})).status,409);
 const disabled=await req(pre+'/auto-rollover','PUT',{enabled:false,expectedRevision:1});
 assert.equal(disabled.status,200);
 release();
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
