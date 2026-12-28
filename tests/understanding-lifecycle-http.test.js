import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {requestsAnswerBeforeAction} from '../src/core/chat-steering.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import {registerFilesystemTools} from '../Plugins/LocalComputer/vendor/modules/filesystem.mjs';
const report=output=>({content:[{type:'text',text:JSON.stringify(output)}]});
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const analysis={interpretation:'Understand the request',goal:'Work within the group',context:'Use prior understanding',uncertainty:'Check actual state',approach:'Respond or use authorized tools',continuation:false};
async function fixture(t,{badAnalysis=false,truncatedAnalysis=false,truncatedConsolidation=false,uncertain=false,onAction=null,onConsolidation=null,onHandoff=null,onAnalysis=null,onChatOptions=null,onAgentAction=null,activeWindow=null,experienceSchema=false,expectMilestone=false,managedProcess=null,answerFirst=false,workIntent=null,evidenceRequired=false,toolContext=null,realFilesystem=false,enableScopedSessions=false,onToolDispatch=null,liveInputAction=null,coreManagedMemory=true,modelIds=['mock']}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-http-'));
 let app,group,sid,turn=0,invoked=0;
 const phases=[],captured=[];
 const backend={base:'mock://understanding',activeContextWindow:async()=>typeof activeWindow==='function'?activeWindow():activeWindow,models:async()=>modelIds.map(id=>({id,name:id})),chat:async options=>{
  const system=options.messages[0]?.content??'';
  const phase=system.includes('pre-action Understanding Analysis module')?'analysis':system.includes('Maintain the CURRENT understanding')?'consolidation':system.includes('Nori Context handoff synthesis')?'handoff':'action';
  onChatOptions?.(options,phase);
  if(system.includes('pre-action Understanding Analysis module')){
   phases.push('analysis');turn++;
   const context=JSON.parse(options.messages[1].content);captured.push(context);
   if(onAnalysis)await onAnalysis(options,context);
   if(badAnalysis)return 'bad JSON';
   if(truncatedAnalysis)options.onFinish?.('length');
   return JSON.stringify({...analysis,interpretation:'Understand: '+context.newestMessage,continuation:context.newestMessage==='ทำต่อ',answerFirst,workIntent:workIntent??(context.newestMessage==='ทำต่อ'?'continue':'new'),evidenceRequired,...(liveInputAction&&context.liveInputs?.length?{liveInputAction:liveInputAction(context)}:{}),...(toolContext?{toolContext:typeof toolContext==='function'?toolContext(context):toolContext}:{})});
  }
  if(system.includes('Maintain the CURRENT understanding')){
   phases.push('consolidation');
   const payload=JSON.parse(options.messages[1].content);
   if(onConsolidation)await onConsolidation(payload,options);
   if(truncatedConsolidation)options.onFinish?.('length');
   assert.equal(payload.analysis.goal,analysis.goal);
   const source=payload.recent.at(-1);
   const latest=app.store.messages(group.id,source.sourceSessionId,1).at(-1);
   if(expectMilestone)assert.equal(latest.status,'milestone');
   else assert.equal(latest.role,'user','Draft not published before consolidation');
   return JSON.stringify({summary:'Current understanding: '+source.userReported+'; outcome: '+source.outcome,nextSteps:['Verify current state'],userQuotes:[]});
  }
  if(phase==='handoff'){phases.push('handoff');const payload=JSON.parse(options.messages[1].content);if(onHandoff)return onHandoff(payload,options);return JSON.stringify({progress:'Settled work recorded; inspect current evidence',nextStep:'Continue remaining authorized work',uncertainties:'No additional verified claim'});}
  if(options.format)return JSON.stringify({summary:'Other memory',facts:[],decisions:[],nextSteps:[]});
  assert.match(system,/Observable pre-action Understanding Analysis/);
  phases.push('action');
  if(!options.returnMessage){if(onAction)return onAction(options);options.onToken?.('Hello from Nori');return 'Hello from Nori';}
  assert.ok(!options.tools.some(x=>x.function.name==='nori_plan_work'),'New chats must not expose legacy Task workflow tools');
  const n=options.messages.filter(x=>x.role==='tool').length;
  if(onAgentAction){const custom=await onAgentAction(options,n);if(custom)return custom;}
  assert.doesNotMatch(system,/use nori_plan_work before changing state/);
  if(!n)return tool('nori_find_plugins',{query:'local computer'});
  if(n===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(n===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:root,message:'Fixture'}});
  return {content:'Reported tool result; check receipt.',tool_calls:[]};
 }};
 const fileHandlers=new Map();
 if(realFilesystem)registerFilesystemTools({tool(name,_description,_schema,handler){fileHandlers.set(name,handler);}},{allowedDirectories:[root],fullMachineAccess:false});
 const realFileTools=[{name:'edit_file',description:'Exact fixture text edit',inputSchema:{type:'object',properties:{path:{type:'string'},edits:{type:'array'},dryRun:{type:'boolean'},expectedSha256:{type:'string'},expectedTargetSha256:{type:'string'}},required:['path','edits']},metadata:{family:'filesystem',safety:'local-mutation'}},{name:'read_text_file',description:'Read exact file lines',inputSchema:{type:'object',properties:{path:{type:'string'},startLine:{type:'integer'},endLine:{type:'integer'}},required:['path']},metadata:{family:'filesystem',safety:'read-only'}}];
 const adapter={
  async listLocalComputerTools(){if(realFilesystem)return realFileTools;return [{name:'git_commit',description:'Fixture git mutation',inputSchema:{type:'object'},metadata:{family:'git',safety:'git-mutation'}},{name:'git_status',description:'Fixture read',inputSchema:experienceSchema?{type:'object',properties:{repo_path:{type:'string'}},required:['repo_path']}:{type:'object'},metadata:{family:'git',safety:'read-only'}},
    ...(managedProcess?['start_process','run_tests','terminate_process'].map(name=>({name,description:name,inputSchema:{type:'object'},
      metadata:{family:'process',safety:'process-control'}})):[])]},
  async invokeLocalComputer(name,args){
   if(onToolDispatch)await onToolDispatch(name,args);
   if(realFilesystem){invoked++;return fileHandlers.get(name)(args);}
   if(managedProcess&&['start_process','run_tests','terminate_process'].includes(name))return managedProcess(name,args);
   if(name==='git_status')return report({status:'read only'});
   invoked++;
   const current=await app.memory.lifecycleView(group.id);
   if(current.current)assert.equal(current.current.phase,'acting');
   assert.equal(current.unresolved[0].status,'dispatching','Persisted before broker execution');
   return uncertain?{isError:true,content:[{type:'text',text:'Unknown outcome'}]}:report({repo_root:root,committed:true,commit_sha:'a'.repeat(40),before_sha:'b'.repeat(40)});
  }
 };
 app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false,enableScopedSessions,coreManagedMemory});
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
 async function chat(content,useTools=true,sessionId=sid,model='mock'){
  const response=await fetch(base+'/api/groups/'+group.id+'/sessions/'+sessionId+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content,model,useTools})});
  const text=await response.text();assert.equal(response.status,200,text);return text;
 }
 async function view(gid=group.id){return (await (await fetch(base+'/api/groups/'+gid+'/understanding/lifecycle')).json()).lifecycle}
 return {app,group,other,sid,chat,view,phases,captured,base,root,get invoked(){return invoked}};
}
test('Session-scoped Analysis endpoint pins session ownership and excludes sibling history',async t=>{
 const f=await fixture(t);
 const otherChild=f.app.store.createSession(f.group.id,'Second','mock');
 const foreign=f.app.store.createSession(f.other.id,'Foreign','mock');
 const life=await f.app.memory.lifecycle(f.group.id);
 const run=(turnId,sessionId,goal)=>{
  life.begin({turnId,sessionId,baseRevision:0});
  life.update(turnId,{phase:'acting',analysis:{...analysis,goal}});
  life.workCheckpoint(turnId,{roundsCompleted:1});
  life.update(turnId,{phase:'completed',finalRevision:0});
 };
 run('a1',f.sid,'First context');
 run('b1',otherChild.id,'Sibling context');
 run('a2',f.sid,'New first context');
 const route=f.base+'/api/groups/'+f.group.id+'/sessions/';
 const fetchView=async sid=>{
  const response=await fetch(route+sid+'/understanding/lifecycle?sessionId='+otherChild.id);
  assert.equal(response.status,200);
  return response.json();
 };
 const first=await fetchView(f.sid),second=await fetchView(otherChild.id);
 assert.equal(first.analysis.sessionId,f.sid);
 assert.equal(first.analysis.current.turnId,'a2');
 assert.equal(first.analysis.previous.turnId,'a1');
 assert.ok(first.history.events.length>=2);
 assert.ok(first.history.events.every(e=>e.sessionId===f.sid));
 assert.equal(second.analysis.current.turnId,'b1');
 assert.ok(second.history.events.every(e=>e.sessionId===otherChild.id));
 assert.equal((await fetch(route+foreign.id+'/understanding/lifecycle')).status,404);
 assert.equal((await f.view()).current.turnId,'a2','Legacy Group view remains compatible');
});
test('A paused Chat Ticket never returns a different Session or later turn checkpoint',async t=>{
 const f=await fixture(t),gid=f.group.id,sibling=f.app.store.createSession(gid,'Sibling','mock').id;
 const requestId=crypto.randomUUID(),{ticket}=f.app.chatTickets.accept(gid,f.sid,requestId,{content:'Fixture pause'});
 const life=await f.app.memory.lifecycle(gid);
 life.begin({turnId:ticket.attemptId,sessionId:f.sid,baseRevision:0});
 life.update(ticket.attemptId,{phase:'acting',analysis});
 life.workCheckpoint(ticket.attemptId,{roundsCompleted:3});
 life.update(ticket.attemptId,{phase:'paused'});
 f.app.chatTickets.finish(gid,ticket.id,ticket.attemptId,{status:'paused',reason:'user_pause'});
 life.begin({turnId:'sibling-later',sessionId:sibling,baseRevision:0});
 life.update('sibling-later',{phase:'acting',analysis});
 life.workCheckpoint('sibling-later',{roundsCompleted:9});
 life.update('sibling-later',{phase:'completed'});
 const read=()=>fetch(f.base+'/api/groups/'+gid+'/chat/requests/'+requestId).then(r=>r.json());
 assert.equal((await read()).workCheckpoint.roundsCompleted,3);
 life.begin({turnId:'same-session-later',sessionId:f.sid,baseRevision:0});
 life.update('same-session-later',{phase:'acting',analysis});
 life.workCheckpoint('same-session-later',{roundsCompleted:7});
 life.update('same-session-later',{phase:'completed'});
 assert.equal((await read()).workCheckpoint.roundsCompleted,3,'Historical paused ticket must read its own exact previous snapshot');
 life.begin({turnId:'same-session-third',sessionId:f.sid,baseRevision:0});
 life.update('same-session-third',{phase:'acting',analysis});
 life.workCheckpoint('same-session-third',{roundsCompleted:11});
 life.update('same-session-third',{phase:'completed'});
 assert.equal((await read()).workCheckpoint,null,'Do not substitute a recent checkpoint when the exact snapshot is no longer present');
});
test('Root Session deletion rejected before any scoped cleanup runs',async t=>{
 const f=await fixture(t);
 const root=f.app.store.ensureRootSession(f.group.id);
 const message=f.app.store.addMessage(f.group.id,root.id,'user','Retain root contents');
 let cleanupCalls=0;
 const remove=f.app.durable.deleteForSession.bind(f.app.durable);
 f.app.durable.deleteForSession=(...args)=>{cleanupCalls++;return remove(...args);};
 const response=await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+root.id,{
  method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({permanent:true,confirmTitle:root.title})});
 assert.equal(response.status,409);
 assert.equal(f.app.store.messages(f.group.id,root.id,10)[0].id,message.id);
 assert.equal(f.app.store.getGroup(f.group.id).rootSessionId,root.id);
 assert.equal(cleanupCalls,0);
});
test('Plugin template REST settings never change actual Group access or broker revision',async t=>{
 const f=await fixture(t),base=f.base;
 const previous=f.app.store.getPluginAccess(f.group.id);
 const defaults=(await (await fetch(base+'/api/plugins/default-access')).json()).defaults;
 const update=await fetch(base+'/api/plugins/default-access/LocalComputer',{
  method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:false,permission:'ask',expectedRevision:defaults.revision})});
 assert.equal(update.status,200);
 assert.equal((await update.json()).scope,'new_groups_only');
 assert.deepEqual(f.app.store.getPluginAccess(f.group.id),previous);
 const created=await fetch(base+'/api/groups',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Future default Group'})});
 assert.equal(created.status,201);
 const gid=(await created.json()).group.id;
 const next=(await (await fetch(base+'/api/groups/'+gid+'/plugin-access')).json()).access;
 assert.equal(next.enabled.LocalComputer,false);
 assert.equal(next.permissions.LocalComputer,'ask');
 assert.equal(next.templateRevision,defaults.revision+1);
 assert.equal((await fetch(base+'/api/plugins/default-access/LocalComputer',{
  method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:true,expectedRevision:defaults.revision})})).status,409);
});
test('Group Settings GET/PATCH match the Group URL and never the output listing route',async t=>{
 const f=await fixture(t),url=f.base+'/api/groups/'+f.group.id;
 const opened=await fetch(url);
 assert.equal(opened.status,200);
 assert.equal((await opened.json()).group.id,f.group.id);
 const updated=await fetch(url,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Renamed Group'})});
 assert.equal(updated.status,200);
 assert.equal((await updated.json()).group.name,'Renamed Group');
 const invalid=await fetch(url+'/outputs',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Wrong Route'})});
 assert.notEqual(invalid.status,200);
 assert.equal(f.app.store.getGroup(f.group.id).name,'Renamed Group');
 assert.equal((await fetch(url+'/outputs')).status,200);
});
test('Effect review REST route pins group and effect identity to the URL, ignoring body overrides',async t=>{
 const f=await fixture(t);
 async function createUncertain(gid,sid,turnId,target){
  const life=await f.app.memory.lifecycle(gid);
  life.begin({turnId,sessionId:sid,baseRevision:0});
  life.update(turnId,{phase:'acting',analysis});
  const effect=life.beforeEffect(turnId,{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:target,content:'test'}});
  life.effectState(turnId,effect.id,'dispatching');
  life.effectState(turnId,effect.id,'uncertain');
  life.settle(turnId);
  life.update(turnId,{phase:'interrupted'});
  return effect;
 }
 const effect=await createUncertain(f.group.id,f.sid,'review-effect','T:/review.txt');
 const otherSession=f.app.store.createSession(f.other.id,'Other','mock');
 const otherEffect=await createUncertain(f.other.id,otherSession.id,'other-review-effect','T:/other-review.txt');
 const response=await fetch(f.base+'/api/groups/'+f.group.id+'/understanding/effects/'+effect.id+'/review',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({groupId:f.other.id,effectId:otherEffect.id,status:'verified_failed',
   note:'Exact target readback confirms the operation did not complete.',confirmed:false})
 });
 const result=await response.json();
 assert.equal(response.status,200,JSON.stringify(result));
 assert.equal(result.effect.id,effect.id);
 assert.equal(result.effect.status,'blocked');
 assert.equal((await f.view()).pendingCount,0);
 assert.equal((await f.view(f.other.id)).unresolved[0].id,otherEffect.id);
});

test('REST Effect review excludes a SessionGroup while its chat lifecycle is active',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const f=await fixture(t,{onAnalysis:async()=>{entered.resolve();await release.promise;}});
 const life=await f.app.memory.lifecycle(f.group.id);
 life.begin({turnId:'busy-review-effect',sessionId:f.sid,baseRevision:0});
 life.update('busy-review-effect',{phase:'acting',analysis});
 const effect=life.beforeEffect('busy-review-effect',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/busy-review.txt',content:'test'}});
 life.effectState('busy-review-effect',effect.id,'dispatching');
 life.effectState('busy-review-effect',effect.id,'uncertain');
 life.settle('busy-review-effect');life.update('busy-review-effect',{phase:'interrupted'});
 const chat=f.chat('Hold the active chat while checking review exclusion',false);
 await entered.promise;
 try{
  const response=await fetch(f.base+'/api/groups/'+f.group.id+'/understanding/effects/'+effect.id+'/review',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({status:'verified_failed',note:'Independent readback evidence.',confirmed:true})
  });
  assert.equal(response.status,409);
  assert.equal((await f.view()).unresolved[0].id,effect.id);
 }finally{release.resolve();}
 await chat;
});

test('REST Effect review excludes concurrent OngoingUnderstanding permission changes',async t=>{
 const f=await fixture(t,{coreManagedMemory:false});
 const life=await f.app.memory.lifecycle(f.group.id);
 life.begin({turnId:'permission-race-effect',sessionId:f.sid,baseRevision:0});
 life.update('permission-race-effect',{phase:'acting',analysis});
 const effect=life.beforeEffect('permission-race-effect',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/permission-race.txt',content:'test'}});
 life.effectState('permission-race-effect',effect.id,'dispatching');
 life.effectState('permission-race-effect',effect.id,'uncertain');
 life.settle('permission-race-effect');life.update('permission-race-effect',{phase:'interrupted'});
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const original=f.app.memory.lifecycle.bind(f.app.memory);
 f.app.memory.lifecycle=async gid=>{if(gid===f.group.id){entered.resolve();await release.promise;}return original(gid);};
 const review=fetch(f.base+'/api/groups/'+f.group.id+'/understanding/effects/'+effect.id+'/review',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({status:'verified_failed',note:'Independent readback evidence.',confirmed:true})
 });
 await entered.promise;
 try{
  const access=f.app.store.getPluginAccess(f.group.id);
  const changed=await fetch(f.base+'/api/groups/'+f.group.id+'/plugins/OngoingUnderstanding/permission',{
   method:'PUT',headers:{'content-type':'application/json'},
   body:JSON.stringify({permission:'ask',expectedRevision:access.revision,acknowledgedRisk:true})
  });
  assert.equal(changed.status,409);
 }finally{release.resolve();}
 const response=await review;
 const result=await response.json();
 assert.equal(response.status,200,JSON.stringify(result));
 assert.equal(result.effect.id,effect.id);
 assert.equal(result.effect.status,'blocked');
});

