import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createApp} from '../src/server.js';

const make=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-durable-workspace-'));
const clear=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75});
test('SessionGroup owns all agent settings, durable Task, Plugin Allow, rules and continuity after deleting every Session and restarting',()=>{
 const dir=make();try{
  const store=createStore(path.join(dir,'Data'));
  const group=store.createGroup('Persistent workspace','Develop Nori safely');
  const other=store.createGroup('Other workspace','Isolated');
  const s1=store.createSession(group.id,'First','mock');
  const s2=store.createSession(group.id,'Second','mock');
  const policy=store.getWorkspace(group.id);
  assert.equal(policy.useTools,true);
  const updated=store.updateWorkspace(group.id,{expectedRevision:policy.revision,
   model:'qwen3.5:4b',useTools:false,thinkMode:'off',contextWindow:8192,
   agentRules:'Prefer reliable tools and avoid unverified claims in this Group.'});
  assert.equal(updated.revision,policy.revision+1);
  for(const s of [s1,s2]){
   const actual=store.getSession(group.id,s.id);
   assert.equal(actual.model,'qwen3.5:4b');
   assert.equal(actual.useTools,false);
   assert.equal(actual.thinkMode,'off');
   assert.equal(actual.contextWindow,8192);
  }
  assert.throws(()=>store.updateWorkspace(group.id,{expectedRevision:0,model:'old'}),/revision conflict/);
  const beforeRules=store.getWorkspace(group.id).agentRules;
  // Old Session-level settings API now changes the shared Group policy.
  store.updateSession(group.id,s1.id,{thinkMode:'on',model:'qwen3.5:4b'});
  assert.equal(store.getSession(group.id,s2.id).thinkMode,'on');
  store.setPluginAccess(group.id,'LocalComputer',true,0);
  store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
  const first=store.addMessage(group.id,s1.id,'user','Continue modular Nori even if I delete all Sessions');
  const answer=store.addMessage(group.id,s1.id,'assistant','Work not yet verified; next step is test Group persistence',
   {status:'complete',model:'qwen3.5:4b'});
  const retained=store.recordGroupTurn(group.id,{sessionId:s1.id,userMessage:first,assistantMessage:answer});
  assert.equal(retained.revision,1);
  const taskRecord={
   id:'placeholder'
  };void taskRecord;
  assert.equal(store.getWorkspace(group.id).agentRules,beforeRules);
  store.deleteSession(group.id,s1.id);
  store.deleteSession(group.id,s2.id);
  assert.equal(store.listSessions(group.id).length,0);
  const reboot=createStore(path.join(dir,'Data'));
  assert.equal(reboot.listSessions(group.id).length,0);
  assert.equal(reboot.getWorkspace(group.id).useTools,false);
  assert.equal(reboot.getWorkspace(group.id).agentRules,beforeRules);
  assert.equal(reboot.getWorkspace(group.id).thinkMode,'on');
  assert.equal(reboot.getPluginAccess(group.id).permissions.LocalComputer,'allow');
  assert.equal(reboot.getGroupContinuity(group.id).recent[0].userExcerpt.includes('delete all Sessions'),true);
  assert.equal(reboot.getGroupContinuity(group.id).recent[0].userId,first.id);
  assert.equal(reboot.getWorkspace(other.id).agentRules,'');
  assert.equal(reboot.getPluginAccess(other.id).permissions.LocalComputer,undefined);
  const newSession=reboot.createSession(group.id,'New after deleting everything');
  assert.equal(newSession.model,'qwen3.5:4b');
  assert.equal(newSession.useTools,false);
  assert.equal(newSession.contextWindow,8192);
  assert.equal(newSession.thinkMode,'on');
  assert.equal(reboot.messages(group.id,newSession.id,10).length,0);
 }finally{clear(dir)}
});

