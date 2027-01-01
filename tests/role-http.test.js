import test from 'node:test';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
const waitFor=async fn=>{for(let i=0;i<300;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
test('HTTP split Conversation responds while separate Understanding is blocked, persists roles and summary',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-http-'));
 const gate=Promise.withResolvers(),entered=Promise.withResolvers(),calls=[];
 const modelBackend={base:'mock://roles',models:async()=>['talk','talk2','analyze','work'].map(id=>({id,name:id})),reasoningEfforts:async()=>['low','medium','high'],
 async chat(options){
  calls.push({model:options.model,format:!!options.format,system:options.messages[0]?.content,reasoningEffort:options.reasoningEffort});
  if(options.model==='analyze'&&options.messages[0].content.includes('Role Understanding')){
   entered.resolve();await gate.promise;return JSON.stringify({summary:'remember both messages',work:[]});
  }
  if(['talk','talk2'].includes(options.model)){options.onToken?.('reply');return 'reply';}
  return 'unexpected';
 }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend,enableScopedSessions:true,enableAutomaticMemory:false});
 try{
 await listenFetchSafe(app.server);
 const g=app.store.createGroup('Roles');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);
 const root=app.store.getGroup(g.id).rootSessionId;app.store.updateSession(g.id,root,{model:'talk'});
 app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all',understanding:'analyze',working:'work',reasoningEfforts:{understanding:'medium',working:'low'}}});
 const base='http://127.0.0.1:'+app.server.address().port+'/api';
 async function post(content,model='talk',reasoningEffort='high'){const result=await fetch(base+'/groups/'+g.id+'/sessions/'+root+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,requestId:crypto.randomUUID(),model,reasoningEffort,useTools:true})});const text=await result.text();assert.equal(result.status,200);assert.match(text,/event: done/);}
 // The real global physical scheduler must be explicitly enabled; Group's
 // ordinary Subagent Single setting must not serialize separate role lanes.
 app.ollama.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:3}}});
 await post('first message');await entered.promise;
 const changed=await fetch(base+'/groups/'+g.id+'/sessions/'+root,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({model:'talk2',reasoningEffort:'low'})});
 assert.equal(changed.status,200,await changed.text());
 assert.equal(app.store.getSession(g.id,root).model,'talk2');
 await post('second message','talk2','low');
 assert.equal(app.store.roleJournal(g.id).view().through,0);gate.resolve();
 await waitFor(()=>app.store.roleJournal(g.id).view().through===4);
 await waitFor(async()=>((await app.memory.read(g.id)).understanding.current_state.includes('remember both messages')));
 assert.equal(calls.filter(c=>c.model==='talk').length,1);assert.equal(calls.filter(c=>c.model==='talk2').length,1);assert.equal(calls.find(c=>c.model==='talk').reasoningEffort,'high');assert.equal(calls.find(c=>c.model==='talk2').reasoningEffort,'low');assert.equal(calls.find(c=>c.model==='analyze'&&c.format).reasoningEffort,'medium');
 assert.equal(calls.some(c=>c.model==='work'),false);
 const response=await fetch(base+'/groups/'+g.id+'/roles');assert.equal(response.status,200);const roles=await response.json();
 assert.equal(roles.configuration.mode,'split_all');assert.deepEqual(roles.models,{conversation:'talk2',understanding:'analyze',working:'work'});assert.equal(roles.status.understanding.pending,0);
 }finally{gate.resolve();if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

for(const roleMode of ['split_all','split_conversation'])test(roleMode+': Working role dispatches actual file write through existing Core broker, not Conversation; result is delivered and not repeated',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-work-')),target=path.join(dir,'created.txt'),calls=[],handlers=new Map();
 const {registerFilesystemTools}=await import('../Plugins/LocalComputer/vendor/modules/filesystem.mjs');
 registerFilesystemTools({tool(name,_description,_schema,handler){handlers.set(name,handler);}},{allowedDirectories:[dir],fullMachineAccess:false});
 const writeSchema={name:'write_file',description:'Write UTF-8 text',inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},metadata:{family:'filesystem',safety:'local-mutation'}};
 let writes=0;
 const readSchema={name:'read_text_file',description:'Read exact text',inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},metadata:{family:'filesystem',safety:'read-only'}};
 const adapter={async listLocalComputerTools(){return [writeSchema,readSchema]},async invokeLocalComputer(name,args){if(name==='write_file')writes++;return handlers.get(name)(args);}};
 const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
 const modelBackend={base:'mock://roles',models:async()=>['talk','analyze','work'].map(id=>({id,name:id})),reasoningEfforts:async()=>['low','medium','high'],
  async chat(options){
   const system=options.messages[0]?.content??'';calls.push({model:options.model,system,format:!!options.format,reasoningEffort:options.reasoningEffort});
   if(system.includes('Nori Role Understanding')){
    const p=JSON.parse(options.messages[1].content);return JSON.stringify({summary:'Maintain file request and result',work:p.events.filter(e=>e.kind==='user'&&e.content.includes('create exact file')).map(e=>({sourceIds:[e.id],content:'Create exact file '+target}))});
   }
   if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Create requested file',goal:'Create exact file',context:'User authorized one file',uncertainty:'Verify tools',approach:'Write exact content',continuation:false,answerFirst:false,workIntent:'new',evidenceRequired:true});
   if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Worker state after actual file write',nextSteps:[],userQuotes:[]});
   if(options.model==='talk'){options.onToken?.('I am here.');return 'I am here.';}
   if(options.format)return JSON.stringify({summary:'verified',nextSteps:[]});
   if(options.returnMessage){
    const n=options.messages.filter(m=>m.role==='tool').length;
    if(n===0)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'write_file'});
    if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:target,content:'role fixture exact'}});
    if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'read_text_file'});
    if(n===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:target}});
    return {content:'File written via receipt.',tool_calls:[]};
   }
   return 'File written via receipt.';
  }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend,toolAdapter:adapter,enableScopedSessions:true,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);const g=app.store.createGroup('Working Role');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);
  const sid=app.store.getGroup(g.id).rootSessionId;app.store.updateSession(g.id,sid,{model:'talk'});
  app.store.setPluginAccess(g.id,'LocalComputer',true,0);app.store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
  app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:roleMode,understanding:'analyze',working:'work',reasoningEfforts:{understanding:'medium',working:'low'}}});
  app.ollama.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:3}}});
  const url='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/'+sid+'/chat';
  const reply=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'create exact file '+target,requestId:crypto.randomUUID(),model:'talk'})});
  assert.match(await reply.text(),/event: done/);
  const job=await waitFor(()=>app.store.roleJournal(g.id).view().work.find(j=>['completed','failed','paused','cancelled','interrupted'].includes(j.status)));
  assert.equal(job.status,'completed',JSON.stringify(app.store.messages(g.id,app.store.getGroup(g.id).roleWorkingSessionId,10)));
  assert.equal(fs.readFileSync(target,'utf8'),'role fixture exact');assert.equal(writes,1);
  await waitFor(()=>app.store.messages(g.id,sid,20).find(m=>m.coreRoleReport));
  assert.equal(calls.filter(c=>c.system.includes('pre-action Understanding Analysis module')).every(c=>c.model==='analyze'&&c.reasoningEffort==='medium'),true);assert.ok(calls.some(c=>c.model===(roleMode==='split_all'?'work':'analyze')&&!c.format&&c.reasoningEffort===(roleMode==='split_all'?'low':'medium')));
  assert.equal(calls.filter(c=>c.model===(roleMode==='split_all'?'work':'analyze')).some(c=>!c.format),true); if(roleMode==='split_conversation')assert.equal(calls.some(c=>c.model==='work'),false,'Saved dedicated Worker must not run in two-model mode');
  assert.match(app.store.messages(g.id,sid,20).find(m=>m.coreRoleReport).content,/Working ticket completed/);
  assert.equal(app.store.roleJournal(g.id).view().work.length,1);
 }finally{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('restart restores sealed root input and reconciles an orphan Working admission without replaying effects',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-recovery-')),data=path.join(dir,'Data');
 const {createStore}=await import('../src/core/storage.js');
 const store=createStore(data,{coreManagedMemory:true});const g=store.createGroup('Recovery');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 const sid=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,sid,{model:'talk'});store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all',conversation:'talk',understanding:'analyze',working:'work'}});
 const before=store.addMessage(g.id,sid,'user','first task',{coreRoleEvent:true});
 const journal=store.roleJournal(g.id);journal.append({id:before.id,kind:'user',content:before.content});
 const c=journal.claimUnderstanding();journal.commitUnderstanding(c,{summary:'persisted understanding',work:[{sourceIds:[before.id],content:'first task'}]});
 journal.claimWork(crypto.randomUUID());
 const missed=store.addMessage(g.id,sid,'user','later discussion',{coreRoleEvent:true});
 let workCalls=0;
 const modelBackend={base:'mock://role-recovery',models:async()=>['talk','analyze','work'].map(id=>({id,name:id})),async chat(options){
  if(options.model==='work')workCalls++;
  if(options.model==='analyze')return JSON.stringify({summary:'recovered later discussion',work:[]});
  return 'hey';
 }};
 const app=createApp({dataDir:data,modelBackend,enableScopedSessions:true,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);
  await waitFor(()=>app.store.roleJournal(g.id).eventById(missed.id));
  const job=await waitFor(()=>app.store.roleJournal(g.id).view().work.find(j=>j.status==='interrupted'));
  assert.ok(job.requestId);assert.equal(workCalls,0);
  await waitFor(()=>app.store.messages(g.id,sid,20).find(m=>m.coreRoleReport));
  await waitFor(()=>app.store.roleJournal(g.id).view().through===app.store.roleJournal(g.id).view().lastSequence);
  assert.match((await app.memory.read(g.id)).understanding.current_state,/recovered later discussion/);
 }finally{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('Split Conversation live user input interrupts only the draft, seals both inputs and one final reply',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-live-input-')),entered=Promise.withResolvers(),calls=[];
 const modelBackend={base:'mock://role-live',models:async()=>[{id:'talk',name:'Talk'},{id:'background',name:'Background'}],async chat(options){
  calls.push(options.model);
  if(options.model==='background')return JSON.stringify({summary:'both inputs understood',work:[]});
  if(options.model==='talk'&&calls.filter(m=>m==='talk').length===1){
   options.onToken?.('discard draft');entered.resolve();
   await new Promise((_,reject)=>{if(options.signal.aborted)reject(options.signal.reason);else options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});});
  }
  options.onToken?.('final response');return 'final response';
 }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend,enableScopedSessions:true,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);const g=app.store.createGroup('Live Roles');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);
  const sid=app.store.getGroup(g.id).rootSessionId;app.store.updateSession(g.id,sid,{model:'talk'});
  app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_conversation',conversation:'talk',working:'background'}});
  app.ollama.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2}}});
  const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id,requestId=crypto.randomUUID();
  const response=fetch(base+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'first text',requestId,model:'talk'})}).then(r=>r.text());
  await entered.promise;const ticket=app.chatTickets.findRequest(g.id,requestId);
  const live=await fetch(base+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'second text',inputId:crypto.randomUUID(),attemptId:ticket.attemptId,deliveryMode:'interrupt'})});
  assert.equal(live.status,202);const text=await response;assert.match(text,/event: draft_reset/);assert.match(text,/event: done/);
  await waitFor(()=>app.store.roleJournal(g.id).view().through===3);
  const history=app.store.messages(g.id,sid,20);assert.equal(history.filter(m=>m.role==='assistant').length,1);assert.equal(history.at(-1).content,'final response');
  assert.equal(app.store.roleJournal(g.id).view().lastSequence,3);
  assert.equal(calls.every(m=>['talk','background'].includes(m)),true);
 }finally{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('HTTP Supervisor obtains actual live catalog and answers user directly; next turn includes its reply without a Conversation wake',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-catalog-')),calls=[];
 const adapter={async listLocalComputerTools(){return [{name:'write_file',description:'Write a file',inputSchema:{type:'object',properties:{}}}]}};
 const modelBackend={base:'mock://role-capability',models:async()=>['talk','analysis'].map(id=>({id,name:id})),async chat(o){
  calls.push({model:o.model,messages:o.messages});
  if(o.model==='talk')return 'Let me check with the Supervisor.';
  const p=JSON.parse(o.messages[1].content),user=p.events.find(e=>e.kind==='user'&&e.content==='What tools can you use?');
  if(user&&!p.liveCapabilityCatalog)return JSON.stringify({summary:'Asked tool catalog',work:[],inspectCapabilities:true});
  if(user){assert.ok(p.liveCapabilityCatalog.some(x=>x.id==='LocalComputer'&&x.available&&x.tools.includes('write_file')));return JSON.stringify({summary:'User learned about real tools',work:[],report:{text:'I can create files using write_file.',evidenceIds:[user.id]}});}
  return JSON.stringify({summary:'User acknowledged the answer',work:[]});
 }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend,toolAdapter:adapter,enableScopedSessions:true,enableAutomaticMemory:false});
 try{await listenFetchSafe(app.server);const g=app.store.createGroup('Capability QA');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);const sid=app.store.getGroup(g.id).rootSessionId;
 app.store.updateSession(g.id,sid,{model:'talk'});app.store.setPluginAccess(g.id,'LocalComputer',true,0);
 app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_conversation',understanding:'analysis'}});
 const url='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/'+sid+'/chat';
 const post=async content=>{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'talk',requestId:crypto.randomUUID()})});assert.match(await r.text(),/event: done/);};
 await post('What tools can you use?');await waitFor(()=>app.store.messages(g.id,sid,20).find(m=>m.coreReportSource==='supervisor'));
 const report=app.store.messages(g.id,sid,20).find(m=>m.coreReportSource==='supervisor');assert.equal(report.content,'I can create files using write_file.');assert.equal(calls.filter(c=>c.model==='talk').length,1);
 assert.equal(app.store.roleJournal(g.id).pending().at(-1).kind,'supervisor_report');
 await post('Thanks');assert.ok(calls.filter(c=>c.model==='talk').at(-1).messages.some(m=>m.content.includes('I can create files using write_file.')));
 await waitFor(()=>app.store.roleJournal(g.id).view().through===app.store.roleJournal(g.id).view().lastSequence);
 assert.equal(calls.filter(c=>c.model==='talk').length,2);
 }finally{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});