test('REST Effect review enforces OngoingUnderstanding Ask confirmation before Core resolution',async t=>{
 const f=await fixture(t,{coreManagedMemory:false});
 const life=await f.app.memory.lifecycle(f.group.id);
 life.begin({turnId:'ask-review-effect',sessionId:f.sid,baseRevision:0});
 life.update('ask-review-effect',{phase:'acting',analysis});
 const effect=life.beforeEffect('ask-review-effect',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/ask-review.txt',content:'test'}});
 life.effectState('ask-review-effect',effect.id,'dispatching');
 life.effectState('ask-review-effect',effect.id,'uncertain');
 life.settle('ask-review-effect');
 life.update('ask-review-effect',{phase:'interrupted'});
 const access=f.app.store.getPluginAccess(f.group.id);
 f.app.store.setPluginPermission(f.group.id,'OngoingUnderstanding','ask',access.revision);
 const url=f.base+'/api/groups/'+f.group.id+'/understanding/effects/'+effect.id+'/review';
 const post=confirmed=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({status:'verified_failed',note:'Independent target readback confirms failure.',confirmed})});
 const denied=await post(false);
 assert.equal(denied.status,403);
 assert.equal((await f.view()).unresolved[0].id,effect.id);
 const accepted=await post(true);
 const result=await accepted.json();
 assert.equal(accepted.status,200,JSON.stringify(result));
 assert.equal(result.effect.id,effect.id);
 assert.equal(result.effect.status,'blocked');
 assert.equal((await f.view()).pendingCount,0);
});

test('Ollama active Runtime Context Window is pinned across Analysis, Action and Consolidation when operator setting is null',async t=>{
 const calls=[];
 const f=await fixture(t,{activeWindow:()=>32768,onChatOptions:(options,phase)=>calls.push({phase,numCtx:options.numCtx})});
 await f.chat('Hello',false);
 assert.deepEqual(calls.map(x=>x.phase),['analysis','action','consolidation']);
 assert.deepEqual(calls.map(x=>x.numCtx),[undefined,null,32768],
  'Main Chat keeps provider-default behavior; same-turn consolidation pins the observed active allocation');
 assert.equal(f.app.store.getSession(f.group.id,f.sid).contextWindow,null,
  'Runtime allocation must not be written back as operator configuration');
});

test('Ollama active Runtime Context Window is pinned after the first model call loads an initially absent model',async t=>{
 let active=null;
 const calls=[];
 const f=await fixture(t,{activeWindow:()=>active,onChatOptions:(options,phase)=>{
  calls.push({phase,numCtx:options.numCtx});
  if(phase==='analysis')active=16384;
 }});
 await f.chat('Hello',false);
 assert.deepEqual(calls.map(x=>x.phase),['analysis','action','consolidation']);
 assert.equal(calls[0].numCtx,undefined,'The first call may use Ollama default before an active allocation exists');
 assert.deepEqual(calls.map(x=>x.numCtx),[undefined,null,16384],
  'Once the Main Chat reports the loaded allocation, same-turn consolidation must keep it');
 assert.equal(f.app.store.getSession(f.group.id,f.sid).contextWindow,null);
});

test('Operator-configured Ollama Context Window takes precedence over active Runtime allocation',async t=>{
 const calls=[];
 const f=await fixture(t,{activeWindow:()=>32768,onChatOptions:(options,phase)=>calls.push({phase,numCtx:options.numCtx})});
 f.app.store.updateSession(f.group.id,f.sid,{contextWindow:8192});
 await f.chat('Hello',false);
 assert.deepEqual(calls.map(x=>x.numCtx),[8192,8192,8192]);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).contextWindow,8192);
});

