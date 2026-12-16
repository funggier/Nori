import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createUnderstandingManager} from '../src/core/understanding.js';

const analysis={interpretation:'Resume archived work',goal:'Fixture',context:'Use receipts',uncertainty:'Read actual state',approach:'Inspect',continuation:true};
test('Migration is transactional, group scoped and preserves reviews across reopening without altering legacy originals',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-migrate-')),store=createStore(root),gid=store.createGroup('Migration').id,sid=store.createSession(gid).id;
 let durable=createDurableTasks({store}),memory;
 try{
  const task=durable.create(gid,{goal:'Preserve files',sessionId:sid,steps:['Write fixture']});
  const run=durable.startTurn(gid,task.id,sid);
  const args={path:'T:/fixture.txt',content:'expected'};
  const action=durable.beforeAction(gid,task.id,run.runId,{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args});
  durable.actionState(gid,task.id,run.runId,action.id,'dispatching');
  // Simulated crash: new durable manager recovers only the ledger, never executes a tool.
  durable=createDurableTasks({store});
  const original=durable.get(gid,task.id);
  assert.equal(original.status,'needs_review');
  const makeMemory=()=>createUnderstandingManager({store,coreRequired:true,legacyTasks:g=>durable.exportForUnderstanding(g)});
  memory=makeMemory();
  let life=await memory.lifecycle(gid);
  assert.equal(life.effects().unresolved[0].id,action.id);
  const observation={pluginId:'LocalComputer',args:{path:args.path},execution:{success:true,actionId:randomUUID(),toolName:'file_hash',result:{structuredContent:{algorithm:'sha256',path:args.path,digest:createHash('sha256').update(args.content).digest('hex'),stability:{stable_observed:true,path_identity_stable:true}}}}};
  assert.deepEqual(life.reconcileFromRead(observation),[action.id]);
  assert.equal(life.effects().unresolved.length,0);
  assert.equal(life.importLegacy(durable.exportForUnderstanding(gid)),0);
  const backup=await memory.backup(gid,{force:true});
  assert.equal(backup.created,true);
  await memory.close();memory=makeMemory();
  life=await memory.lifecycle(gid);
  assert.equal(life.effects().unresolved.length,0);
  assert.equal(life.effects().recent.find(x=>x.id===action.id).status,'succeeded');
  assert.equal(life.legacyOverview().length,1);
  assert.deepEqual(durable.get(gid,task.id),original);
  life.begin({turnId:'resume',sessionId:sid,baseRevision:0});
  life.update('resume',{phase:'acting',analysis});
  assert.throws(()=>life.beforeEffect('resume',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{content:args.content,path:args.path}}),/already recorded/);
  life.update('resume',{phase:'completed',finalRevision:0});
  // Simulate a downgrade modifying an already archived source: do not silently
  // overwrite an authoritative Core review with older state.
  await memory.close();memory=null;
  const file=path.join(root,'SessionGroups',gid,'Tasks',task.id,'task.json');
  fs.writeFileSync(file,JSON.stringify({...original,summary:'Changed in older version'}));
  memory=makeMemory();
  await assert.rejects(memory.lifecycle(gid),/source changed after migration/);
 }finally{await memory?.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Active work checkpoint and source-linked history survive a restart without replay',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-work-core-')),store=createStore(root),gid=store.createGroup('Work').id,sid=store.createSession(gid).id;
 let memory=createUnderstandingManager({store});
 try{
  let life=await memory.lifecycle(gid);
  life.begin({turnId:'long',sessionId:sid,baseRevision:0,userMessage:{id:randomUUID(),content:'Work'}});
  life.update('long',{phase:'acting',analysis});
  const effect=life.beforeEffect('long',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/fixture.txt',content:'test'}});
  life.effectState('long',effect.id,'dispatching');
  life.effectState('long',effect.id,'succeeded',{externalActionId:randomUUID()});
  const receipt=randomUUID();
  const checkpoint=await memory.checkpointActiveWork(gid,'long',{roundsCompleted:12,trace:[{readOnly:true,status:'success',actionId:receipt,toolName:'file_hash',output:'must not persist raw result'}]});
  assert.equal(checkpoint.counts.succeeded,1);
  assert.deepEqual(checkpoint.effectIds,[effect.id]);
  assert.deepEqual(checkpoint.readReceipts,[{id:receipt,toolName:'file_hash'}]);
  assert.equal(checkpoint.historyRevision,1);
  await memory.close();memory=createUnderstandingManager({store});
  life=await memory.lifecycle(gid);
  assert.equal(life.view().current.phase,'interrupted');
  assert.equal(life.view().current.workCheckpoint.roundsCompleted,12);
  assert.equal(life.effects().recent[0].status,'succeeded');
  const work=await memory.readWork(gid);
  assert.equal(work.revision,1);
  assert.ok(work.source_refs.includes('effect:'+effect.id));
  assert.ok(work.source_refs.includes('broker-read:'+receipt));
  assert.doesNotMatch(JSON.stringify(work),/must not persist raw result/);
  assert.equal(life.pendingCount(),1);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});

test('EVO R7: interrupted checkpoint projection is recovered before analysis rotates; work-only changes trigger a fresh backup',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-work-')),store=createStore(root),gid=store.createGroup('Checkpoint').id,sid=store.createSession(gid).id;
 let memory=createUnderstandingManager({store,coreRequired:true});
 try{
  let life=await memory.lifecycle(gid);
  await memory.backup(gid,{force:true});
  life.begin({turnId:'pending-work',sessionId:sid,baseRevision:0});
  life.update('pending-work',{phase:'acting',analysis});
  life.workCheckpoint('pending-work',{roundsCompleted:12});
  assert.equal((await memory.readWork(gid)).exists,false,'Simulate interruption between slot save and history projection');
  await memory.close();memory=createUnderstandingManager({store,coreRequired:true});
  life=await memory.lifecycle(gid);
  assert.equal(life.view().current.phase,'interrupted');
  const restored=await memory.readWork(gid);
  assert.equal(restored.revision,1);
  assert.ok(restored.source_refs.includes('analysis:pending-work'));
  const next=await memory.backup(gid);
  assert.equal(next.created,true,'Work history revision advanced despite unchanged semantic revision');
  assert.equal(next.backup.workRevision,1);
  await memory.close();memory=createUnderstandingManager({store,coreRequired:true});
  life=await memory.lifecycle(gid);
  assert.equal((await memory.readWork(gid)).revision,1,'Recovery is idempotent');
  life.begin({turnId:'next',sessionId:sid,baseRevision:0});
  life.update('next',{phase:'completed'});
  assert.equal((await memory.readWork(gid)).revision,1);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});
