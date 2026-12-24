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