test('Opt-in API creates a Main root and explicitly migrates legacy Groups without replacing old Sessions',async t=>{
 const f=await fixture(t,{enableScopedSessions:true});
 const jsonPost=(url,body={})=>fetch(f.base+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const res=await jsonPost('/api/groups',{name:'New scoped'});
 assert.equal(res.status,201);
 const {group}=await res.json();
 assert.equal(group.sessionExecution,'scoped');
 const list=await (await fetch(f.base+'/api/groups/'+group.id+'/sessions')).json();
 assert.equal(list.sessions.length,1);
 assert.equal(list.sessions[0].id,group.rootSessionId);
 assert.equal(list.sessions[0].sessionRole,'root');
 const created=await jsonPost('/api/groups/'+group.id+'/sessions',{title:'Persistent child',model:'mock'});
 assert.equal(created.status,201);
 assert.equal((await created.json()).session.parentSessionId,group.rootSessionId);
 const selection=await jsonPost('/api/chat/session',{groupId:group.id,model:'mock'});
 assert.equal((await selection.json()).session.id,group.rootSessionId,'Home shortcut selects Main, not newest child');
 const old=f.app.store.addMessage(f.group.id,f.sid,'user','Preserve original history');
 assert.equal(f.app.store.getGroup(f.group.id).sessionExecution,undefined);
 f.app.store.updateSession(f.group.id,f.sid,{status:'running'});
 const migration='/api/groups/'+f.group.id+'/activate-sessions';
 assert.equal((await jsonPost(migration)).status,409);
 f.app.store.updateSession(f.group.id,f.sid,{status:'idle'});
 const migrated=await jsonPost(migration);
 assert.equal(migrated.status,200);
 const {group:updated}=await migrated.json();
 assert.equal(updated.sessionExecution,'scoped');
 assert.notEqual(updated.rootSessionId,f.sid);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).sessionRole,'child');
 assert.equal(f.app.store.messages(f.group.id,f.sid,10)[0].id,old.id);
 const again=await jsonPost(migration);
 assert.equal((await again.json()).group.rootSessionId,updated.rootSessionId);
});
test('Activated root and child Chat use independent semantic, analysis, prompt and history scopes',async t=>{
 const calls=[];
 const f=await fixture(t,{enableScopedSessions:true,onChatOptions:(options,phase)=>calls.push({phase,options})});
 const gid=f.group.id;
 const main=f.app.store.ensureRootSession(gid),child=f.app.store.getSession(gid,f.sid);
 f.app.store.activateSessionExecution(gid);
 const rootMessage='Main-only evidence MIRROR_XYZ_777',childMessage='Child-only evidence CHLD_ABC_999';
 assert.match(await f.chat(rootMessage,false,main.id),/event: done/);
 assert.match(await f.chat(childMessage,false,child.id),/event: done/);
 const root=await f.app.memory.readSession(gid,main.id),branch=await f.app.memory.readSession(gid,child.id);
 assert.equal(root.revision,1);
 assert.equal(branch.revision,1);
 assert.match(root.understanding.current_state,/MIRROR_XYZ_777/);
 assert.doesNotMatch(root.understanding.current_state,/CHLD_ABC_999/);
 assert.match(branch.understanding.current_state,/CHLD_ABC_999/);
 assert.doesNotMatch(branch.understanding.current_state,/MIRROR_XYZ_777/);
 assert.equal((await f.app.memory.scopedLifecycle(gid,main.id)).view().current.phase,'completed');
 assert.equal((await f.app.memory.scopedLifecycle(gid,child.id)).view().current.phase,'completed');
 // Child lineage may reference root ID/revision/hash; it must not inject its content.
 for(const call of calls.slice(3))assert.doesNotMatch(JSON.stringify(call.options.messages),/MIRROR_XYZ_777/);
 calls.length=0;
 assert.match(await f.chat('Continue child',false,child.id),/event: done/);
 assert.equal((await f.app.memory.readSession(gid,main.id)).revision,1);
 assert.equal((await f.app.memory.readSession(gid,child.id)).revision,2);
 assert.match(JSON.stringify(calls[0].options.messages),/CHLD_ABC_999/);
 assert.doesNotMatch(JSON.stringify(calls[0].options.messages),/MIRROR_XYZ_777/);
 assert.equal(f.app.store.getGroupContinuity(gid).recent.every(x=>x.sessionId===main.id),true);
 const preview=await fetch(f.base+'/api/groups/'+gid+'/sessions/'+child.id+'/context');
 assert.equal(preview.status,200);
 const base=f.base+'/api/groups/'+gid+'/sessions/'+child.id+'/understanding';
 const current=await fetch(base+'/versioned');
 assert.equal(current.status,200);
 assert.equal((await current.json()).record.revision,2);
 const history=await fetch(base+'/revisions/1');
 assert.equal(history.status,200);
 assert.match((await history.json()).record.understanding.current_state,/CHLD_ABC_999/);
 const foreign=f.app.store.createSession(f.other.id,'Other');
 assert.equal((await fetch(f.base+'/api/groups/'+gid+'/sessions/'+foreign.id+'/understanding/versioned')).status,404);
 const request=(url,body)=>fetch(f.base+'/api/groups/'+gid+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await request('/understanding/refresh',{sessionId:child.id})).status,409,'Legacy Group summary must not merge scoped child evidence');
 assert.equal((await request('/sessions/'+child.id+'/rollover/preview',{model:'mock'})).status,409,'Scoped context renewal is never a new logical Session');
});
test('Scoped Sessions admit independently, but local physical generation stays serialized and input belongs to its ticket',async t=>{
 let release,entered;
 const gate=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{entered=resolve});
 let running=0,maxRunning=0;
 const f=await fixture(t,{enableScopedSessions:true,onAnalysis:async(_options,context)=>{
   running++;maxRunning=Math.max(maxRunning,running);
   try{if(context.newestMessage==='Root blocked at model'){entered();await gate;}}finally{running--;}
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid),child=f.app.store.getSession(gid,f.sid);
 f.app.store.activateSessionExecution(gid);
 const rootId=crypto.randomUUID(),childId=crypto.randomUUID();
 const base=f.base+'/api/groups/'+gid;
 const post=(sid,requestId,content)=>fetch(base+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content,model:'mock',useTools:false})});
 const a=post(main.id,rootId,'Root blocked at model');
 let b;
 try{
  await started;
  const current=await f.app.memory.read(gid);
  const forbidden=await fetch(base+'/understanding/versioned',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:current.revision,understanding:{...current.understanding,current_state:'Do not overwrite active root'}})});
  assert.equal(forbidden.status,403,'Core-managed Understanding cannot be manually overwritten');
  const patch=await fetch(base+'/sessions/'+child.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({contextWindow:4096,thinkMode:'off'})});
  assert.equal(patch.status,200,await patch.text());
  assert.equal(f.app.store.getSession(gid,child.id).contextWindow,4096);
  assert.notEqual(f.app.store.getSession(gid,main.id).contextWindow,4096);
  b=post(child.id,childId,'Child queued independently');
  let childTicket;
  for(let i=0;i<50;i++){
   childTicket=f.app.chatTickets.findRequest(gid,childId);
   if(childTicket)break;
   await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(childTicket?.status,'running','Child has independent durable admission while root is generating');
  assert.equal(f.app.chatTickets.findRequest(gid,rootId).status,'running');
  assert.equal(f.captured.length,1,'No second physical local generation while root holds model');
  const duplicate=await post(main.id,crypto.randomUUID(),'Another root request');
  assert.equal(duplicate.status,409);
  const replay=await post(child.id,rootId,'Root blocked at model');
  assert.equal(replay.status,409,'Another Session cannot reuse the root request identity');
  const input=await fetch(base+'/chat/requests/'+childId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({inputId:crypto.randomUUID(),attemptId:childTicket.attemptId,content:'Child steering only',deliveryMode:'queue'})});
  assert.equal(input.status,202,await input.text());
 }finally{release(); await Promise.allSettled([a,b].filter(Boolean));}
 const [ra,rb]=await Promise.all([a,b]);
 assert.equal(ra.status,200);assert.equal(rb.status,200);
 assert.match(await ra.text(),/event: done/);assert.match(await rb.text(),/event: done/);
 assert.equal(maxRunning,1);
 assert.equal(f.app.chatTickets.findRequest(gid,rootId).status,'completed');
 assert.equal(f.app.chatTickets.findRequest(gid,childId).status,'completed');
 assert.equal((await f.app.memory.readSession(gid,main.id)).revision,1);
 assert.equal((await f.app.memory.readSession(gid,child.id)).revision,1);
 assert.ok(f.app.store.messages(gid,child.id,20).some(m=>m.content==='Child steering only'));
 assert.ok(f.app.store.messages(gid,main.id,20).every(m=>m.content!=='Child steering only'));
 assert.ok(f.captured.some(context=>JSON.stringify(context).includes('Child steering only')),'Queued input reached the model');
});
for(const mode of ['force-stop','safe-pause'])test('Scoped '+mode+' cancels a queued child without stopping the root',async t=>{
 let release,enter;
 const gate=new Promise(r=>{release=r}),started=new Promise(r=>{enter=r});
 const f=await fixture(t,{enableScopedSessions:true,onAnalysis:async(_options,context)=>{
  if(context.newestMessage==='Root still working'){enter();await gate;}
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid),child=f.app.store.getSession(gid,f.sid);
 f.app.store.activateSessionExecution(gid);
 const base=f.base+'/api/groups/'+gid,rootId=crypto.randomUUID(),childId=crypto.randomUUID();
 const post=(url,body)=>fetch(base+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const root=post('/sessions/'+main.id+'/chat',{requestId:rootId,content:'Root still working',model:'mock',useTools:false});
 let branch;
 try{
  await started;
  branch=post('/sessions/'+child.id+'/chat',{requestId:childId,content:'Queue child',model:'mock',useTools:false});
  let ticket;
  for(let i=0;i<50;i++){ticket=f.app.chatTickets.findRequest(gid,childId);if(ticket?.userMessageId)break;await new Promise(r=>setTimeout(r,10));}
  assert.ok(ticket?.userMessageId);
  const answer=mode==='force-stop'?await post('/chat/requests/'+childId+'/stop',{attemptId:ticket.attemptId}):
   await post('/chat/requests/'+childId+'/input',{inputId:crypto.randomUUID(),attemptId:ticket.attemptId,content:'พักไว้ก่อนครับ'});
  assert.equal(answer.status,200,await answer.text());
  assert.equal(f.app.chatTickets.findRequest(gid,rootId).status,'running');
  for(let i=0;i<100;i++){
   if(['cancelled','paused'].includes(f.app.chatTickets.findRequest(gid,childId).status))break;
   await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(f.app.chatTickets.findRequest(gid,childId).status,mode==='force-stop'?'cancelled':'paused');
  assert.equal(f.app.chatTickets.findRequest(gid,rootId).status,'running');
  assert.equal(f.captured.length,1,'Queued child never entered provider');
 }finally{release();await Promise.allSettled([root,branch].filter(Boolean));}
 const answer=await root;assert.equal(answer.status,200);assert.match(await answer.text(),/event: done/);
 assert.equal(f.app.chatTickets.findRequest(gid,rootId).status,'completed');
 assert.equal((await f.app.memory.readSession(gid,main.id)).revision,1);
 assert.equal((await f.app.memory.readSession(gid,child.id)).revision,0);
});
test('Root model creates, launches, reads and follows up a persistent child through the real Core Chat entry',{timeout:15000},async t=>{
 let created,firstRequest,secondRequest,reads=0,phase='list',firstReport;
 const admissions=[];
 const f=await fixture(t,{enableScopedSessions:true,
  onAction:options=>{
   assert.ok(!options.tools?.some(x=>x.function.name==='nori_create_subagent'));
   const text=JSON.stringify(options.messages);
   return text.includes('Second delegated assignment')?'Second child evidence BETA_42':'First child evidence ALPHA_17';
  },
  onAgentAction:(options,n)=>{
   const defs=options.tools.map(x=>x.function.name);
   assert.ok(defs.includes('nori_create_subagent')&&defs.includes('nori_start_subagent'));
   const latest=options.messages.filter(x=>x.role==='tool').at(-1);
   const result=latest?JSON.parse(latest.content):null;
   if(phase==='list'){phase='create';return tool('nori_list_subagents',{});}
   if(phase==='create'){
    assert.ok(result.children.some(x=>x.id===f.sid),'User-created child visible');
    phase='start1';return tool('nori_create_subagent',{title:'Research child',useTools:false});
   }
   if(phase==='start1'){
    assert.equal(result.status,'created',JSON.stringify(result));
    created=result.session.id;phase='steer1';
    return tool('nori_start_subagent',{sessionId:created,content:'First delegated assignment'});
   }
   if(phase==='steer1'){
    assert.equal(result.status,'admitted',JSON.stringify(result));firstRequest=result.requestId;admissions.push(firstRequest);
    phase='steered';return tool('nori_steer_subagent',{sessionId:created,requestId:firstRequest,content:'Check the evidence carefully'});
   }
   if(phase==='steered'){
    assert.equal(result.status,'queued',JSON.stringify(result));
    phase='read1';return tool('nori_wait_subagent',{sessionId:created,requestId:firstRequest});
   }
   if(phase==='read1'){
    if(result.ticket?.status==='completed'){
     firstReport=result.messages.find(m=>m.role==='assistant')?.content;
     assert.match(firstReport,/ALPHA_17/);
     phase='read2';return tool('nori_start_subagent',{sessionId:created,content:'Second delegated assignment'});
    }
    throw new Error('Event-driven wait did not return a terminal child: '+JSON.stringify(result));
   }
   if(phase==='read2'){
    if(!secondRequest){assert.equal(result.status,'admitted',JSON.stringify(result));secondRequest=result.requestId;admissions.push(secondRequest);}
    else if(result.ticket?.status==='completed'){
     assert.ok(result.messages.some(m=>m.role==='assistant'&&m.content.includes('BETA_42')));
     phase='done';return {content:'Root evaluated both child reports: ALPHA_17 and BETA_42 are reported, not independently verified.',tool_calls:[]};
    }
    assert.ok(++reads===1,'Second child wait must produce terminal data in one call, without polling');
    return tool('nori_wait_subagent',{sessionId:created,requestId:secondRequest});
   }
   throw new Error('Unexpected root generation phase '+phase);
  }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid);
 f.app.store.activateSessionExecution(gid);
 const output=await f.chat('Delegate research and follow up with evidence',true,main.id);
 assert.match(output,/event: done/);
 assert.equal(phase,'done',output.slice(-1000));
 assert.equal(admissions.length,2);
 assert.equal(f.app.store.getSession(gid,created).parentSessionId,main.id);
 assert.equal((await f.app.memory.readSession(gid,created)).revision,2);
 assert.equal((await f.app.memory.readSession(gid,main.id)).revision,1);
 for(const id of admissions)assert.equal(f.app.chatTickets.findRequest(gid,id).status,'completed');
 const messages=f.app.store.messages(gid,created,10);
 assert.equal(messages.filter(m=>m.role==='user').length,3);
 assert.ok(messages.filter(m=>m.role==='user').every(m=>m.delegatedBySessionId===main.id&&m.content.includes('root Session')));
 assert.ok(messages.some(m=>m.content.includes('Check the evidence carefully')));
 const activity=f.app.store.activityPage(gid,main.id,{limit:100}).events;
 assert.ok(activity.some(e=>e.event==='subagent_control'&&e.operation==='start'&&e.targetSessionId===created));
 assert.ok(activity.some(e=>e.event==='subagent_control'&&e.operation==='child_terminal'&&e.status==='completed'));
 assert.equal(activity.filter(e=>e.operation==='wait'&&e.status==='waiting').length,2);
});
test('Root model can safely pause and force-stop a user-created child using exact ticket control',{timeout:15000},async t=>{
 let phase='start',requestId,firstId,secondId,reads=0;
 const f=await fixture(t,{enableScopedSessions:true,onAgentAction:options=>{
  const result=options.messages.filter(x=>x.role==='tool').at(-1);
  const value=result?JSON.parse(result.content):null;
  if(phase==='start'){phase='pause';return tool('nori_start_subagent',{sessionId:f.sid,content:'Work to pause'});}
  if(phase==='pause'){
   assert.equal(value.status,'admitted',JSON.stringify(value));requestId=firstId=value.requestId;phase='pauseRequested';
   return tool('nori_pause_subagent',{sessionId:f.sid,requestId});
  }
  if(phase==='pauseRequested'){assert.equal(value.status,'pause_requested',JSON.stringify(value));phase='readPause';}
  else if(phase==='readPause'&&value.ticket?.status==='paused'){
   phase='stop';return tool('nori_start_subagent',{sessionId:f.sid,content:'Work to stop'});
  }
  else if(phase==='stop'){
   assert.equal(value.status,'admitted',JSON.stringify(value));requestId=secondId=value.requestId;phase='stopRequested';
   return tool('nori_stop_subagent',{sessionId:f.sid,requestId});
  }
  else if(phase==='stopRequested'){assert.equal(value.status,'stop_requested',JSON.stringify(value));phase='readStop';}
  else if(phase==='readStop'&&value.ticket?.status==='cancelled'){
   phase='done';return {content:'Child paused and stopped as requested; root remained active.',tool_calls:[]};
  }
  assert.ok(++reads<20,'Child control must settle independently');
  return tool('nori_read_subagent',{sessionId:f.sid,requestId});
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid);
 f.app.store.activateSessionExecution(gid);
 f.app.store.updateSession(gid,f.sid,{useTools:false});
 const output=await f.chat('Manage the existing child and verify its control state',true,main.id);
 assert.match(output,/event: done/);
 assert.equal(phase,'done');
 assert.equal(f.app.chatTickets.findRequest(gid,firstId).status,'paused');
 assert.equal(f.app.chatTickets.findRequest(gid,secondId).status,'cancelled');
 assert.equal((await f.app.memory.readSession(gid,main.id)).revision,1);
 const events=f.app.store.activityPage(gid,main.id,{limit:100}).events;
 assert.ok(events.some(e=>e.operation==='pause'&&e.childRequestId===firstId));
 assert.ok(events.some(e=>e.operation==='stop'&&e.childRequestId===secondId));
});
test('Pausing root event wait leaves headless child tool running until its own durable completion',{timeout:15000},async t=>{
 let release,enter,childRequest,rootRounds=0;
 const gate=new Promise(r=>{release=r}),entered=new Promise(r=>{enter=r});
 const f=await fixture(t,{enableScopedSessions:true,onToolDispatch:async(name)=>{
   if(name==='git_status'){enter();await gate;}
 },onAgentAction:(options,n)=>{
   const system=options.messages[0].content;
   if(system.includes('This work was assigned by the root Session')){
    if(n===0)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
    if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:f.root}});
    return {content:'Child read finished after root paused',tool_calls:[]};
   }
   rootRounds++;
   if(rootRounds===1)return tool('nori_start_subagent',{sessionId:f.sid,content:'Inspect repository status'});
   if(rootRounds===2){
    const last=JSON.parse(options.messages.filter(x=>x.role==='tool').at(-1).content);
    assert.equal(last.status,'admitted');childRequest=last.requestId;
    return tool('nori_wait_subagent',{sessionId:f.sid,requestId:childRequest});
   }
   throw Error('Root should not use a new model round while waiting');
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid);
 f.app.store.activateSessionExecution(gid);
 f.app.store.updateSession(gid,f.sid,{useTools:true});
 const base=f.base+'/api/groups/'+gid,rootRequest=crypto.randomUUID();
 const post=(url,body)=>fetch(base+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const root=post('/sessions/'+main.id+'/chat',{requestId:rootRequest,content:'Start child and wait for its report',model:'mock',useTools:true});
 try{
  await entered;
  for(let i=0;i<50&&!f.app.store.activityPage(gid,main.id).events.some(e=>e.operation==='wait'&&e.status==='waiting');i++)
   await new Promise(r=>setTimeout(r,10));
  assert.ok(f.app.store.activityPage(gid,main.id).events.some(e=>e.operation==='wait'&&e.status==='waiting'));
  const rootTicket=f.app.chatTickets.findRequest(gid,rootRequest);
  assert.equal((await post('/chat/requests/'+rootRequest+'/input',{inputId:crypto.randomUUID(),attemptId:rootTicket.attemptId,content:'พักไว้ก่อนครับ'})).status,200);
  const res=await root;
  assert.match(await res.text(),/event: paused/);
  assert.equal(f.app.chatTickets.findRequest(gid,rootRequest).status,'paused');
  assert.equal(f.app.chatTickets.findRequest(gid,childRequest).status,'running');
  assert.equal(rootRounds,2);
 }finally{release();}
 for(let i=0;i<100&&f.app.chatTickets.findRequest(gid,childRequest).status==='running';i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(f.app.chatTickets.findRequest(gid,childRequest).status,'completed');
 assert.equal((await f.app.memory.readSession(gid,f.sid)).revision,1);
 assert.ok(f.app.store.messages(gid,f.sid,10).some(m=>m.role==='assistant'&&m.content.includes('Child read finished')));
});
test('Opt-in Group parallel execution reaches two different configured local models through actual Chat Core',{timeout:12000},async t=>{
 const first=Promise.withResolvers(),both=Promise.withResolvers(),release=Promise.withResolvers();
 let entered=0;const models=new Set();
 const f=await fixture(t,{enableScopedSessions:true,modelIds:['mock','mock-child'],onAnalysis:async options=>{
   entered++;models.add(options.model);first.resolve();if(entered===2)both.resolve();await release.promise;
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid);
 f.app.store.activateSessionExecution(gid);
 const base=f.base;
 const settings=await fetch(base+'/api/providers/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2}}})});
 assert.equal(settings.status,200);
 const workspace=f.app.store.getWorkspace(gid);
 const update=await fetch(base+'/api/groups/'+gid+'/workspace',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:workspace.revision,executionMode:'parallel'})});
 assert.equal(update.status,200);
 f.app.store.updateSession(gid,f.sid,{model:'mock-child'});
 const a=f.chat('Parallel root',false,main.id);
 let b;
 try{
  await first.promise;
  b=f.chat('Parallel child',false,f.sid,'mock-child');
  await Promise.race([both.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Second generation did not enter configured local pool')),1500))]);
  assert.equal(entered,2);assert.deepEqual([...models].sort(),['mock','mock-child']);
  const state=await (await fetch(base+'/api/groups/'+gid+'/sessions/'+f.sid+'/runtime-state')).json();
  assert.equal(state.execution.groupExecutionMode,'parallel');
  assert.equal(state.execution.generationScheduling.state,'generating');
 }finally{release.resolve();await Promise.allSettled([a,b].filter(Boolean));}
 assert.match(await a,/event: done/);assert.match(await b,/event: done/);
});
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
test('Direct Chat persists total response duration and streams its model-round timing',async t=>{
 let inputBytes=0;
 const f=await fixture(t,{workIntent:'conversation',onAction:options=>{
  options.onRequest?.();
  inputBytes=Buffer.byteLength(JSON.stringify(options.messages));
  options.onUsage?.({promptTokens:120,completionTokens:18,cachedPromptTokens:40,reasoningTokens:5,
   providerTimingMs:{promptEvalMs:2,generationMs:3}});
  options.onToken?.('Hello from Nori');return 'Hello from Nori';
 }});
 const output=await f.chat('Hello',false);
 const timings=[...output.matchAll(/event: model_round_timing\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 const usage=[...output.matchAll(/event: model_round_usage\s+data: (.+)/g)].map(match=>JSON.parse(match[1])).filter(item=>item.usageReports>0);
 assert.equal(timings.length,1);
 assert.equal(timings[0].round,1);
 assert.ok(Number.isSafeInteger(timings[0].durationMs)&&timings[0].durationMs>=0);
 const assistant=f.app.store.messages(f.group.id,f.sid).findLast(message=>message.role==='assistant');
 assert.ok(Number.isSafeInteger(assistant.durationMs)&&assistant.durationMs>=0);
 assert.deepEqual(assistant.modelRoundTimings,[timings[0]]);
 assert.equal(timings[0].inputAttempts.length,1);
 assert.equal(timings[0].inputAttempts[0].messagesBytes,inputBytes);
 assert.equal(timings[0].inputAttempts[0].toolCount,0);
 assert.equal(timings[0].inputAttempts[0].measurement,'core_json_utf8');
 assert.deepEqual(usage,[{round:1,provider:'ollama',model:'mock',usageReports:1,promptTokens:120,completionTokens:18,
  providerRequests:1,providerRetries:0,requestAttempts:1,requestCountSource:'provider_callback',retryCountSource:'provider_callback',cachedPromptTokens:40,cachedPromptReports:1,
  reasoningTokens:5,reasoningTokensReports:1,providerTimingMs:{promptEvalMs:2,generationMs:3}}]);
 assert.deepEqual(assistant.modelRoundUsage,usage);
});

test('Provider usage without onRequest records a lower-bound generation count and leaves retries unknown',async t=>{
 const f=await fixture(t,{workIntent:'conversation',onAction:options=>{
  options.onUsage?.({promptTokens:84,completionTokens:9});
  return 'Read-only response';
 }});
 const output=await f.chat('Hello',false);
 const usages=[...output.matchAll(/event: model_round_usage\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 const usage=usages.at(-1);
 assert.equal(usage.providerRequests,1);
 assert.equal(usage.providerRetries,null);
 assert.equal(usage.requestCountSource,'usage_callback_fallback');
 assert.equal(usage.retryCountSource,'not_observable');
 const assistant=f.app.store.messages(f.group.id,f.sid).findLast(message=>message.role==='assistant');
 assert.deepEqual(assistant.modelRoundUsage.at(-1),usage);
});

test('Pre-action Understanding Analysis has separate passive auxiliary-generation timing and usage',async t=>{
 let modelCallCount=0;
 const f=await fixture(t,{workIntent:'conversation',onChatOptions:()=>modelCallCount++,
  onAnalysis:options=>{
   options.onUsage?.({promptTokens:510,completionTokens:24,cachedPromptTokens:50,reasoningTokens:7,providerTimingMs:{promptEvalMs:4,generationMs:5}});
  },
  onAction:options=>{
   options.onRequest?.();
   options.onUsage?.({promptTokens:120,completionTokens:18});
   options.onToken?.('Hello from Nori');return 'Hello from Nori';
  }});
 const output=await f.chat('Hello',false);
 const auxiliary=[...output.matchAll(/event: model_auxiliary_generation\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 const analysisEvents=auxiliary.filter(item=>item.phase==='understanding_analysis');
 assert.ok(analysisEvents.length>=2,'Running and final auxiliary generation state must be streamed');
 const final=analysisEvents.at(-1);
 assert.equal(final.status,'completed');
 assert.equal(final.providerRequests,1);
 assert.equal(final.providerRetries,null);
 assert.equal(final.requestCountSource,'usage_callback_fallback');
 assert.equal(final.retryCountSource,'not_observable');
 assert.equal(final.usageReports,1);
 assert.equal(final.promptTokens,510);
 assert.equal(final.completionTokens,24);
 assert.equal(final.cachedPromptTokens,50);
 assert.equal(final.cachedPromptReports,1);
 assert.equal(final.reasoningTokens,7);
 assert.equal(final.reasoningTokensReports,1);
 assert.deepEqual(final.providerTimingReports,[{promptEvalMs:4,generationMs:5}]);
 assert.ok(Number.isSafeInteger(final.durationMs)&&final.durationMs>=0);
 assert.deepEqual(f.phases,['analysis','action','consolidation']);
 assert.equal(modelCallCount,3,'Passive observability must not add a model invocation');
 const assistant=f.app.store.messages(f.group.id,f.sid).findLast(message=>message.role==='assistant');
 assert.equal(assistant.modelAuxiliaryGenerations.length,2);
 assert.ok(assistant.modelAuxiliaryGenerations.every(item=>item.phase!=='agent'));
 assert.ok(assistant.modelAuxiliaryGenerations.every(item=>item.input?.measurement==='core_json_utf8'&&item.input.messagesBytes>0&&item.input.toolCount===0));
 assert.deepEqual(assistant.modelAuxiliaryGenerations.find(item=>item.phase==='understanding_analysis'),final);
});

test('Evidence-required analysis overrides inferred answer-first so authorized tool discovery is not rejected',async t=>{
 let firstTool=true;
 const f=await fixture(t,{answerFirst:true,evidenceRequired:true,onAgentAction:()=>{
  if(firstTool){firstTool=false;return tool('nori_find_plugins',{query:'LocalComputer'});}
  return {content:'No live tool outcome was returned.'};
 }});
 const output=await f.chat('Check the current system using available tools',true);
 assert.match(output,/event: agent_step\s+data: .*discover_plugins/);
 assert.ok(output.includes('event: done')||output.includes('event: error'));
 const actionCalls=f.phases.filter(phase=>phase==='action').length;
 assert.ok(actionCalls>=2&&actionCalls<=3,'Expected a bounded evidence retry, received '+actionCalls+' action calls');
});

for(const phase of ['analysis','consolidation'])test('Stop cancels foreground Ollama '+phase+' without a forced deadline', {timeout:10000},async t=>{
 const entered=Promise.withResolvers();
 const waitForStop=async options=>{
  entered.resolve();
  if(!options.signal.aborted)await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
  options.signal.throwIfAborted();
 };
 const f=await fixture(t,{...(phase==='analysis'?{onAnalysis:waitForStop}:{onConsolidation:(_payload,options)=>waitForStop(options)})});
 const root=f.base+'/api/groups/'+f.group.id, requestId=crypto.randomUUID(),ticket=root+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const response=await post(root+'/sessions/'+f.sid+'/chat',{requestId,content:'Hello',model:'mock',useTools:false});
 try{
  await entered.promise;
  const before=await (await fetch(ticket)).json();
  const stop=await post(ticket+'/stop',{attemptId:before.ticket.attemptId});
  assert.ok(stop.ok,await stop.text());
  const output=await response.text();assert.doesNotMatch(output,/Ollama error: The operation was aborted due to timeout/);
  const after=await (await fetch(ticket)).json();
  assert.equal(after.ticket.status,'cancelled');assert.equal(after.ticket.reason,'user_stop');
  assert.equal(f.invoked,0);assert.equal((await f.app.memory.read(f.group.id)).revision,0);
  assert.equal((await f.view()).current.phase,'interrupted');
  if(phase==='analysis'){
   const assistant=f.app.store.messages(f.group.id,f.sid).findLast(message=>message.role==='assistant');
   assert.equal(assistant.modelAuxiliaryGenerations[0].phase,'understanding_analysis');
   assert.equal(assistant.modelAuxiliaryGenerations[0].status,'interrupted');
  }
 }finally{await post(ticket+'/stop',{}).catch(()=>{});}
});

test('Closing the Chat SSE client does not cancel Core execution; the Assistant result and live Context persist',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const f=await fixture(t,{onAction:async options=>{
  options.onUsage?.({promptTokens:640,completionTokens:18});
  options.onThinking?.('Provider-exposed reasoning chunk from the mock model. '+'x'.repeat(600));
  entered.resolve();await release.promise;
  options.onToken?.('Background result persisted.');
  return 'Background result persisted.';
 }});
 const requestId=crypto.randomUUID(),controller=new AbortController();
 const responsePromise=fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/chat',{
  method:'POST',headers:{'content-type':'application/json'},signal:controller.signal,
  body:JSON.stringify({requestId,content:'Complete this after the browser disconnects',model:'mock',useTools:false})});
 const response=await responsePromise;assert.equal(response.status,200);
 await entered.promise;
 const liveThinking=f.app.store.activityPage(f.group.id,f.sid,{limit:20}).events.find(event=>event.event==='model_thinking');
 assert(liveThinking,'Provider-exposed Thinking must be durable while the model is still running');
 assert.equal(liveThinking.status,'partial');assert.equal(liveThinking.provider,'ollama');
 controller.abort();
 release.resolve();
 let messages=[];
 for(let attempt=0;attempt<60;attempt++){
  messages=f.app.store.messages(f.group.id,f.sid,20);
  if(messages.some(message=>message.role==='assistant'&&message.status==='complete'))break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 const assistant=messages.find(message=>message.role==='assistant'&&message.status==='complete');
 assert(assistant,'Core must finish and persist the Assistant result after the client disconnects');
 assert.equal(assistant.content,'Background result persisted.');
 const session=f.app.store.getSession(f.group.id,f.sid);
 assert.equal(session.status,'idle');
 assert.equal(session.lastUsage.promptTokens,640);
 assert.equal(session.lastContext.model,'mock');
 assert.equal(session.lastContext.recordedAt!==undefined,true);
 const runtime=await (await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/runtime-state')).json();
 assert.equal(runtime.execution.active,false);
 assert.equal(runtime.context.liveUsage.model,'mock');
 assert.equal(runtime.activity.events.some(event=>event.event==='model_thinking'),false,
  'Runtime State must not inject Thinking back into model context');
 const journal=await (await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/activity?limit=100')).json();
 const thinking=journal.events.filter(event=>event.event==='model_thinking');
 assert(thinking.length>=2,'Provider-exposed Thinking chunks and completion status must be persisted');
 assert.equal(thinking.at(-1).provider,'ollama');assert.equal(thinking.at(-1).model,'mock');
 assert.match(thinking[0].summary,/Provider-exposed reasoning chunk/);assert.equal(thinking.at(-1).status,'final');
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

test('Generated Chat output returns one verified receipt and one file per proposal',async t=>{
 const args={name:'summary.md',content:'# Work summary'};
 const f=await fixture(t,{onAgentAction:(options,n)=>{
  const outputs=options.messages.filter(message=>message.role==='tool').map(message=>JSON.parse(message.content));
  if(!n)return tool('nori_publish_attachment',{name:'missing.md'});
  if(n===1){assert.ok(outputs[0].error);return tool('nori_create_text_attachment',args);}
  if(n===2){assert.ok(outputs[1].attachment?.id);return tool('nori_create_text_attachment',args);}
  assert.equal(outputs[2].alreadyAttached,true);
  assert.deepEqual(outputs[2].attachment,outputs[1].attachment);
  return {content:'Summary attached',tool_calls:[]};
 }});
 const result=await f.chat('Create and attach a summary');
 assert.match(result,/event: done/);
 const state=await f.view();
 assert.equal(state.unresolved.length,0);
 assert.equal(state.recent.length,1,'Missing source and repeated publication must not create receipts');
 const [receipt]=state.recent;
 assert.equal(receipt.toolName,'nori_create_text_attachment');
 assert.equal(receipt.status,'succeeded');
 const answer=f.app.store.messages(f.group.id,f.sid).at(-1);
 assert.equal(answer.attachments.length,1);
 assert.equal(answer.attachments[0].id,receipt.externalActionId);
 assert.match(await (await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+
  '/attachments/'+receipt.externalActionId+'/download')).text(),/^# Work summary$/);
});

test('Unconfirmed Chat attachment publication leaves the file identifiable and blocks replay',async t=>{
 const args={name:'summary.md',content:'# Pending summary'};
 const f=await fixture(t,{onAgentAction:(options,n)=>n<2?tool('nori_create_text_attachment',args):
  {content:'Attempted publication',tool_calls:[]}});
 const rename=fs.promises.rename;
 let publications=0;
 t.mock.method(fs.promises,'rename',async(source,target)=>{
  if(!path.basename(source).startsWith('.upload-'))return rename(source,target);
  publications++;
  const state=await f.view();
  assert.equal(state.unresolved[0].status,'dispatching');
  assert.equal(state.unresolved[0].externalActionId,path.basename(target));
  await rename(source,target);
  throw new Error('Publication acknowledgement lost after atomic rename');
 });
 const result=await f.chat('Create and attach a summary');
 assert.match(result,/event: failed/);
 const state=await f.view();
 assert.equal(state.unresolved.length,1);
 const [receipt]=state.unresolved;
 assert.equal(receipt.status,'uncertain');
 assert.equal(receipt.pluginId,'ChatAttachments');
 assert.equal(publications,1);
 const response=await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+
  '/attachments/'+receipt.externalActionId+'/download');
 assert.equal(response.status,200);
 assert.equal(await response.text(),args.content);
 assert.equal(f.app.store.messages(f.group.id,f.sid).at(-1).attachments,undefined);
});
test('Live steering is durable, reanalyzed in the same turn and fenced during final consolidation', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),consolidating=Promise.withResolvers(),finish=Promise.withResolvers();
 const realTimeout=AbortSignal.timeout.bind(AbortSignal);
 const deadline=t.mock.method(AbortSignal,'timeout',ms=>realTimeout(ms===120000?10:ms));
 let calls=0,seen;
 const f=await fixture(t,{
  onAnalysis:async options=>{await new Promise(resolve=>setTimeout(resolve,35));options.signal.throwIfAborted();},
  onAction:async options=>{
   if(++calls===1){entered.resolve();await release.promise;return 'Stale draft';}
   assert.match(options.messages[0].content,/Understand: Keep Windows only/);
   assert.equal(options.messages.at(-1).content,'Keep Windows only');
   return 'Revised response';
  },
  onConsolidation:async (payload,options)=>{await new Promise(resolve=>setTimeout(resolve,35));options.signal.throwIfAborted();seen=payload;consolidating.resolve();await finish.promise;}
 });
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chatPromise=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Make it portable',model:'mock',useTools:false})}).then(r=>r.text());
 async function input(content,id=crypto.randomUUID()){const response=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,inputId:id})});return {status:response.status,body:await response.json()};}
 try{
  await entered.promise;
  const firstView=await f.view(),inputId=crypto.randomUUID();
  const accepted=await input('Keep Windows only',inputId);
  assert.equal(accepted.status,202);
  assert.equal((await input('Keep Windows only',inputId)).status,200,'Idempotent live input');
  const life=await f.app.memory.lifecycle(f.group.id);
  assert.equal(life.pendingInputs(firstView.current.turnId).length,1);
  assert.equal(life.pendingInputs(firstView.current.turnId)[0].userId,accepted.body.message.id);
  release.resolve();
  await consolidating.promise;
  assert.equal((await input('Too late')).status,409);
  const view=await f.view();
  assert.equal(view.current.turnId,firstView.current.turnId);
  assert.equal(view.previous,null);
  assert.equal(view.current.phase,'consolidating');
  assert.equal(view.current.analysis.interpretation,'Understand: Keep Windows only');
  assert.equal(seen.recent.at(-1).userReported,'Keep Windows only');
  assert.equal(seen.recent.at(-1).outcome,'considered_in_interaction');
  finish.resolve();
  const output=await chatPromise;
  assert.match(output,/Revised response/);
  assert.doesNotMatch(output,/Stale draft/);
  assert.equal((await f.view()).current.phase,'completed');
  assert.equal(life.pendingCount(),0);
  assert.deepEqual(f.phases,['analysis','action','analysis','action','consolidation']);
  assert.equal(deadline.mock.calls.filter(c=>c.arguments[0]===120000).length,0);
  assert.ok((await f.app.memory.read(f.group.id)).source_refs.includes('user-message:'+accepted.body.message.id));
 }finally{release.resolve();finish.resolve();await chatPromise.catch(()=>{});}
});

test('Live input cancels an obsolete mutation draft before dispatch and reanalyzes the revised goal', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let proposals=0;
 const f=await fixture(t,{onAgentAction:async(options,n)=>{
  if(n!==3)return null;
  if(++proposals===1){entered.resolve();await release.promise;return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:'fixture',message:'Obsolete'}});}
  assert.match(options.messages[0].content,/Understand: Do not commit/);
  return {content:'Commit cancelled by updated request.',tool_calls:[]};
 }});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chatPromise=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Make the fixture commit',model:'mock',useTools:true})}).then(r=>r.text());
 try{
  await entered.promise;
  const response=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Do not commit',inputId:crypto.randomUUID()})});
  assert.equal(response.status,202);
  release.resolve();
  const output=await chatPromise;
  assert.match(output,/Commit cancelled by updated request/);
  assert.equal(f.invoked,0);
  assert.equal(f.captured.at(-1).newestMessage,'Do not commit');
  assert.equal((await f.view()).current.phase,'completed');
  assert.equal((await f.app.memory.lifecycle(f.group.id)).pendingCount(),0);
 }finally{release.resolve();await chatPromise.catch(()=>{});}
});

test('Existing legacy tasks migrate to Core receipts and normal continuation never resumes a Task run',async t=>{
 const f=await fixture(t),{app,group,sid,root}=f;
 const task=app.durable.create(group.id,{goal:'Legacy fixture goal',sessionId:sid,steps:['Commit fixture','Inspect next change']});
 const run=app.durable.startTurn(group.id,task.id,sid);
 const action={pluginId:'LocalComputer',toolName:'git_commit',risk:'git-mutation',args:{message:'Fixture',repo_path:root}};
 const first=app.durable.beforeAction(group.id,task.id,run.runId,action);
 app.durable.actionState(group.id,task.id,run.runId,first.id,'dispatching');
 app.durable.actionState(group.id,task.id,run.runId,first.id,'succeeded',{externalActionId:crypto.randomUUID()});
 const second=app.durable.beforeAction(group.id,task.id,run.runId,{...action,args:{repo_path:root,message:'Unknown'}});
 app.durable.actionState(group.id,task.id,run.runId,second.id,'dispatching');
 app.durable.finishTurn(group.id,task.id,run.runId,{result:'interrupted'});
 const original=app.durable.get(group.id,task.id);
 let view=await f.view();
 assert.equal(view.legacyTasks.length,1);
 assert.equal(view.legacyTasks[0].goal,'Legacy fixture goal');
 assert.equal(view.unresolved[0].id,second.id);
 assert.equal(view.unresolved[0].legacyTaskId,task.id);
 assert.equal((await f.view(f.other.id)).legacyTasks.length,0);
 await f.chat('ทำต่อ');assert.equal(f.invoked,0);
 assert.match(f.captured.at(-1).understanding,/Legacy fixture goal/);
 const review=await fetch(f.base+'/api/groups/'+group.id+'/understanding/effects/'+second.id+'/review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'not_executed',note:'Operator verified no second commit occurred'})});
 assert.equal(review.status,200);
 await f.chat('ทำต่อ');assert.equal(f.invoked,0,'Imported completed receipt blocks canonical duplicate');
 assert.deepEqual(app.durable.get(group.id,task.id),original,'Legacy source remains unchanged');
 assert.equal((await f.view()).unresolved.length,0);
 assert.equal(await app.memory.countUnresolved(),0);
 const create=await fetch(f.base+'/api/groups/'+group.id+'/tasks',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({goal:'New legacy task'})});
 assert.equal(create.status,409);
 assert.equal(app.durable.list(group.id).length,1);
});

test('Long Core interaction checkpoints work before final response without restarting or creating a Task',async t=>{
 let readCount=0,checkpointSeen=false;
 const f=await fixture(t,{onAgentAction:async(options,n)=>{
  if(n===0)return tool('nori_find_plugins',{query:'local computer'});
  if(n===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
  if(n<13){readCount++;return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:'fixture'}});}
  const view=await f.view();
  assert.equal(view.current.phase,'acting');
  assert.equal(view.current.workCheckpoint.roundsCompleted,12);
  const work=await f.app.memory.readWork(f.group.id);
  assert.equal(work.exists,true);
  assert.match(work.understanding.evidence.at(-1).claim,/not proof of project completion/);
  checkpointSeen=true;
  return {content:'Reviewed long interaction',tool_calls:[]};
 }});
 const output=await f.chat('Inspect repeatedly for testing');
 assert.equal(readCount,10);
 assert.ok(checkpointSeen);
 assert.match(output,/event: understanding_work_checkpoint/);
 assert.match(output,/Reviewed long interaction/);
 assert.equal(f.app.durable.list(f.group.id).length,0);
 assert.equal((await f.view()).current.workCheckpoint.roundsCompleted,12);
});

test('Native context pressure renews Core work within the same Session without replay or rotating Analysis',async t=>{
 let round=0,originTurn=null,firstSuccessor=null;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async(options,n)=>{
  round++;
  options.onUsage?.({promptTokens:[5,7].includes(round)?30000:2500,completionTokens:30});
  if(round===1)return tool('nori_find_plugins',{query:'local computer'});
  if(round===2)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(round===3)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(round===4){originTurn=(await f.view()).current.turnId;return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'First'}});}
  if(round===5||round===7)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Discarded '+round}});
  if(round===6){
   firstSuccessor=options.sessionId;
   assert.equal(firstSuccessor,f.sid);
   assert.match(options.messages[0].content,/preceding unexecuted tool proposal was discarded/);
   assert.equal(options.messages.at(-1).content,'Finish the two fixture changes');
   assert.equal((await f.view()).current.turnId,originTurn);
   assert.equal((await f.view()).previous,null);
   assert.equal(n,0,'Old tool dialogue was compacted');
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Second'}});
  }
  if(round===8){
   assert.equal(options.sessionId,firstSuccessor);
   assert.match(options.messages[0].content,/2 settled broker receipts/);
   // The exact first effect remains fenced after two transfers.
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{message:'First',repo_path:f.root}});
  }
  return {content:'Finished the two fixture changes',tool_calls:[]};
 }});
 const output=await f.chat('Finish the two fixture changes');
 assert.equal(f.invoked,2);
 const handoffs=[...output.matchAll(/event: round_continued\s+data: (.+)/g)].map(x=>JSON.parse(x[1]));
 assert.equal(handoffs.length,2,output);
 const usageEvents=[...output.matchAll(/event: context_usage_live\s+data: (.+)/g)].map(x=>JSON.parse(x[1]));
 assert.ok(usageEvents.some(x=>x.estimated&&x.round===1));
 assert.ok(usageEvents.some(x=>!x.estimated&&x.round===3));
 assert.ok(usageEvents.at(-1).understandingTokens>0);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).lastContext.round,3);
 assert.match(output,/event: done/);
 const last=handoffs.at(-1).sessionId,view=await f.view();
 assert.equal(view.current.turnId,originTurn);
 assert.equal(view.current.sessionId,last);
 assert.equal(view.current.phase,'completed');
 assert.equal(view.previous,null);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).status,'idle');
 assert.equal(f.app.store.getSession(f.group.id,firstSuccessor).status,'idle');
 assert.equal(f.app.store.getSession(f.group.id,last).status,'idle');
 assert.deepEqual(f.app.durable.list(f.group.id),[]);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.equal(f.app.store.messages(f.group.id,last,1).at(-1).role,'assistant');
 assert.equal((await f.app.memory.read(f.group.id)).revision,1);
 await f.chat('Hello again',false,last);
 assert.equal((await f.view()).previous.turnId,originTurn);
});
test('Native context pressure cannot transfer an uncertain mutation or dispatch the next draft',async t=>{
 let round=0;
 const f=await fixture(t,{uncertain:true,activeWindow:32768,onAgentAction:async(options,n)=>{
  round++;options.onUsage?.({promptTokens:round>=5?30000:2000,completionTokens:10});
  if(round>=5)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Do not execute'}});
 }});
 const output=await f.chat('Perform fixture');
 assert.equal(f.invoked,1);
 assert.doesNotMatch(output,/event: session_continued/);
 assert.match(output,/event: failed/);
 assert.equal((await f.view()).unresolved.length,1);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});