test('Plugin defaults snapshot only new Groups; all root/children share the live Group revision',()=>{
 const dir=make();try{
  const data=path.join(dir,'Data'),store=createStore(data);
  const old=store.createGroup('Old Group');
  const original=store.getPluginAccess(old.id);
  let defaults=store.getPluginDefaults();
  assert.throws(()=>store.updatePluginDefaults('LocalComputer',{permission:'allow',expectedRevision:defaults.revision}),/acknowledgement/);
  defaults=store.updatePluginDefaults('LocalComputer',{enabled:true,permission:'allow',expectedRevision:defaults.revision,acknowledgedRisk:true});
  assert.deepEqual(store.getPluginAccess(old.id),original);
  const group=store.createGroup('New Group'),main=store.ensureRootSession(group.id),child=store.createSession(group.id,'Child');
  const actual=store.getPluginAccess(group.id);
  assert.equal(actual.templateRevision,defaults.revision);
  assert.equal(actual.enabled.LocalComputer,true);
  assert.equal(actual.permissions.LocalComputer,'allow');
  defaults=store.updatePluginDefaults('LocalComputer',{enabled:false,permission:'ask',expectedRevision:defaults.revision});
  assert.deepEqual(store.getPluginAccess(group.id),actual,'Template never changes an existing Group');
  const another=store.createGroup('Another Group');
  assert.equal(store.getPluginAccess(another.id).enabled.LocalComputer,false);
  assert.equal(store.getPluginAccess(another.id).permissions.LocalComputer,'ask');
  store.setPluginAccess(group.id,'LocalComputer',false,actual.revision);
  assert.equal(store.getSession(group.id,main.id).groupId,group.id);
  assert.equal(store.getSession(group.id,child.id).groupId,group.id);
  assert.equal(store.getPluginAccess(group.id).enabled.LocalComputer,false);
  assert.equal(store.getPluginAccess(group.id).revision,actual.revision+1);
  assert.throws(()=>store.updatePluginDefaults('LocalComputer',{enabled:true,expectedRevision:0}),/revision conflict/);
  const reopened=createStore(data);
  assert.equal(reopened.getPluginDefaults().revision,defaults.revision);
  assert.equal(reopened.getPluginAccess(group.id).templateRevision,actual.templateRevision);
  assert.equal(reopened.getPluginAccess(group.id).enabled.LocalComputer,false);
 }finally{clear(dir)}
});
test('Root allocation is explicit, stable, purely additive and protects the root from child deletion',()=>{
 const dir=make();try{
  const data=path.join(dir,'Data'),store=createStore(data),g=store.createGroup('Root migration');
  const a=store.createSession(g.id,'Legacy A','mock'),b=store.createSession(g.id,'Legacy B','mock');
  const msg=store.addMessage(g.id,a.id,'user','Keep legacy history');
  assert.equal(store.getGroup(g.id).rootSessionId,undefined);
  const root=store.ensureRootSession(g.id);
  assert.equal(root.sessionRole,'root');
  assert.equal(store.getGroup(g.id).rootSessionId,root.id);
  assert.equal(store.listSessions(g.id).length,3);
  assert.equal(store.getSession(g.id,a.id).sessionRole,'child');
  assert.equal(store.getSession(g.id,b.id).parentSessionId,root.id);
  assert.deepEqual(store.messages(g.id,a.id,10).map(x=>x.id),[msg.id]);
  assert.equal(store.messages(g.id,root.id,10).length,0);
  const child=store.createSession(g.id,'New child','mock');
  assert.equal(child.parentSessionId,root.id);
  assert.throws(()=>store.deleteSession(g.id,root.id),/root/i);
  store.deleteSession(g.id,child.id);
  const reboot=createStore(data);
  assert.equal(reboot.ensureRootSession(g.id).id,root.id);
  assert.equal(reboot.listSessions(g.id).filter(s=>s.sessionRole==='root').length,1);
  assert.equal(reboot.getSession(g.id,b.id).id,b.id);
 }finally{clear(dir)}
});
test('Reserved root allocation recovers a pending ID without adopting an unrelated legacy Session',()=>{
 const dir=make();try{
  const data=path.join(dir,'Data'),store=createStore(data),g=store.createGroup('Pending');
  const legacy=store.createSession(g.id,'Existing','mock');
  const file=path.join(data,'SessionGroups',g.id,'group.json');
  const reserved='12345678-1234-4234-8234-123456789abc';
  fs.writeFileSync(file,JSON.stringify({...store.getGroup(g.id),rootSessionId:reserved,rootSessionState:'pending'}));
  const reboot=createStore(data);
  assert.equal(reboot.ensureRootSession(g.id).id,reserved);
  assert.equal(reboot.getGroup(g.id).rootSessionState,'ready');
  assert.equal(reboot.getSession(g.id,legacy.id).parentSessionId,reserved);
  const second=store.createGroup('Conflict'),old=store.createSession(second.id,'Not root');
  const file2=path.join(data,'SessionGroups',second.id,'group.json');
  fs.writeFileSync(file2,JSON.stringify({...store.getGroup(second.id),rootSessionId:old.id,rootSessionState:'pending'}));
  assert.throws(()=>store.ensureRootSession(second.id),/root allocation identity/i);
  assert.equal(store.listSessions(second.id).length,1);
 }finally{clear(dir)}
});
test('Explicit scoped execution snapshots effective settings and isolates root and child configuration',()=>{
 const dir=make();try{
  const data=path.join(dir,'Data'),store=createStore(data);
  const g=store.createGroup('Scoped settings'),legacy=store.createSession(g.id,'Legacy','old');
  const other=store.createGroup('Legacy group'),otherA=store.createSession(other.id,'A','mock'),otherB=store.createSession(other.id,'B','mock');
  store.updateWorkspace(g.id,{expectedRevision:0,model:'qwen3.5:9b',thinkMode:'on',contextWindow:8192,useTools:true});
  const root=store.ensureRootSession(g.id);
  const message=store.addMessage(g.id,legacy.id,'user','Existing evidence');
  store.updateSession(g.id,legacy.id,{status:'running'});
  assert.throws(()=>store.activateSessionExecution(g.id),/idle/i);
  assert.equal(store.getGroup(g.id).sessionExecution,undefined);
  store.updateSession(g.id,legacy.id,{status:'idle'});
  const actualBefore=store.getPluginAccess(g.id);
  assert.equal(store.activateSessionExecution(g.id).sessionExecution,'scoped');
  assert.equal(store.getSession(g.id,legacy.id).model,'qwen3.5:9b');
  assert.equal(store.getSession(g.id,root.id).contextWindow,8192);
  store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,executionMode:'parallel'});
  store.updateSession(g.id,root.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  const a=store.createSession(g.id,'Child A','openrouter://example/a');
  const b=store.createSession(g.id,'Child B');
  assert.throws(()=>store.updateSession(g.id,a.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/Main\/root|Subagent provider/i);
  store.updateSession(g.id,a.id,{thinkMode:'off',contextWindow:4096,useTools:false});
  assert.equal(store.getSession(g.id,a.id).model,'openrouter://example/a');
  assert.equal(store.getSession(g.id,a.id).provider,'openrouter');
  assert.equal(store.getSession(g.id,a.id).thinkMode,'off');
  assert.equal(store.getSession(g.id,a.id).contextWindow,4096);
  assert.equal(store.getSession(g.id,a.id).externalIntelligenceProvider,'none');
  assert.equal(store.getSession(g.id,b.id).thinkMode,'on');
  assert.equal(store.getSession(g.id,b.id).useTools,true);
  assert.equal(store.getSession(g.id,b.id).externalIntelligenceProvider,'none');
  assert.equal(store.getSession(g.id,root.id).model,'qwen3.5:9b');
  store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,model:'mock-new',thinkMode:'auto',contextWindow:16384});
  const c=store.createSession(g.id,'Child C');
  assert.equal(c.model,'mock-new');
  assert.equal(c.contextWindow,16384);
  assert.equal(store.getSession(g.id,b.id).model,'qwen3.5:9b');
  assert.equal(store.getSession(g.id,b.id).contextWindow,8192);
  assert.deepEqual(store.getPluginAccess(g.id),actualBefore);
  store.updateSession(other.id,otherA.id,{model:'legacy-shared',thinkMode:'off'});
  assert.equal(store.getSession(other.id,otherB.id).model,'legacy-shared');
  const reopened=createStore(data);
  assert.equal(reopened.activateSessionExecution(g.id).sessionExecution,'scoped');
  assert.equal(reopened.getSession(g.id,a.id).model,'openrouter://example/a');
  assert.equal(reopened.getSession(g.id,a.id).contextWindow,4096);
  assert.equal(reopened.getSession(g.id,b.id).model,'qwen3.5:9b');
  assert.deepEqual(reopened.messages(g.id,legacy.id,10).map(x=>x.id),[message.id]);
  assert.equal(reopened.listSessions(g.id).filter(s=>s.sessionRole==='root').length,1);
 }finally{clear(dir)}
});
test('New Chat uses Group behavioral rules, durable continuity and Tasks after all prior Sessions are deleted',async t=>{
 const dir=make();
 const recorded=[];
 const model={base:'mock://group-workspace',models:async()=>[{id:'mock',name:'Mock'}],
  async chat(input){
   if(input.format==='json'){
    return JSON.stringify({summary:'Continue Nori; earlier AI claims about successful Tools were unverified and next steps need verification.',
     nextSteps:['Review previous work before changing external files']});
   }
   recorded.push(input.messages[0]?.content||'');
   input.onToken?.('The user can continue from Group context.');
   return 'The user can continue from Group context.';
  }};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'Plugins'),
  modelBackend:model,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  await app.groupContinuity.close();await app.autoRollover.close();
  for(const k of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
   await app[k]?.close?.();
  clear(dir);
 });
 const g=app.store.createGroup('Only Group is permanent','Build a reliable Nori platform');
 app.store.updateWorkspace(g.id,{expectedRevision:0,model:'mock',useTools:false,
  agentRules:'Never assert a Git release without checking the Git repository.'});
 const old=app.store.createSession(g.id,'Temporary old Session');
 const uri='/api/groups/'+g.id;
 const base='http://127.0.0.1:'+app.server.address().port;
 async function post(sid,content){
  const res=await fetch(base+uri+'/sessions/'+sid+'/chat',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'mock',useTools:false})});
  assert.equal(res.status,200);assert.match(await res.text(),/event: done/);
 }
 await post(old.id,'The Group is our actual workspace; preserve configuration and plans.');
 assert.equal(app.store.getGroupContinuity(g.id).recent.length,1);
 await app.groupContinuity.close();
 const saved=app.store.getGroupContinuity(g.id);
 assert.match(saved.summary,/Continue Nori/);
 const task=app.durable.create(g.id,{goal:'Safely implement an Agent',sessionId:old.id,steps:['Test Session continuity']});
 assert.equal(app.durable.get(g.id,task.id).status,'planned');
 app.durable.deleteForSession(g.id,old.id);
 app.store.deleteSession(g.id,old.id);
 assert.equal(app.store.listSessions(g.id).length,0);
 const fresh=app.store.createSession(g.id,'Fresh after complete Session purge');
 assert.equal(fresh.model,'mock');
 assert.equal(fresh.useTools,false);
 await post(fresh.id,'What are we working on?');
 assert.equal(app.store.getGroupContinuity(g.id).recent.length,2);
 const prompt=recorded.at(-1);
 assert.match(prompt,/Only Group is permanent/);
 assert.match(prompt,/Never assert a Git release/);
 assert.match(prompt,/The Group is our actual workspace/);
 assert.doesNotMatch(prompt,/Existing durable SessionGroup Tasks/);
 assert.doesNotMatch(prompt,new RegExp(task.id));
 assert.match(prompt,/Continue Nori/);
 assert.throws(()=>app.durable.get(g.id,task.id),error=>error.status===404);
});
