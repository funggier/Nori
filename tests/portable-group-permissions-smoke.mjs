// Real relocated Portable ZIP regression for durable Group workspace policy,
// Plugin permissions and Task/continuity surviving deletion of every Session.
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const target=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(target,'Runtime','node.exe')));
const {createStore}=await import(pathToFileURL(path.join(target,'src/core/storage.js')).href);
const {createDurableTasks}=await import(pathToFileURL(path.join(target,'src/core/durable-tasks.js')).href);
const store=createStore(path.join(target,'Data')),durable=createDurableTasks({store});
const g=store.createGroup('Acceptance Group policy continuity','Build tools reliably');
const separate=store.createGroup('Acceptance Isolated Group');
try{
 const first=store.createSession(g.id,'Short A','mock'),second=store.createSession(g.id,'Short B','mock');
 const workspace=store.getWorkspace(g.id);
 store.updateWorkspace(g.id,{expectedRevision:workspace.revision,
  model:'mock',useTools:false,thinkMode:'off',contextWindow:8192,
  agentRules:'Keep Group task progress, tool approvals and verifiable evidence separate from Session history.'});
 store.setPluginAccess(g.id,'LocalComputer',true,0);
 store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 const task=durable.create(g.id,{goal:'Long-lived Group task',sessionId:first.id,steps:['Verify source']});
 const user=store.addMessage(g.id,first.id,'user','All temporary Sessions can be deleted.');
 const assistant=store.addMessage(g.id,first.id,'assistant','This is a temporary reply, not verified progress',
  {status:'complete'});
 store.recordGroupTurn(g.id,{sessionId:first.id,userMessage:user,assistantMessage:assistant});
 store.deleteSession(g.id,first.id);
 store.deleteSession(g.id,second.id);
 assert.equal(store.listSessions(g.id).length,0);
 const restarted=createStore(path.join(target,'Data'));
 assert.equal(restarted.getWorkspace(g.id).agentRules.includes('verifiable evidence'),true);
 assert.equal(restarted.getPluginAccess(g.id).permissions.LocalComputer,'allow');
 assert.equal(restarted.getGroupContinuity(g.id).recent[0].userId,user.id);
 assert.equal(createDurableTasks({store:restarted}).get(g.id,task.id).status,'planned');
 const newSession=restarted.createSession(g.id,'Resumed Group after all Session deletion');
 assert.equal(newSession.useTools,false);
 assert.equal(newSession.model,'mock');
 assert.equal(newSession.thinkMode,'off');
 assert.equal(newSession.contextWindow,8192);
 assert.equal(restarted.messages(g.id,newSession.id,100).length,0);
 assert.equal(restarted.getWorkspace(separate.id).agentRules,'');
 assert.equal(restarted.getPluginAccess(separate.id).permissions.LocalComputer,undefined);
 console.log('PORTABLE_GROUP_DURABLE_WORKSPACE_PASS '+JSON.stringify({
  relocated:target,deletedAllSessions:true,resumedSessionEmpty:true,
  groupRules:true,modelToolsThinkingContext:true,pluginAllowPersisted:true,
  durableTaskPersisted:true,groupContinuityPersisted:true,otherGroupIsolated:true,
  bundledNode:process.version}));
}finally{
 store.deleteGroup(g.id);
 store.deleteGroup(separate.id);
}