test('First near-limit tool proposal can renew with no settled external effects',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;
  options.onUsage?.({promptTokens:round===1?30000:2000,completionTokens:20});
  if(round===1)return tool('nori_find_plugins',{query:'local computer'});
  assert.equal(options.sessionId,f.sid);
  assert.match(options.messages[0].content,/0 settled broker receipts/);
  return {content:'Recovered first round',tool_calls:[]};
 }});
 const output=await f.chat('Inspect without changing anything');
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 assert.equal(f.invoked,0);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});
test('Fresh prompt pressure is reported separately from transient round pressure without a new Session',async t=>{
 const f=await fixture(t,{activeWindow:4096,onAgentAction:async options=>{
  options.onUsage?.({promptTokens:3900,completionTokens:20});
  return tool('nori_find_plugins',{query:'local computer'});
 }});
 const output=await f.chat('Inspect within a tiny context');
 assert.match(output,/event: context_pressure/);
 assert.match(output,/fresh_context_pressure/);
 assert.match(output,/event: paused/);
 assert.doesNotMatch(output,/event: session_continued/);
 assert.equal(f.invoked,0);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});

test('Model-requested renewal persists a bounded work handoff and resumes the original turn without native usage',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;
  assert.equal(options.tools.some(x=>x.function.name==='nori_continue_execution'),true,'Renewal control remains visible; Core gates redundant use until new settled work');
  if(round===1)return tool('nori_continue_execution',{progress:'Reviewed requirements',nextStep:'Inspect current files'});
  assert.equal(options.sessionId,f.sid);
  assert.match(options.messages[0].content,/Reviewed requirements/);
  assert.match(options.messages[0].content,/explicit nori_continue_execution control request has already SUCCEEDED/);
  assert.match(options.messages[0].content,/any instruction to call nori_continue_execution for the previous context has been fulfilled/);
  assert.match(options.messages[0].content,/Inspect current files/);
  assert.match(options.messages[0].content,/unverified interpretation/);
  const current=(await f.view()).current;
  assert.equal(current.workCheckpoint.handoff.nextStep,'Inspect current files');
  const saved=await f.app.memory.readWork(f.group.id);
  assert.match(saved.understanding.current_state,/Model-reported work handoff/);
  return {content:'Completed the fixture',tool_calls:[]};
 }});
 const output=await f.chat('Continue the authorized work');
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 assert.equal(round,2);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});

