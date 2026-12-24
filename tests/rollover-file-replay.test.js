import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';

test('a post-rollover Task Run cannot rewrite the same successful file with different contents',()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'nori-file-rollover-'));
 try{
  const store=createStore(path.join(home,'Data'));
  const group=store.createGroup('Synthetic replay test');
  const s1=store.createSession(group.id,'Original','test');
  const s2=store.createSession(group.id,'Successor','test');
  const tasks=createDurableTasks({store});
  const task=tasks.create(group.id,{goal:'Create code, then run tests',sessionId:s1.id});
  const {runId}=tasks.startTurn(group.id,task.id,s1.id);
  const file='T:\\SafeSynthetic\\main.js';
  const write=tasks.beforeAction(group.id,task.id,runId,{
   pluginId:'LocalComputer',toolName:'write_file',
   args:{path:file,content:'console.log(1)'},risk:'filesystem-write'});
  assert.match(write.fileTargetSha256,/^[0-9a-f]{64}$/);
  tasks.actionState(group.id,task.id,runId,write.id,'dispatching');
  tasks.actionState(group.id,task.id,runId,write.id,'succeeded',{externalActionId:'synthetic-receipt'});
  const taskFile=path.join(store.baseDir,'SessionGroups',group.id,'Tasks',task.id,'task.json');
  const raw=fs.readFileSync(taskFile,'utf8');
  assert(!raw.includes('SafeSynthetic')&&!raw.includes('console.log(1)'),'Journal must retain only hashes');
  const current=JSON.parse(raw);
  current.checkpoint={continuation:{
    sourceSessionId:s1.id,successorSessionId:s2.id,
    at:new Date(Date.now()+1000).toISOString()}};
  current.runningSessionId=s2.id;
  current.sessionId=s2.id;
  fs.writeFileSync(taskFile,JSON.stringify(current,null,2));
  assert.throws(()=>tasks.beforeAction(group.id,task.id,runId,{
   pluginId:'LocalComputer',toolName:'write_file',
   args:{path:'t:/safesynthetic/MAIN.js',content:'console.log(2)'},risk:'filesystem-write'
  }),e=>e.status===409&&/already written/.test(e.message));
  assert.equal(tasks.get(group.id,task.id).actions.length,1,'No second side-effect journal or dispatch');
  const other=tasks.beforeAction(group.id,task.id,runId,{
   pluginId:'LocalComputer',toolName:'write_file',
   args:{path:'T:/SafeSynthetic/second.js',content:'console.log(2)'},risk:'filesystem-write'});
  tasks.actionState(group.id,task.id,runId,other.id,'dispatching');
  tasks.actionState(group.id,task.id,runId,other.id,'succeeded');
  tasks.finishTurn(group.id,task.id,runId,{result:'success'});
  const future=tasks.startTurn(group.id,task.id,s2.id);
  assert.notEqual(future.runId,runId);
  const deliberate=tasks.beforeAction(group.id,task.id,future.runId,{
   pluginId:'LocalComputer',toolName:'write_file',
   args:{path:file,content:'console.log(3)'},risk:'filesystem-write'});
  assert.equal(deliberate.toolName,'write_file','A new explicit user turn can edit the same file');
 }finally{fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