test('A duplicate write blocked before dispatch does not prevent context renewal or replay a settled effect',async t=>{
 let round=0;
 const write=()=>tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Apply exactly once'}});
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  switch(++round){
   case 1:return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
   case 2:return write();
   case 3:return write();
   case 4:return tool('nori_continue_execution',{progress:'First effect completed',nextStep:'Check the existing receipt'});
   case 5:
    assert.equal(options.sessionId,f.sid);
    assert.match(options.messages[0].content,/"status":"blocked"/);
    return write();
   default:return {content:'Continued safely in the same Session',tool_calls:[]};
  }
 }});
 const output=await f.chat('Make the fixture change once, then continue');
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 assert.doesNotMatch(output,/unsettled_evidence/);
 assert.equal(f.invoked,1);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.deepEqual((await f.view()).unresolved,[]);
});

test('Repeated Ollama tool-call parse errors persist a paused Chat Ticket with existing effect evidence',async t=>{
 let failures=0;
 const f=await fixture(t,{onAgentAction:async(_options,n)=>{
  if(n===4){failures++;throw Object.assign(new Error('Ollama tool-call XML error'),{code:'OLLAMA_TOOL_CALL_XML'});}
 }});
 const output=await f.chat('Make one fixture change and finish');
 assert.match(output,/event: paused/);
 assert.match(output,/provider_tool_format/);
 assert.equal(failures,2);
 assert.equal(f.invoked,1);
 const assistant=f.app.store.messages(f.group.id,f.sid,1).at(-1);
 assert.equal(assistant.status,'paused');
 assert.equal(assistant.agentTrace[0].status,'success');
 assert.equal((await f.view()).current.phase,'paused');
});

test('Length-limited agent response renews safely instead of reporting incomplete work as done',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;
  options.onUsage?.({promptTokens:round===1?30000:2000,completionTokens:20});
  if(round===1)return {content:'Partial answer',tool_calls:[],finishReason:'length'};
  assert.equal(options.sessionId,f.sid);
  return {content:'Completed after renewal',tool_calls:[]};
 }});
 const output=await f.chat('Inspect and finish');
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 assert.equal(round,2);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});
test('Output-token limit below context threshold pauses instead of claiming completion or looping',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;
  options.onUsage?.({promptTokens:2000,completionTokens:100});
  return {content:'Incomplete answer',tool_calls:[],finishReason:'length'};
 }});
 const output=await f.chat('Finish the task');
 assert.match(output,/event: paused/);
 assert.doesNotMatch(output,/event: round_continued/);
 assert.equal(round,1);
});

test('Fresh context pressure includes actual exposed schemas even with the compact presentation',async t=>{
 let round=0;
 // 8K now fits the compact projection; 4K still needs a genuine fit guard.
 const f=await fixture(t,{activeWindow:4096,onAgentAction:async options=>{
  round++;
  if(round===1)return tool('nori_continue_execution',{progress:'Reviewed request',nextStep:'Inspect current files'});
  return {content:'A renewal that should not fit',tool_calls:[]};
 }});
 const output=await f.chat('Inspect and finish within limited context');
 assert.ok(output.includes('event: context_pressure')&&output.includes('fresh_context_pressure'),'Fresh round must count the actual exposed tool schemas');
 assert.ok(!output.includes('event: round_continued'));
 assert.equal(round,1);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});

test('Plain Chat output limit preserves partial text but does not consolidate it as completed work',async t=>{
 const f=await fixture(t,{onAction:async options=>{
  options.onToken?.('Partial text');options.onUsage?.({promptTokens:100,completionTokens:10});options.onFinish?.('length');return 'Partial text';
 }});
 const output=await f.chat('Write a report',false);
 assert.ok(output.includes('event: paused'));
 assert.ok(!output.includes('event: done'));
 const last=f.app.store.messages(f.group.id,f.sid,1).at(-1);
 assert.equal(last.status,'paused');
 assert.match(last.content,/Partial text/);
});

test('Changed runtime window is rechecked after a prior renewal and reported in live usage',async t=>{
 let round=0,window=32768;
 const f=await fixture(t,{activeWindow:()=>window,onAgentAction:async options=>{
  round++;
  options.onUsage?.({promptTokens:round===1?30000:round===6?15000:2500,completionTokens:30});
  if(round===1)return tool('nori_find_plugins',{query:'local computer'});
  if(round===2)return tool('nori_find_plugins',{query:'local computer'});
  if(round===3)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(round===4)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(round===5)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'First authorized change'}});
  if(round===6){
   window=16384;
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Discard this proposal'}});
  }
  return {content:'Done',tool_calls:[]};
 }});
 const output=await f.chat('Make one fixture change and inspect it');
 const renewed=[...output.matchAll(/event: round_continued\s+data: (.+)/g)].map(x=>JSON.parse(x[1]));
 assert.equal(renewed.length,2,output.split("\n").filter(x=>x.includes("event:")||x.includes("context_pressure")||x.includes("tool_error")||x.includes("error:")).join("\n").slice(-4500));
 assert.equal(renewed[1].windowTokens,16384);
 assert.equal(f.invoked,1);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).lastContext.windowTokens,16384);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.match(output,/event: done/);
});

test('A length-limited pre-action Analysis is not accepted merely because its partial JSON parses',async t=>{
 const f=await fixture(t,{truncatedAnalysis:true});
 const output=await f.chat('Make one fixture change');
 assert.match(output,/event: failed/);
 assert.equal(f.invoked,0);
 assert.deepEqual(f.phases,['analysis']);
 assert.equal((await f.app.memory.read(f.group.id)).revision,0);
});
test('A length-limited semantic consolidation retains pending sources and the last saved revision',async t=>{
 const f=await fixture(t,{truncatedConsolidation:true});
 const output=await f.chat('Remember this synthetic user requirement',false);
 assert.match(output,/event: understanding_update\s+data: {"state":"deferred"}/);
 assert.equal((await f.view()).current.phase,'deferred');
 assert.equal((await f.app.memory.read(f.group.id)).revision,0);
 const life=await f.app.memory.lifecycle(f.group.id);
 assert.equal(life.pendingCount(),1);
});

test('Sustained same-session execution renews more than twelve times without replaying settled effects',async t=>{
 const count=14;
 let generation=0,renewalsObserved=0,settled=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  generation++;
  const system=options.messages[0].content;
  if(generation===1)return tool('nori_find_plugins',{query:'local computer'});
  if(generation===2)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(generation===3)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(generation===4){
   settled++;options.onUsage?.({promptTokens:2500,completionTokens:20});
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Synthetic change '+settled}});
  }
  if(generation%2===1){
   options.onUsage?.({promptTokens:30000,completionTokens:20});
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Discarded proposal '+generation}});
  }
  renewalsObserved++;
  assert.match(system,/Verified work checkpoint R/);
  assert.equal(options.sessionId,f.sid);
  assert.equal(options.messages.filter(m=>m.role==='tool').length,0);
  if(renewalsObserved===count)return {content:'All synthetic changes verified',tool_calls:[]};
  settled++;options.onUsage?.({promptTokens:2500,completionTokens:20});
  return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Synthetic change '+settled}});
 }});
 const output=await f.chat('Perform fourteen isolated synthetic changes and verify them');
 assert.equal((output.match(/event: round_continued/g)||[]).length,count);
 assert.equal(f.invoked,count);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.equal((await f.view()).current.phase,'completed');
 assert.equal(f.app.store.getSession(f.group.id,f.sid).lastContext.round,count+1);
 assert.match(output,/event: done/);
 assert.equal((await f.app.memory.verify(f.group.id)).valid,true);
});

test('A redundant explicit renewal gets one control acknowledgment without opening another context',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;options.onUsage?.({promptTokens:4600,completionTokens:50});
  if(round<=2)return tool('nori_continue_execution',{progress:'Reviewed request',nextStep:'Return the answer'});
  const last=options.messages.at(-1);
  assert.equal(last.role,'tool');
  assert.equal(JSON.parse(last.content).status,'already_continued');
  return {content:'Completed after control acknowledgment',tool_calls:[]};
 }});
 const output=await f.chat('Inspect and finish');
 assert.equal((output.match(/event: round_continued/g)||[]).length,1);
 assert.equal(round,3);
 assert.match(output,/event: done/);
 assert.equal(f.invoked,0);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
});
test('Repeated redundant control receives adaptive guidance until the model finds a feasible next approach',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;options.onUsage?.({promptTokens:4600,completionTokens:50});
  if(round<=6)return tool('nori_continue_execution',{progress:'Same request',nextStep:'No new work'});
  if(round===7){
   assert.match(JSON.parse(options.messages.at(-1).content).message,/investigate an alternative/);
   return tool('nori_change_strategy',{method:'abduction',reason:'The earlier approach was insufficient',experiment:'Compare independent alternative explanations'});
  }
  return {content:'Alternative completed',tool_calls:[]};
 }});
 const output=await f.chat('Inspect and finish');
 assert.equal((output.match(/event: round_continued/g)||[]).length,2);
 assert.equal(round,8);
 assert.doesNotMatch(output,/event: paused/);
 assert.match(output,/event: done/);
 assert.equal(f.invoked,0);
});

test('HTTP Core recalls successful tool experience across Sessions without replay or leaking argument values',async t=>{
 const observed=[];
 const f=await fixture(t,{experienceSchema:true,onAgentAction:async(options,n)=>{
  if(!n)return tool('nori_find_plugins',{query:'local computer'});
  if(n===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
  if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
  if(n===3){
   observed.push(JSON.parse(options.messages.filter(x=>x.role==='tool').at(-1).content));
   if(observed.length===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:f.root}});
   return {content:'Read the remembered tool method without invoking it again.',tool_calls:[]};
  }
  return {content:'Observed the current fixture status.',tool_calls:[]};
 }});
 assert.match(await f.chat('Inspect fixture status'),/event: done/);
 const session=f.app.store.createSession(f.group.id,'Fresh experience','mock');
 assert.match(await f.chat('Recall the method for inspecting status',true,session.id),/event: done/);
 const first=observed[0].tools.find(x=>x.name==='git_status'),second=observed[1].tools.find(x=>x.name==='git_status');
 assert.equal(first.experience,undefined);
 assert.deepEqual(second.experience,[{parameters:[{name:'repo_path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
 assert.ok(!JSON.stringify(second.experience).includes(f.root));
 assert.equal(f.app.store.listSessions(f.group.id).length,2);
 assert.equal(f.invoked,0,'No mutation was invoked');
});
test('HTTP Core changes research strategy across the same Session with no external effects',async t=>{
 let round=0;
 const f=await fixture(t,{activeWindow:32768,onAgentAction:async options=>{
  round++;
  options.onUsage?.({promptTokens:4600,completionTokens:50});
  assert.ok(options.tools.some(x=>x.function.name==='nori_change_strategy'));
  if(round>1)assert.match(options.messages[0].content,/A different strategy was checkpointed, not verified as successful/);
  if(round<=4)return tool('nori_change_strategy',{method:round===1?'first_principles':'experiment',reason:'Earlier approach needs another test',experiment:'Test alternative fixture '+round});
  return {content:'Synthetic alternative investigation complete',tool_calls:[]};
 }});
 const output=await f.chat('Explore alternative synthetic research methods');
 assert.equal((output.match(/event: round_continued/g)||[]).length,4);
 assert.equal(round,5);assert.equal(f.invoked,0);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 const lifecycle=await f.view();
 assert.equal(lifecycle.current.phase,'completed');
 assert.equal(lifecycle.current.workCheckpoint.handoff.strategy.method,'experiment');
 const historyUrl=f.base+'/api/groups/'+f.group.id+'/understanding/work-checkpoints?history=1&limit=2';
 const first=(await (await fetch(historyUrl)).json()).history;
 assert.equal(first.events.length,2);assert.equal(first.events[0].kind,'completed');
 assert.equal(first.events[0].resources.reportedCalls,5);assert.equal(first.events[0].resources.calls,7);
 assert.equal(first.events[0].resources.promptTokens,23000);assert.equal(first.events[0].resources.completionTokens,250);
 assert.equal(first.events[1].kind,'checkpoint');assert.equal(first.events[1].resources.reportedCalls,4);
 const second=(await (await fetch(historyUrl+'&before='+first.next)).json()).history;
 assert.equal(second.events[0].roundsCompleted,3);
 assert.equal(second.events[1].roundsCompleted,2);
 assert.match(output,/event: done/);
});

test('Exploration -> proposal -> agreed execution -> exploration uses one existing lifecycle per interaction',async t=>{
 const explore='I wonder if a research agent could discover connections.';
 const propose='Could we design a small prototype?';
 const agree='Yes, make the proposed fixture commit only.';
 const reflect='What might we learn from that result?';
 const f=await fixture(t,{onAgentAction:(options,n)=>{
  assert.match(options.messages[0].content,/Conversation is valuable in itself/i);
  assert.match(options.messages[0].content,/A hypothetical, a new idea or a possible next step is not permission/);
  assert.match(options.messages[0].content,/Use this workflow when useful/);
  assert.match(options.messages[0].content,/combine, revisit, or skip steps as appropriate/);
  const newest=options.messages.filter(m=>m.role==='user').at(-1)?.content;
  if(newest===agree)return null; // existing fixture exercises real broker/receipt path
  assert.ok([explore,propose,reflect].includes(newest),String(newest));
  assert.equal(n,0,'Exploratory turns do not dispatch any tool');
  return {content:newest===propose?'Proposal: make one fixture commit; not yet authorized.':'Explore an idea without starting work.',tool_calls:[]};
 }});
 for(const [i,message] of [explore,propose,agree,reflect].entries()){
  const response=await f.chat(message,true);
  assert.match(response,/event: done/);
  assert.equal(f.invoked,i>=2?1:0);
  assert.equal((await f.app.memory.read(f.group.id)).revision,i+1);
  assert.equal((await f.view()).current.phase,'completed');
  assert.deepEqual(f.app.durable.list(f.group.id),[]);
 }
 assert.equal(f.phases.filter(x=>x==='analysis').length,4);
 assert.equal(f.phases.filter(x=>x==='consolidation').length,4);
 assert.equal((await f.view()).recent.length,1);
 assert.equal((await f.view()).recent[0].status,'succeeded');
 assert.equal((await f.view()).unresolved.length,0);
});
test('An answer milestone persists once before authorized work, survives renewal, and shares the final ticket',async t=>{
 const answer='ข้อมูลที่มีตอนนี้: ได้ข้อสรุปเบื้องต้นแล้ว ผมจะตรวจ fixture ต่อ';
 let round=0;
 const f=await fixture(t,{expectMilestone:true,activeWindow:32768,onAgentAction:async options=>{
  assert.equal(options.sessionId,f.sid);
  round++;
  if(round===1||round===2)return tool('nori_publish_response',{content:answer});
  const [user,first]=f.app.store.messages(f.group.id,f.sid);
  assert.equal(user.role,'user');
  assert.equal(first.content,answer);
  assert.equal(first.status,'milestone');
  if(round===3)return tool('nori_continue_execution',{progress:'Answer delivered',nextStep:'Check fixture'});
  if(round===4){assert.match(options.messages[0].content,/Answers already delivered/);return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});}
  if(round===5)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Fixture'}});
  return {content:'ตรวจ fixture เสร็จแล้ว',tool_calls:[]};
 }});
 const output=await f.chat('ตรวจและ commit fixture ครับ');
 assert.equal(f.invoked,1);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.equal((output.match(/event: response_milestone/g)||[]).length,1);
 assert.ok(output.indexOf('event: response_milestone')<output.indexOf('event: tool_proposed'));
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 const [,first,last]=f.app.store.messages(f.group.id,f.sid);
 assert.equal(last.status,'complete');
 assert.notEqual(last.id,first.id);
 assert.equal(last.chatAttemptId,first.chatAttemptId);
 assert.equal(last.chatTicketId,first.chatTicketId);
 assert.equal(f.phases.filter(p=>p==='analysis').length,1);
 assert.equal(f.phases.filter(p=>p==='consolidation').length,1);
});

for(const scenario of [
 {content:'พักไว้ก่อนครับ เพราะจะตรวจอีกที',status:'paused',reason:'user_pause'},
 {content:'พอแล้วครับ',status:'cancelled',reason:'user_finished'},
 {status:'cancelled',reason:'user_stop'}
])test('Milestone stays durable after '+scenario.reason+' and the obsolete draft cannot dispatch',async t=>{
 const started=Promise.withResolvers();
 let round=0;
 const f=await fixture(t,{onAgentAction:async options=>{
  round++;
  if(round===1)return tool('nori_publish_response',{content:'Current answer; I will check the fixture.'});
  started.resolve();
  if(!options.signal.aborted)await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
  return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Stale'}});
 }});
 const root=f.base+'/api/groups/'+f.group.id,session=root+'/sessions/'+f.sid,ticket=root+'/chat/requests/'+crypto.randomUUID();
 const requestId=ticket.split('/').at(-1);
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const response=await post(session+'/chat',{requestId,content:'Answer and check the fixture',model:'mock'});
 await started.promise;
 const before=await (await fetch(ticket)).json();
 const {messages}=await (await fetch(session+'/messages')).json();
 assert.equal(messages.at(-1).status,'milestone');
 assert.equal(before.ticket.status,'running');
 const operator=await post(ticket+(scenario.content?'/input':'/stop'),{content:scenario.content,
  inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
 assert.ok(operator.ok,await operator.text());
 await response.text();
 const after=await (await fetch(ticket)).json();
 assert.equal(after.ticket.status,scenario.status);
 assert.equal(after.ticket.reason,scenario.reason);
 assert.equal(f.invoked,0);
 assert.deepEqual(f.phases,['analysis','action','action']);
 const replay=await (await fetch(session+'/messages?after='+messages[0].id+'&limit=1')).json();
 assert.equal(replay.messages[0].id,messages[1].id);
 assert.equal(replay.paging.hasMore,true);
 const {events}=await (await fetch(session+'/activity')).json();
 assert.deepEqual(events.map(x=>x.event),['response_milestone','turn_status']);
 assert.equal(events[0].messageId,messages[1].id);
 assert.deepEqual((await (await fetch(session+'/activity?after='+events[0].cursor)).json()).events,[events[1]]);
 assert.deepEqual((await (await fetch(session+'/activity?before='+events[1].id)).json()).events,[events[0]]);
 const other=f.app.store.createSession(f.other.id,'Other session','mock');
 const unrelated=f.base+'/api/groups/'+f.other.id+'/sessions/'+other.id+'/activity';
 assert.deepEqual((await (await fetch(unrelated)).json()).events,[]);
});

test('Provider inference is serial and an aborted queued request never starts',async t=>{
 const {createStore}=await import('../src/core/storage.js');
 const {createModelProviders}=await import('../src/core/model-providers.js');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-model-queue-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const gate=Promise.withResolvers(),entered=Promise.withResolvers();
 const calls=[];
 const provider=createModelProviders({store:createStore(root),ollama:{async chat({model}){
  calls.push(model);
  if(model==='first'){entered.resolve();await gate.promise;}
  return model;
 }}});
 const first=provider.chat({model:'first'});
 await entered.promise;
 const controller=new AbortController();
 const second=provider.chat({model:'cancelled',signal:controller.signal});
 const third=provider.chat({model:'third'});
 controller.abort();
 await assert.rejects(second,{name:'AbortError'});
 assert.deepEqual(calls,['first']);
 gate.resolve();
 assert.deepEqual(await Promise.all([first,third]),['first','third']);
 assert.deepEqual(calls,['first','third']);
});

for(const startTool of ['start_process','run_tests'])test('Stop requests termination for the owned '+startTool+' session',async t=>{
 const waiting=Promise.withResolvers(),runs=[];
 const owned='proc-12345-1';
 let round=0;
 const f=await fixture(t,{managedProcess(name,args){
  runs.push({name,args});
  const session={session_id:owned,running:true};
  if(name==='start_process')return report(session);
  if(name==='run_tests')return report({started:true,operation:'test',session});
  return report({status:'termination requested'});
 },onAgentAction:async options=>{
  round++;
  if(round===1)return tool('nori_find_tools',{pluginId:'LocalComputer',query:startTool});
  if(round===2)return tool('nori_use_tool',{pluginId:'LocalComputer',name:startTool,arguments:{program:'fixture'}});
  waiting.resolve();
  if(!options.signal.aborted)await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
  return {content:'Old generated draft',tool_calls:[]};
 }});
 const group=f.base+'/api/groups/'+f.group.id,session=group+'/sessions/'+f.sid;
 const requestId=crypto.randomUUID();
 const ticket=group+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const response=await post(session+'/chat',{requestId,content:'Start the managed fixture',model:'mock'});
 await waiting.promise;
 const stop=await (await post(ticket+'/stop',{})).json();
 assert.equal(stop.stopped,true);
 const output=await response.text();
 assert.match(output,/termination_requested/);
 assert.deepEqual(runs,[{name:startTool,args:{program:'fixture'}},{name:'terminate_process',args:{session_id:owned}}]);
 assert.equal((await f.view()).unresolved.length,0);
 assert.equal((await f.view()).recent.find(x=>x.toolName===startTool).managedSessionId,owned);
});

test('An explicit answer-first request publishes before discovery and uses the same authorized turn',async t=>{
 const early='I can explain the fixture now. I will check the current state next.';
 let round=0;
 const f=await fixture(t,{expectMilestone:true,onAgentAction:async options=>{
  round++;
  if(round===1){
   // The Analysis missed the explicit order. Core still preserves it.
   assert.ok(options.tools.some(x=>x.function.name==='nori_find_tools'),'Answer-first keeps the full stable tool surface visible');
   assert.match(options.messages[0].content,/reply now before investigating/i);
   assert.match(options.messages[0].content,/match the language of the latest user message/);
   assert.doesNotMatch(options.messages[0].content,/generally Thai/);
   assert.doesNotMatch(options.messages[0].content,/nori_find_tools/);
   // Some providers return a proposal despite receiving an empty tool list.
   return tool('nori_read_workspace_knowledge',{kind:'all'});
  }
  if(round===2){
   assert.ok(options.tools.some(x=>x.function.name==='nori_find_tools'),'Answer-first keeps the full stable tool surface visible');
   assert.equal(f.app.store.messages(f.group.id,f.sid).length,1);
   return {content:early,tool_calls:[]};
  }
  if(round===3){
   assert.ok(options.tools.some(x=>x.function.name==='nori_find_tools'));
   assert.ok(options.tools.some(x=>x.function.name==='nori_publish_response'),'Publication remains visible; Core reports whether a new milestone is currently eligible');
   assert.equal(f.app.store.messages(f.group.id,f.sid).at(-1).content,early);
   assert.equal(options.messages.at(-1).role,'user');
   assert.ok(options.messages[0].content.includes(early));
   return {content:'',tool_calls:[]};
  }
  if(round===4){
   assert.match(options.messages[0].content,/previous generation was empty/);
   return tool('nori_publish_response',{content:'I will begin looking for a tool now.'});
  }
  if(round===5)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
  if(round===6){
   assert.ok(options.tools.some(x=>x.function.name==='nori_publish_response'),'Publication remains visible during discovery; Core enforces milestone eligibility');
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:f.root,message:'Fixture'}});
  }
  assert.ok(options.tools.some(x=>x.function.name==='nori_publish_response'),'An observed outcome can support an additional reply');
  return {content:'The fixture operation was checked.',tool_calls:[]};
 }});
 const output=await f.chat('First answer briefly, then make and check the fixture commit');
 assert.equal(round,7);
 assert.equal(f.invoked,1);
 assert.match(output,/empty_reply/);
 assert.doesNotMatch(output,/begin looking for a tool now/);
 assert.equal((output.match(/event: response_milestone/g)||[]).length,1);
 assert.ok(output.indexOf('event: response_milestone')<output.indexOf('event: tool_proposed'));
 assert.match(output,/event: done/);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.equal(f.phases.filter(phase=>phase==='analysis').length,1);
});

test('Explicit answer timing recognizes direct Thai and English requests without treating ordinary dialogue as work',()=>{
 for(const text of [
  'First send me a short useful preliminary answer that includes what you will check next. Then actually read the fixture.',
  'Please give me a preliminary answer first, then check the current file.',
  'ขอคำตอบเบื้องต้นสั้น ๆ ก่อนครับ บอกด้วยว่าจะตรวจอะไร จากนั้นอ่านไฟล์จริง',
  'ช่วยตอบคร่าว ๆ ก่อน แล้วค่อยตรวจไฟล์ให้ด้วยครับ'
 ])assert.equal(requestsAnswerBeforeAction(text),true,text);
 for(const text of [
  'Hello, can we talk?', 'First answer briefly.', 'First check the files and then answer.',
  'If someone said “first answer, then inspect the file”, what would they mean?',
  'Do not answer first, then check it.', 'Give me a preliminary answer first, but do not then check the file.',
  'ขอคำตอบก่อนครับ', 'ตรวจไฟล์ก่อนแล้วค่อยตอบ', 'ถ้าผมบอกให้ตอบก่อนแล้วอ่านไฟล์จะเกิดอะไรขึ้น'
 ])assert.equal(requestsAnswerBeforeAction(text),false,text);
});

test('Conversation intent does not expose the milestone tool or spend a second action-model round',async t=>{
 let actionCalls=0;
 const answer='สวัสดีครับ ยินดีที่ได้คุยกันครับ';
 const f=await fixture(t,{workIntent:'conversation',evidenceRequired:false,onAgentAction:async options=>{
  actionCalls++;
  assert.ok(!options.tools.some(item=>item.function.name==='nori_publish_response'));
  return {content:answer,tool_calls:[]};
 }});
 const output=await f.chat('สวัสดีครับ',true);
 assert.equal(actionCalls,1,'A casual conversation should need one action-model generation, not a milestone/final pair');
 assert.doesNotMatch(output,/event: response_milestone/);
 const assistants=f.app.store.messages(f.group.id,f.sid).filter(message=>message.role==='assistant');
 assert.equal(assistants.length,1);
 assert.equal(assistants[0].content,answer);
 assert.equal(assistants[0].status,'complete');
});

test('An identical final answer promotes the published milestone into one completed message',async t=>{
 const answer='The short answer is confirmed.';
 const f=await fixture(t,{expectMilestone:true,onAction:async()=>answer,
  onAgentAction:async()=>({content:answer,tool_calls:[]})});
 const output=await f.chat('First answer briefly, then check the fixture.');
 assert.match(output,/event: response_milestone/);
 assert.match(output,/event: done/);
 const history=f.app.store.messages(f.group.id,f.sid);
 const assistants=history.filter(message=>message.role==='assistant');
 assert.equal(assistants.length,1);
 assert.equal(assistants[0].content,answer);
 assert.equal(assistants[0].status,'complete');
 assert.equal(assistants[0].chatTicketId!==undefined,true);
 assert.equal(assistants[0].chatAttemptId!==undefined,true);
  const doneBlock=output.split("\n\n").find(block=>block.startsWith('event: done'));
  const payloadLine=doneBlock.split("\n").find(line=>line.startsWith('data:'));
  const payload=JSON.parse(payloadLine.slice(5).trim());
 assert.equal(payload.assistant.id,assistants[0].id,'The final event must retain the milestone message identity');
});

test('Repeated empty continuation pauses the ticket and retains its preliminary answer',async t=>{
 let calls=0;
 const f=await fixture(t,{expectMilestone:true,onAgentAction:async options=>{
  calls++;
  if(calls===1){assert.ok(options.tools.some(x=>x.function.name==='nori_publish_response'));return {content:'I will inspect the fixture next.',tool_calls:[]};}
  return {content:'',tool_calls:[]};
 }});
 const output=await f.chat('First answer briefly, then check the fixture.');
 assert.equal(calls,3);
 assert.equal(f.invoked,0);
 assert.equal((output.match(/event: provider_retry/g)||[]).length,1);
 assert.equal((output.match(/event: response_milestone/g)||[]).length,1);
 assert.match(output,/event: paused/);
 assert.match(output,/provider_empty_response/);
 assert.doesNotMatch(output,/event: done/);
 assert.deepEqual(f.app.store.messages(f.group.id,f.sid).map(m=>m.status),[undefined,'milestone','paused']);
});

test('Unknown-resource uncertain outcomes block exact replay but do not lock unrelated work',async t=>{
 const f=await fixture(t);
 const life=await f.app.memory.lifecycle(f.group.id);
 const action={pluginId:'CreativeApps',toolName:'creative_execute',risk:'external',args:{opaque:'same'}};
 const first=life.beforeDirectEffect('unknown-first',action);
 life.effectState('direct:unknown-first',first.id,'dispatching');
 life.effectState('direct:unknown-first',first.id,'uncertain');
 assert.equal(life.countUnresolved(),1);
 assert.throws(()=>life.beforeDirectEffect('unknown-replay',action),/already recorded|uncertain/);
 const independent=life.beforeDirectEffect('independent',{pluginId:'CreativeApps',toolName:'creative_execute',risk:'external',args:{opaque:'different'}});
 life.effectState('direct:independent',independent.id,'blocked');
 life.resolve(first.id,{status:'dismissed',note:'Outcome remains unknown; clear only the execution lock.'});
 assert.equal(life.countUnresolved(),1,'Dismissal remains governance history, not an execution lock');
 assert.equal(life.effects().unresolved.length,0,'Dismissed effects are excluded from active unresolved execution receipts');
 assert.equal(life.effects().dismissed[0].status,'dismissed');
});
test('Uncertain resource scopes conflict only within the same known resource across broker tools',async t=>{
 const f=await fixture(t);
 const life=await f.app.memory.lifecycle(f.group.id);
 const first=life.beforeDirectEffect('creative-first',{pluginId:'CreativeApps',toolName:'creative_build',risk:'external',args:{projectPath:'T:\\Projects\\A'}});
 life.effectState('direct:creative-first',first.id,'dispatching');
 life.effectState('direct:creative-first',first.id,'uncertain');
 assert.throws(()=>life.beforeDirectEffect('creative-conflict',{pluginId:'CreativeApps',toolName:'creative_open_project',risk:'external',args:{location:'T:\\Projects\\A'}}),/uncertain|conflict/i);
 const independent=life.beforeDirectEffect('creative-independent',{pluginId:'CreativeApps',toolName:'creative_build',risk:'external',args:{projectPath:'T:\\Projects\\B'}});
 life.effectState('direct:creative-independent',independent.id,'blocked');
});

test('Core shutdown joins an admitted headless child before closing its broker or memory',{timeout:12000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let childRequest,rounds=0;
 const f=await fixture(t,{enableScopedSessions:true,onToolDispatch:async(name)=>{
  if(name==='git_status'){entered.resolve();await release.promise;}
 },onAgentAction:options=>{
  const delegated=options.messages[0].content.includes('This work was assigned by the root Session');
  const n=options.messages.filter(m=>m.role==='tool').length;
  if(delegated){
   if(n===0)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
   if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:f.root}});
   return {content:'Should not generate once stopped.',tool_calls:[]};
  }
  rounds++;
  if(rounds===1)return tool('nori_start_subagent',{sessionId:f.sid,content:'Inspect status headlessly'});
  const report=JSON.parse(options.messages.filter(x=>x.role==='tool').at(-1).content);
  assert.equal(report.status,'admitted');childRequest=report.requestId;
  return {content:'Child has been admitted; result still pending.',tool_calls:[]};
 }});
 const gid=f.group.id,main=f.app.store.ensureRootSession(gid);
 f.app.store.activateSessionExecution(gid);
 const root=f.chat('Start background child only',true,main.id);
 let closed=false,closing;
 try{
  await entered.promise;
  assert.match(await root,/event: done/);
  assert.equal(f.app.chatTickets.findRequest(gid,childRequest).status,'running');
  closing=new Promise((resolve,reject)=>f.app.server.close(error=>{closed=true;error?reject(error):resolve();}));
  await new Promise(r=>setTimeout(r,50));
  assert.equal(closed,false,'Stop waits for admitted broker operation before resource teardown');
 }finally{release.resolve();}
 await closing;
 assert.equal(closed,true);
 assert.equal(f.app.chatTickets.findRequest(gid,childRequest).status,'cancelled');
 assert.equal(rounds,2);
});
test('Concurrent scoped Chats block conflicting actual file edit before second dispatch',{timeout:12000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let main,dispatches=0,blocked=null;
 const original='STATUS=OLD\\r\\n',expected='STATUS=ROOT\\r\\n';
 const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
 const f=await fixture(t,{enableScopedSessions:true,realFilesystem:true,onToolDispatch:async(name)=>{
   if(name==='edit_file'){dispatches++;entered.resolve();await release.promise;}
 },onAgentAction:async(options,n)=>{
   const root=options.sessionId===main.id;
   const prior=options.messages.filter(m=>m.role==='tool').at(-1);
   const file=path.join(f.root,'shared.txt');
   if(n===0)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'edit_file'});
   if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'edit_file',arguments:{
     path:file,edits:[{oldText:'STATUS=OLD',newText:root?'STATUS=ROOT':'STATUS=CHILD'}],expectedSha256:digest(original),
     expectedTargetSha256:digest(root?expected:'STATUS=CHILD\\r\\n')}});
   if(!root){
     blocked=JSON.parse(prior.content);
     return {content:'Conflicting child edit was not executed',tool_calls:[]};
   }
   if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'read_text_file'});
   if(n===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:file}});
   return {content:'Root edit read back',tool_calls:[]};
 }});
 const gid=f.group.id;main=f.app.store.ensureRootSession(gid);f.app.store.activateSessionExecution(gid);
 const file=path.join(f.root,'shared.txt');fs.writeFileSync(file,original);
 const root=f.chat('Edit shared fixture as ROOT and read it back',true,main.id);
 try{
  await entered.promise;
  await f.chat('Edit shared fixture differently as CHILD',true,f.sid);
  assert.equal(dispatches,1,'Resource conflict prevented second dispatch');
  assert.equal(fs.readFileSync(file,'utf8'),original);
  assert.ok(blocked&&blocked.status!=='success',JSON.stringify(blocked));
 }finally{release.resolve();}
 const result=await root;assert.match(result,/event: done/);
 assert.equal(dispatches,1);
 assert.equal(fs.readFileSync(file,'utf8'),expected);
 const rootLife=await f.app.memory.scopedLifecycle(gid,main.id);
 assert.ok(rootLife.effects().recent.some(item=>item.toolName==='edit_file'&&item.status==='succeeded'));
 assert.equal((await f.app.memory.scopedLifecycle(gid,f.sid)).effects().recent.filter(x=>x.toolName==='edit_file'&&x.status==='succeeded').length,0);
});
test('Actual exact edit result and its byte receipt survive forced context renewal in the same Session',async t=>{
 let round=0,preview=null,applied=null;
 const original='header\r\nSTATUS=OLD\r\nfooter\r\n',expected='header\r\nSTATUS=NEW\r\nfooter\r\n';
 const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
 const edit=()=>({path:path.join(f.root,'qualify.txt'),edits:[{oldText:'STATUS=OLD',newText:'STATUS=NEW'}]});
 const f=await fixture(t,{realFilesystem:true,activeWindow:32768,onAgentAction:async options=>{
  round++;options.onUsage?.({promptTokens:round===4?30000:2500,completionTokens:30});
  const prior=options.messages.filter(m=>m.role==='tool').at(-1);
  const use=(name,args)=>tool('nori_use_tool',{pluginId:'LocalComputer',name,arguments:args});
  if(round===1)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'edit_file'});
  if(round===2)return use('edit_file',{...edit(),dryRun:true});
  if(round===3){
   preview=JSON.parse(prior.content).output;
   assert.equal(preview.status,'preview');
   assert.equal(preview.beforeSha256,digest(original));
   assert.equal(preview.targetSha256,digest(expected));
   return use('edit_file',{...edit(),expectedSha256:preview.beforeSha256,expectedTargetSha256:preview.targetSha256});
  }
  if(round===4){
   applied=JSON.parse(prior.content);
   assert.equal(applied.output.status,'applied');
   assert.equal(applied.output.observedSha256,digest(expected));
   // A stale draft that would change an additional line must never dispatch.
   return use('edit_file',{path:edit().path,edits:[{oldText:'footer',newText:'WRONG'}]});
  }
  if(round===5){
   assert.equal(options.sessionId,f.sid);
   assert.match(options.messages[0].content,/preceding unexecuted tool proposal was discarded/);
   assert.ok(options.messages[0].content.includes(applied.actionId),'Exact observed action receipt remains attributable');
   assert.ok(options.messages[0].content.includes(digest(expected)),'Readback hash is available after renewal without replaying edit');
   return tool('nori_read_effect_receipt',{receiptId:applied.actionId});
  }
  if(round===6){
   const persisted=JSON.parse(prior.content).receipt;
   assert.equal(persisted.externalActionId,applied.actionId);
   assert.equal(persisted.outcome.verification.observedSha256,digest(expected));
   assert.equal(persisted.outcome.verification.matchesTarget,true);
   return tool('nori_find_tools',{pluginId:'LocalComputer',query:'read_text_file'});
  }
  if(round===7)return use('read_text_file',{path:edit().path,startLine:1,endLine:3});
  const read=JSON.parse(prior.content);
  assert.equal(read.output.text,expected);
  assert.equal(read.output.sha256,digest(expected));
  return {content:'Exact file edit verified after context renewal',tool_calls:[]};
 }});
 fs.writeFileSync(edit().path,original);
 const output=await f.chat('Update STATUS=OLD to STATUS=NEW then verify the fixture');
 assert.match(output,/event: round_continued/);
 assert.match(output,/event: done/);
 assert.equal(f.invoked,3,'preview, one mutation, one independent range read only');
 assert.equal(fs.readFileSync(edit().path,'utf8'),expected);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.deepEqual((await f.view()).unresolved,[]);
});

test('Deferred conversational Analysis still exposes an immediate full-tool-context request but no actual tool schemas',async t=>{
 const phases=[],inputs=[];
 const f=await fixture(t,{workIntent:'conversation',toolContext:'deferred',onChatOptions(options,phase){phases.push(phase);if(phase==='action')inputs.push(options)},onAgentAction:async()=>({content:'Hello!',tool_calls:[]})});
 const result=await f.chat('สวัสดีครับ');
 assert.match(result,/event: done/);assert.equal(inputs.length,1);
 assert.deepEqual(inputs[0].tools.map(x=>x.function.name),['nori_load_tools']);
 assert.match(inputs[0].messages[0].content,/nori_load_tools/);
 assert.doesNotMatch(inputs[0].messages[0].content,/nori_find_tools|nori_use_tool/);
 assert.deepEqual(phases,['analysis','action','consolidation']);
 const plan=await (await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/working-plan')).json();assert.equal(plan.plan.revision,0,'ordinary conversation must not create a plan');
 const last=f.app.store.messages(f.group.id,f.sid,2).at(-1);assert.equal(last.modelRoundTimings[0].inputAttempts[0].toolCount,1);
 assert.equal(f.app.store.getSession(f.group.id,f.sid).useTools,true,'persistent tool policy is unchanged');
});

test('Model can load full tool context on demand even after deferred Analysis; no co-proposed external call dispatches',async t=>{
 const inputs=[],dispatched=[];
 const f=await fixture(t,{workIntent:'conversation',toolContext:'deferred',onToolDispatch(name){dispatched.push(name)},onAgentAction(options,n){
  inputs.push(options);
  if(!n)return {content:'',tool_calls:[{function:{name:'nori_load_tools',arguments:{}}},{function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'git_status',arguments:{}}}}]};
  if(n===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
  if(n===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});
  return {content:'Verified.',tool_calls:[]};
 }});
 const result=await f.chat('Could you tell me what is currently in this repository?');
 assert.match(result,/event: done/);assert.equal(inputs.length,4);assert.deepEqual(inputs[0].tools.map(x=>x.function.name),['nori_load_tools']);
 assert.ok(inputs[1].tools.some(x=>x.function.name==='nori_find_tools'));assert.ok(inputs[1].tools.some(x=>x.function.name==='nori_use_tool'));assert.ok(inputs[1].tools.some(x=>x.function.name==='nori_read_continuity'));assert.ok(inputs[1].tools.length>1);
 const baseline=inputs[1].tools.map(t=>t.function.name);for(const input of inputs.slice(1))assert.deepEqual(input.tools.map(t=>t.function.name).filter(name=>baseline.includes(name)),baseline);assert.ok(inputs[2].tools.some(t=>t.function.name==='nori_local_git_status'),'exact live schema becomes directly callable without hiding core tools');
 assert.deepEqual(dispatched,['git_status']);
});
test('Explicit live evidence overrides deferred classification without disabling the existing full tool set',async t=>{
 const inputs=[];
 const f=await fixture(t,{workIntent:'new',evidenceRequired:true,toolContext:'deferred',onAgentAction(options,n){inputs.push(options);if(!n)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});return {content:'Checked.',tool_calls:[]}}});
 await f.chat('Inspect git status now');
 assert.ok(inputs[0].tools.some(x=>x.function.name==='nori_use_tool'));assert.ok(inputs[0].tools.length>1);
});

test('Live input reanalysis can load full tool context in the same turn after a deferred first round',{timeout:10000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),inputs=[];
 const f=await fixture(t,{workIntent:'conversation',toolContext:context=>context.newestMessage==='Please inspect git status'?'full':'deferred',onAgentAction:async(options,n)=>{
  inputs.push(options);
  if(inputs.length===1){entered.resolve();await release.promise;return {content:'Obsolete answer.',tool_calls:[]};}
  if(!n)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
  if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});
  return {content:'Verified live status.',tool_calls:[]};
 }});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chat=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Talk about files',model:'mock',useTools:true})}).then(r=>r.text());
 try{await entered.promise;const response=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Please inspect git status',inputId:crypto.randomUUID()})});assert.equal(response.status,202);release.resolve();const output=await chat;assert.match(output,/Verified live status/);assert.doesNotMatch(output,/Obsolete answer/);assert.deepEqual(inputs[0].tools.map(x=>x.function.name),['nori_load_tools']);assert.ok(inputs[1].tools.some(x=>x.function.name==='nori_use_tool'));assert.equal(f.captured.length,2)}finally{release.resolve();await chat.catch(()=>{})}
});
test('Operator tool-off policy is not overridden by tool context routing',async t=>{
 const f=await fixture(t,{workIntent:'conversation',toolContext:'full',onAction(options){assert.ok(!options.tools?.length);return 'No tools.'}});
 const result=await f.chat('Hello',false);assert.match(result,/No tools/);
});
test('Absent or invalid Analysis tool context safely retains complete tool definitions',async t=>{
 for(const context of [null,'invalid']){
  let seen;
  const f=await fixture(t,{workIntent:'conversation',toolContext:context,onAgentAction(options){seen=options.tools;return {content:'Answer',tool_calls:[]}}});
  await f.chat('Question');assert.ok(seen.some(x=>x.function.name==='nori_use_tool'));
 }
});
test('Provider Thinking is persisted separately per model round, with auxiliary generation metadata distinct',async t=>{
 const f=await fixture(t,{workIntent:'conversation',toolContext:'deferred',onAgentAction(options,n){
  options.onThinking?.(n?'Second round provider thought':'First round provider thought');
  if(!n)return tool('nori_load_tools',{});
  return {content:'Final answer',tool_calls:[]};
 }});
 const output=await f.chat('I might want live information');
 const assistant=f.app.store.messages(f.group.id,f.sid,2).at(-1);
 assert.deepEqual(assistant.thinkingRounds.map(x=>({round:x.round,text:x.text})),[{round:1,text:'First round provider thought'},{round:2,text:'Second round provider thought'}]);
 assert.ok(assistant.thinking.includes('First round provider thought'));assert.ok(assistant.thinking.includes('Second round provider thought'));
 assert.deepEqual(assistant.modelAuxiliaryGenerations.map(x=>x.phase),['understanding_analysis','understanding_consolidation']);
 assert.match(output,/"round":1,"sequence":1/);assert.match(output,/"round":2,"sequence":2/);
 const entries=f.app.store.activityPage(f.group.id,f.sid,{limit:100}).events.filter(x=>x.event==='model_thinking');
 assert.ok(entries.some(x=>x.round===1&&x.sequence===1));assert.ok(entries.some(x=>x.round===2&&x.sequence===2));
});
test('Deferred Analysis does not turn an inferred answer-first flag into a separate milestone or full-schema round',async t=>{
 const inputs=[];
 const f=await fixture(t,{workIntent:'new',toolContext:'deferred',answerFirst:true,expectMilestone:false,onAgentAction(options){inputs.push(options);return {content:'A normal conversational reply.',tool_calls:[]}}});
 const output=await f.chat('สวัสดีครับ');assert.match(output,/event: done/);
 assert.equal(inputs.length,1);assert.deepEqual(inputs[0].tools.map(x=>x.function.name),['nori_load_tools']);
 assert.doesNotMatch(output,/event: response_milestone/);
});
test('Unattempted evidence ends with a durable paused ticket and terminal event instead of a phantom running chat',async t=>{
 const f=await fixture(t,{workIntent:'new',evidenceRequired:true,toolContext:'full',onAgentAction:()=>({content:'No action yet.',tool_calls:[]})});
 const requestId=crypto.randomUUID(),url=f.base+'/api/groups/'+f.group.id;
 const response=await fetch(url+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Create a real file now',model:'mock',useTools:true})});
 const sse=await response.text();assert.equal(response.status,200);
 const ticket=(await fetch(url+'/chat/requests/'+requestId).then(r=>r.json())).ticket;
 assert.equal(ticket.status,'paused');assert.equal(ticket.reason,'evidence_not_attempted');assert.equal(ticket.assistant.status,'paused');
 assert.match(sse,/event: paused/);
 assert.equal((await fetch(url+'/sessions/'+f.sid+'/chat/pending').then(r=>r.json())).activeChat,null);
});
test('An orphan running ticket with an exact persisted terminal assistant reconciles without replay',async t=>{
 const f=await fixture(t),id=crypto.randomUUID(),url=f.base+'/api/groups/'+f.group.id;
 const {ticket}=f.app.chatTickets.accept(f.group.id,f.sid,id,{content:'Create actual file',model:'mock',useTools:true});
 const answer=f.app.store.addMessage(f.group.id,f.sid,'assistant','No verified effect',{status:'paused',pauseReason:'evidence_not_attempted',chatTicketId:ticket.id,chatAttemptId:ticket.attemptId});
 const fixed=(await fetch(url+'/chat/requests/'+id).then(r=>r.json())).ticket;
 assert.equal(fixed.status,'paused');assert.equal(fixed.reason,'evidence_not_attempted');assert.equal(fixed.assistantId,answer.id);assert.equal(fixed.assistant.id,answer.id);
 assert.equal((await fetch(url+'/chat/tickets/'+ticket.id).then(r=>r.json())).ticket.status,'paused');
 assert.equal(f.invoked,0);
});
test('No-action recovery exposes actual installed discovery metadata, then permits real tool use',async t=>{
 let rounds=0;
 const f=await fixture(t,{workIntent:'new',evidenceRequired:true,toolContext:'full',onAgentAction(options,n){
  rounds++;
  if(rounds<=2)return {content:'I can do the task.',tool_calls:[]};
  if(rounds===3){assert.match(options.messages[0].content,/Nori tool discovery recovery/);assert.match(options.messages[0].content,/LocalComputer/);return tool('nori_load_tools',{});}
  if(rounds===4){assert.match(options.messages.at(-1).content,/LocalComputer/);return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});}
  if(rounds===5)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});
  return {content:'Verified actual state.',tool_calls:[]};
 }});
 const output=await f.chat('Inspect actual git status now');assert.match(output,/event: done/);assert.match(output,/Verified actual state/);assert.equal(rounds,6);
});

test('Core action model can use an advertised exact native file schema on its first action round',async t=>{
 let first=true,rounds=0;const f=await fixture(t,{realFilesystem:true,evidenceRequired:true,activeWindow:32768,onAgentAction:async options=>{
  rounds++;if(first){first=false;const direct=options.tools.find(t=>t.function.name==='nori_local_read_text_file');assert.ok(direct,'Core must advertise native typed primary tool for evidence work');assert.ok(direct.function.parameters.required.includes('path'));return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});}
  assert.match(options.messages.filter(m=>m.role==='tool').at(-1).content,/NATIVE_TYPED_FIXTURE/);return {content:'NATIVE_TYPED_FIXTURE',tool_calls:[]};
 }});fs.writeFileSync(path.join(f.root,'fixture.txt'),'NATIVE_TYPED_FIXTURE');const output=await f.chat('Read the exact fixture and report its text');assert.equal(rounds,2);assert.equal(f.invoked,1);assert.match(output,/NATIVE_TYPED_FIXTURE/);assert.match(output,/event: done/);
});

test('Context renewal percentage is persisted through the existing Workspace API while Core stays automatic',async t=>{
 const f=await fixture(t,{enableScopedSessions:true});const route=f.base+'/api/groups/'+f.group.id+'/workspace';
 const initial=(await (await fetch(route)).json()).workspace;assert.equal(initial.autoRollover.thresholdPercent,85);
 const response=await fetch(route,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:initial.revision,contextRenewalPercent:60})});
 assert.equal(response.status,200);const policy=(await response.json()).workspace;assert.equal(policy.autoRollover.thresholdPercent,60);assert.equal(f.app.store.autoRolloverSettings(f.group.id,f.sid).thresholdPercent,60);assert.equal(f.app.store.autoRolloverSettings(f.group.id,f.sid).enabled,true);
 const bad=await fetch(route,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:policy.revision,contextRenewalPercent:100})});assert.equal(bad.status,400);
 const reloaded=(await (await fetch(route)).json()).workspace;assert.equal(reloaded.autoRollover.thresholdPercent,60);
});


test('Predicted next input crosses early threshold after a settled real read, forces semantic handoff before next action',async t=>{
 let action=0,handoffs=0;const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,onHandoff:async(payload,options)=>{
  handoffs++;assert.equal(f.invoked,1,'read settled before synthesis');assert.equal(options.tools?.length??0,0);assert.match(JSON.stringify(payload),/Read the long fixture/);assert.ok(payload.workspaceMap.entries.some(e=>e.path===path.join(f.root,'fixture.txt')&&e.kind==='file'&&e.status==='observed'));assert.doesNotMatch(JSON.stringify(payload.workspaceMap),/FIXTURE_MARKER/);
  return JSON.stringify({progress:'SEMANTIC_CHECKPOINT_TEST: actual "fixture" was read at T:\\Space\\fixture.txt',nextStep:'Report exact observed marker, do not re-read',uncertainties:'No completion claim until result reported'});
 },onAgentAction:async options=>{
  action++;options.onUsage?.({promptTokens:action===1?19200:5000,completionTokens:40});
  if(action===1)return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});
  assert.equal(handoffs,1,'semantic synthesis before next model action');assert.match(options.messages[0].content,/SEMANTIC_CHECKPOINT_TEST/);assert.match(options.messages[0].content,/Receipt-linked workspace map/);assert.ok(options.messages[0].content.includes(JSON.stringify(path.join(f.root,'fixture.txt'))));assert.equal(options.messages.at(-1).content,'Read the long fixture and report the marker');assert.equal(options.messages.filter(m=>m.role==='tool').length,0);
  return {content:'FIXTURE_MARKER',tool_calls:[]};
 }});fs.writeFileSync(path.join(f.root,'fixture.txt'),'FIXTURE_MARKER\n'+'x'.repeat(5000));
 f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:60});
 const output=await f.chat('Read the long fixture and report the marker');assert.equal(f.invoked,1);assert.equal(handoffs,1);assert.equal(action,2);assert.match(output,/event: round_continued/);assert.match(output,/context_handoff/);assert.match(output,/event: done/);assert.equal(f.app.store.getSession(f.group.id,f.sid).contextHandoffCount,1);const samples=[...output.matchAll(/event: context_usage_live\s+data: (.+)/g)].map(x=>JSON.parse(x[1]));assert.ok(samples.some(x=>x.estimated&&x.modelRound===2),'fresh generation can still have an estimate');const checked=samples.find(x=>x.renewalDecision?.source==='projected_next_prompt'&&x.renewalDecision.thresholdReached);assert.ok(checked,'Core must publish the exact forecast that triggered renewal');const nativeCheck=samples.find(x=>x.renewalDecision?.source==='native_total'&&x.renewalDecision.nativeContextTokens===19240);assert.ok(nativeCheck,'publish the prior native-only gate even when it does not renew');assert.equal(nativeCheck.renewalDecision.decisionTokens,19240);assert.equal(nativeCheck.renewalDecision.thresholdReached,false);assert.equal(checked.renewalDecision.nativeContextTokens,19240);const handoffEvent=JSON.parse(output.match(/event: round_continued\s+data: (.+)/)[1]);assert.equal(checked.renewalDecision.effectiveThresholdTokens,handoffEvent.effectiveThresholdTokens);assert.equal(checked.renewalDecision.decisionTokens,handoffEvent.projectedPromptTokens);assert.ok(checked.renewalDecision.effectiveThresholdTokens>=19660);assert.ok(samples.some(x=>x.round===2&&!x.renewalDecision),'old execution epoch decision is cleared after renewal');
});


test('Semantic context handoff persists even if periodic checkpoint already recorded the same round',async t=>{
 const f=await fixture(t);const life=await f.app.memory.lifecycle(f.group.id);life.begin({turnId:'same-round-handoff',sessionId:f.sid,baseRevision:0});life.update('same-round-handoff',{phase:'acting',analysis});
 const old=await f.app.memory.checkpointActiveWork(f.group.id,'same-round-handoff',{roundsCompleted:12,trace:[]});
 const next=await f.app.memory.checkpointActiveWork(f.group.id,'same-round-handoff',{roundsCompleted:12,trace:[],handoff:{progress:'SEMANTIC_CONTEXT_RENEWAL',nextStep:'Continue from previous operation',semantic:true}});
 assert.notEqual(next.historyRevision,old.historyRevision);assert.equal(next.handoff.progress,'SEMANTIC_CONTEXT_RENEWAL');const persisted=await f.app.memory.readWork(f.group.id,next.historyRevision);assert.match(persisted.understanding.current_state,/SEMANTIC_CONTEXT_RENEWAL/);assert.equal(persisted.hash,next.historyHash);assert.match(await f.app.memory.bootstrap(f.group.id),/SEMANTIC_CONTEXT_RENEWAL/,'saved semantic handoff must be automatically useful in a later turn');
});


test('Invalid automatic semantic handoff never starts a fresh model action or replays a settled tool',async t=>{
 let action=0,handoffs=0;const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,onHandoff:async()=>{handoffs++;return 'invalid JSON'},onAgentAction:async options=>{
  action++;options.onUsage?.({promptTokens:19200,completionTokens:40});
  if(action===1)return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});
  assert.fail('a fresh action was admitted without a verified semantic handoff');
 }});fs.writeFileSync(path.join(f.root,'fixture.txt'),'FIXTURE_MARKER\n'+'x'.repeat(5000));f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:60});
 const output=await f.chat('Read the long fixture and continue carefully');assert.equal(f.invoked,1);assert.equal(action,1);assert.equal(handoffs,1);assert.match(output,/semantic_handoff_incomplete/);assert.match(output,/event: paused/);assert.doesNotMatch(output,/event: round_continued/);assert.equal(f.app.store.getSession(f.group.id,f.sid).contextHandoffCount,0);const checkpoint=(await f.view()).current.workCheckpoint;assert.ok(checkpoint.readReceipts.length>0);
});


test('Fresh context baseline above the configured efficiency target does not cause immediate redundant renewal',async t=>{
 let actions=0,handoffs=0;
 const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,onHandoff:async()=>{handoffs++;return JSON.stringify({progress:'Read first fixture',nextStep:'Read second fixture',uncertainties:'Second fixture not yet observed'})},onAgentAction:async options=>{
  actions++;options.onUsage?.({promptTokens:actions===1?10000:actions===2?12000:5000,completionTokens:20});
  if(actions===1)return tool('nori_local_read_text_file',{path:path.join(f.root,'first.txt')});
  if(actions===2){assert.equal(handoffs,1);return tool('nori_local_read_text_file',{path:path.join(f.root,'second.txt')});}
  assert.equal(handoffs,1);return {content:'Both verified',tool_calls:[]};
 }});fs.writeFileSync(path.join(f.root,'first.txt'),'x'.repeat(6500));fs.writeFileSync(path.join(f.root,'second.txt'),'short result');f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:30});
 const output=await f.chat('Read both fixtures and verify');assert.equal(f.invoked,2);assert.equal(actions,3);assert.equal(handoffs,1);assert.match(output,/event: done/);
});

test('Semantic live input can pause an active action immediately without an exact control phrase', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),oldAborted=Promise.withResolvers();
 let actionCount=0;
 const phrase='I need to use the computer for a while; leave the project where it is, please.';
 const f=await fixture(t,{evidenceRequired:true,liveInputAction:()=> 'pause',onAgentAction:async options=>{
  if(++actionCount>1)return {content:'Unexpected continued work',tool_calls:[]};
  entered.resolve();
  await new Promise((resolve,reject)=>{const cancelled=()=>{oldAborted.resolve();reject(options.signal.reason);};options.signal.addEventListener('abort',cancelled,{once:true});if(options.signal.aborted)cancelled();});
 }});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chatPromise=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Implement fixture project',model:'mock',useTools:true})}).then(r=>r.text());
 try{
  await entered.promise;
  const response=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:phrase,inputId:crypto.randomUUID(),deliveryMode:'interrupt'})});
  assert.equal(response.status,202);
  await oldAborted.promise;
  const output=await chatPromise;
  assert.match(output,/user_pause/);assert.equal(actionCount,1,'no new action generation after model interprets pause');
  assert.equal(f.invoked,0);assert.equal(f.captured.at(-1).newestMessage,phrase);
  const view=await f.view();assert.equal(view.current.phase,'paused');assert.equal(view.current.analysis.liveInputAction,'pause');
 }finally{await fetch(groupPath+'/chat/requests/'+requestId+'/stop',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).catch(()=>{});await chatPromise.catch(()=>{});}
});
test('Live input interrupts an in-flight Understanding Analysis and the revised analysis sees the exact update', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),oldAborted=Promise.withResolvers(),release=Promise.withResolvers();let count=0,actionCount=0;
 const f=await fixture(t,{liveInputAction:()=> 'revise',onAnalysis:async(options,ctx)=>{
  if(++count===1){entered.resolve();await Promise.race([release.promise,new Promise((resolve,reject)=>{const cancel=()=>{oldAborted.resolve(true);reject(options.signal.reason);};options.signal.addEventListener('abort',cancel,{once:true});if(options.signal.aborted)cancel();})]);}
  else assert.equal(ctx.newestMessage,'Use a different format, thanks.');
 },onAction:async options=>{actionCount++;assert.equal(options.messages.at(-1).content,'Use a different format, thanks.');return 'Revised result';}});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chatPromise=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Prepare fixture answer',model:'mock',useTools:false})}).then(r=>r.text());
 try{
  await entered.promise;
  const response=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Use a different format, thanks.',inputId:crypto.randomUUID(),deliveryMode:'interrupt'})});
  assert.equal(response.status,202);assert.equal(await Promise.race([oldAborted.promise,new Promise(resolve=>setTimeout(()=>resolve(false),1000))]),true,'previous analysis must be interrupted, not queued');
  const output=await chatPromise;assert.match(output,/Revised result/);assert.equal(actionCount,1);assert.equal(count,2);assert.equal(f.captured[1].originalRequest,'Prepare fixture answer');
 }finally{release.resolve();await chatPromise.catch(()=>{});}
});

test('Live semantic pause takes precedence over context synthesis after an admitted tool settles', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let actions=0,handoffs=0;
 const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,liveInputAction:()=> 'pause',
 onToolDispatch:async name=>{if(name==='read_text_file'){entered.resolve();await release.promise;}},
 onHandoff:async()=>{handoffs++;return JSON.stringify({progress:'read',nextStep:'continue',uncertainties:'none'});},
 onAgentAction:async options=>{actions++;options.onUsage?.({promptTokens:19200,completionTokens:40});if(actions===1)return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});return {content:'unexpected continued action',tool_calls:[]};}});
 fs.writeFileSync(path.join(f.root,'fixture.txt'),'KEEP_RECEIPT\n'+'x'.repeat(5000));f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:60});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chat=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Read the long fixture and continue carefully',model:'mock',useTools:true})}).then(r=>r.text());
 try{await entered.promise;const reply=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Leave the project as it is for the rest of today.',inputId:crypto.randomUUID(),deliveryMode:'interrupt'})});assert.equal(reply.status,202);release.resolve();const output=await chat;assert.match(output,/user_pause/);assert.equal(f.invoked,1);assert.equal(handoffs,0,'review the newer user input before optional synthesis');assert.equal(actions,1);assert.ok((await f.view()).current.workCheckpoint.readReceipts.length>0);}
 finally{release.resolve();await chat.catch(()=>{});}
});
test('Live input interrupts a model context-handoff generation without discarding settled receipts', {timeout:10000},async t=>{
 const entered=Promise.withResolvers(),oldAborted=Promise.withResolvers(),release=Promise.withResolvers();let actions=0;
 const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,liveInputAction:()=> 'pause',
 onHandoff:async(payload,options)=>{entered.resolve();await Promise.race([release.promise,new Promise((resolve,reject)=>{const cancel=()=>{oldAborted.resolve(true);reject(options.signal.reason);};options.signal.addEventListener('abort',cancel,{once:true});if(options.signal.aborted)cancel();})]);return JSON.stringify({progress:'read',nextStep:'continue',uncertainties:'none'});},
 onAgentAction:async options=>{actions++;options.onUsage?.({promptTokens:19200,completionTokens:40});if(actions===1)return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});return {content:'unexpected continued action',tool_calls:[]};}});
 fs.writeFileSync(path.join(f.root,'fixture.txt'),'KEEP_RECEIPT\n'+'x'.repeat(5000));f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:60});
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chat=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Read the long fixture and continue',model:'mock',useTools:true})}).then(r=>r.text());
 try{await entered.promise;const reply=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'I need this project left alone until later.',inputId:crypto.randomUUID(),deliveryMode:'interrupt'})});assert.equal(reply.status,202);assert.equal(await Promise.race([oldAborted.promise,new Promise(r=>setTimeout(()=>r(false),1000))]),true,'older handoff generation must be interrupted');const output=await chat;assert.match(output,/user_pause/);assert.equal(f.invoked,1);assert.equal(actions,1);assert.equal(f.app.store.getSession(f.group.id,f.sid).contextHandoffCount,0);assert.ok((await f.view()).current.workCheckpoint.readReceipts.length>0);}
 finally{release.resolve();await chat.catch(()=>{});}
});

test('Live discussion can publish a conversational reply before new evidence while preserving active project work', {timeout:10000},async t=>{
 const entered=Promise.withResolvers();let actions=0;
 const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,liveInputAction:()=> 'discuss',expectMilestone:true,onAgentAction:async options=>{
  actions++;
  if(actions===1){entered.resolve();await new Promise((resolve,reject)=>{const cancel=()=>reject(options.signal.reason);options.signal.addEventListener('abort',cancel,{once:true});if(options.signal.aborted)cancel();});}
  if(actions===2){assert.match(options.messages[0].content,/liveInputAction":"discuss/);return tool('nori_publish_response',{content:'We can discuss the layout; I will keep the project going.'});}
  if(actions===3){assert.ok(f.app.store.messages(f.group.id,f.sid).some(m=>m.role==='assistant'&&m.status==='milestone'),'discussion reply is visible before executing the next tool');return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});}
  return {content:'Read finished; exact marker DISCUSSION_FIXTURE.',tool_calls:[]};
 }});
 fs.writeFileSync(path.join(f.root,'fixture.txt'),'DISCUSSION_FIXTURE');
 const requestId=crypto.randomUUID(),groupPath=f.base+'/api/groups/'+f.group.id;
 const chat=fetch(groupPath+'/sessions/'+f.sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Read the fixture as part of the project',model:'mock',useTools:true})}).then(r=>r.text());
 try{await entered.promise;const reply=await fetch(groupPath+'/chat/requests/'+requestId+'/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'What do you think of the layout idea while you work?',inputId:crypto.randomUUID(),deliveryMode:'interrupt'})});assert.equal(reply.status,202);const output=await chat;assert.match(output,/event: response_milestone/);assert.match(output,/DISCUSSION_FIXTURE/);assert.equal(f.invoked,1);assert.equal((await f.view()).current.phase,'completed');}
 finally{await chat.catch(()=>{});}
});

test('Adaptive Working Plan persists from medium general work and is carried into semantic renewal without an extra planning model call',async t=>{
 let action=0,handoffs=0;
 const f=await fixture(t,{activeWindow:32768,evidenceRequired:true,realFilesystem:true,onHandoff:async(payload,options)=>{
  handoffs++;assert.equal(f.invoked,1);assert.equal(options.tools?.length??0,0);assert.equal(payload.workingPlan.revision,1);assert.equal(payload.workingPlan.nextStep,'Verify records');assert.match(JSON.stringify(payload.workingPlan),/organization/);
  return JSON.stringify({progress:'Record inventory inspected',nextStep:'Verify records',uncertainties:'Must compare sources'});
 },onAgentAction:async options=>{
  action++;options.onUsage?.({promptTokens:action===3?19200:5000,completionTokens:40});
  if(action===1){assert(options.tools.some(x=>x.function.name==='nori_save_working_plan'));return tool('nori_save_working_plan',{expectedRevision:0,goal:'Organize records and compare conflicting sources',scale:'medium',frameworks:['organization','research'],document:'1. Inventory records. 2. Compare claims. 3. Test conflicts. 4. Verify result.',nextStep:'Verify records'});}
  if(action===2){const row=JSON.parse(options.messages.findLast(m=>m.role==='tool').content);assert.equal(row.revision,1);return tool('nori_read_working_plan',{});}
  if(action===3){const row=JSON.parse(options.messages.findLast(m=>m.role==='tool').content);assert.match(row.document,/Inventory records/);return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});}
  assert.equal(handoffs,1);assert.match(options.messages[0].content,/Working Plan.*revision.*1/);assert.match(options.messages[0].content,/Verify records/);
  return {content:'Evidence inspected; plan informs next step',tool_calls:[]};
 }});fs.writeFileSync(path.join(f.root,'fixture.txt'),'RECORDS\n'+'x'.repeat(5000));
 f.app.store.updateWorkspace(f.group.id,{expectedRevision:f.app.store.getWorkspace(f.group.id).revision,contextRenewalPercent:60});
 const output=await f.chat('Organize records and investigate conflicting information');assert.equal(action,4);assert.equal(handoffs,1);assert.equal(f.invoked,1);assert.match(output,/event: done/);
 const result=await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/working-plan');assert.equal(result.status,200);const read=await result.json();assert.equal(read.plan.revision,1);assert.match(read.plan.document,/Inventory records/);
});

test('Small context can load Working Plan schemas on demand for a different medium work type',async t=>{
 let action=0;
 const f=await fixture(t,{activeWindow:8192,evidenceRequired:true,realFilesystem:true,onAgentAction:async options=>{
  action++;if(action===1){assert(!options.tools.some(x=>x.function.name==='nori_save_working_plan'));assert.match(options.messages[0].content,/Working Plan/);return tool('nori_load_tools',{});}
  if(action===2){assert(options.tools.some(x=>x.function.name==='nori_save_working_plan'));return tool('nori_save_working_plan',{expectedRevision:0,goal:'Prepare learning notes from source records',scale:'medium',frameworks:['learning','data'],document:'Outline prerequisites and source quality; inspect notes; structure concepts; verify examples.',nextStep:'Inspect source notes'});}
  if(action===3)return tool('nori_local_read_text_file',{path:path.join(f.root,'fixture.txt')});
  return {content:'Source notes inspected',tool_calls:[]};
 }});fs.writeFileSync(path.join(f.root,'fixture.txt'),'source data');
 const output=await f.chat('Prepare a general learning document from the notes');assert.equal(action,4);assert.equal(f.invoked,1);assert.match(output,/event: done/);
 const result=await (await fetch(f.base+'/api/groups/'+f.group.id+'/sessions/'+f.sid+'/working-plan')).json();assert.deepEqual(result.plan.frameworks,['learning','data']);assert.equal(result.plan.revision,1);
});
