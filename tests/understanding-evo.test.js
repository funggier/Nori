import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openRecoverableUnderstanding} from '../src/core/understanding/recovery.js';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {reconcileGrounded} from '../src/core/understanding/structured.js';
import {createGroupContinuityRefiner} from '../src/core/group-continuity.js';
test('EVO R1: identical semantic state with new sources must create a durable coverage revision before pending acknowledgement',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-')),store=createStore(root),gid=store.createGroup('EVO').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store});
 const refiner=createGroupContinuityRefiner({store,memory,modelBackend:{chat:async()=>JSON.stringify({summary:'No substantive changes',nextSteps:[],userQuotes:[]})}});
 try{
  const life=await memory.lifecycle(gid);
  for(let i=1;i<=2;i++){
   const id='turn-'+i;
   life.begin({turnId:id,sessionId:sid,baseRevision:i-1,userMessage:{id:'user-'+i,content:'Hello'}});
   life.finishPending(id,{assistantId:'assistant-'+i,assistantExcerpt:'Hello',outcome:'success'});
   const pending=life.pending();
   assert.throws(()=>life.markConsolidated([id]),/no matching durable/);
   assert.equal(life.pendingCount(),1);
   assert.equal(await refiner.refine(gid,'mock',{turn:pending[0],pending}),true);
   const record=await memory.read(gid);
   assert.equal(record.revision,i);
   assert.deepEqual(record.source_refs,['user-message:user-'+i,'assistant-message:assistant-'+i]);
   life.markConsolidated([id]);
   life.update(id,{phase:'completed',finalRevision:i});
  }
  assert.equal(life.pendingCount(),0);
  assert.equal((await memory.verify(gid)).valid,true);
 }finally{await refiner.close();await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('EVO R2: exact substrings cannot remove negation or redact source context',()=>{
 const initial={goal:'Portable',current_state:'',requirements:[],decisions:[],open_questions:[],next_steps:[],evidence:[]};
 const recent=[{userId:'one',userExcerpt:'Do not support Linux. Windows only.'},{userId:'two',userExcerpt:'token: hidden; support macOS'},{userId:'three',userExcerpt:'Do we need single-file packaging?',userComplete:false}];
 const parsed={summary:'Packaging not decided',nextSteps:[],userQuotes:[{source:0,quote:'support Linux',kind:'requirement'},{source:0,quote:'Windows only',kind:'decision'},{source:1,quote:'support macOS',kind:'requirement'},{source:2,quote:'single-file packaging',kind:'goal'}]};
 const result=reconcileGrounded(initial,parsed,recent);
 assert.deepEqual(result.snapshot.evidence,[{claim:recent[0].userExcerpt,source:'user-message:one',status:'reported'},{claim:recent[2].userExcerpt,source:'user-excerpt:three',status:'reported'}]);
 assert.equal(result.rejected.length,1);assert.deepEqual(result.snapshot.requirements,[]);
});

test('EVO R3: provider that returns after cancellation cannot publish a stale Core revision',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-cancel-')),store=createStore(root),gid=store.createGroup('Cancel').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),controller=new AbortController();
 const refiner=createGroupContinuityRefiner({store,memory,modelBackend:{chat:async()=>{
  controller.abort(new Error('User stopped'));
  // Simulates a provider that does not honor the cancellation signal.
  return JSON.stringify({summary:'Late model result',nextSteps:[],userQuotes:[]});
 }}});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'cancel',sessionId:sid,baseRevision:0,userMessage:{id:'user-cancel',content:'Preserve this context'}});
  const pending=life.pending();
  assert.equal(await refiner.refine(gid,'mock',{turn:pending[0],pending,signal:controller.signal}),false);
  assert.equal((await memory.read(gid)).revision,0);
  assert.equal(life.pendingCount(),1);
  assert.throws(()=>life.markConsolidated(['cancel']),/no matching durable/);
  assert.equal(store.getGroupContinuity(gid).summary,'');
 }finally{await refiner.close();await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('EVO R4: corrupt recent backup is never reused and rotation retains valid older copies',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-backup-')),store=createStore(root),gid=store.createGroup('Backup').id;
 const memory=createUnderstandingManager({store});
 try{
  const folder=path.join(root,'SessionGroups',gid,'OngoingUnderstanding','Recovery');
  const first=await memory.read(gid);
  await memory.save(gid,{expectedRevision:0,understanding:{...first.understanding,current_state:'Initial'}});
  const old=await memory.backup(gid,{force:true});
  const middle=await memory.backup(gid,{force:true});
  const newest=await memory.backup(gid,{force:true});
  fs.writeFileSync(path.join(folder,newest.backup.file),'corrupt backup bytes');
  const replacement=await memory.backup(gid);
  assert.equal(replacement.created,true,'A fresh manifest cannot certify corrupt backup bytes');
  assert.ok(fs.existsSync(path.join(folder,old.backup.file)),'Rotation must not discard a valid older copy in favor of corrupt copies');
  assert.ok(fs.existsSync(path.join(folder,middle.backup.file)));
  assert.ok(fs.existsSync(path.join(folder,newest.backup.file)),'Damaged copies remain available for investigation');
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Scoped semantic-only advances force a new physical Group backup and recover the child head',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-scoped-backup-')),store=createStore(root),gid=store.createGroup('Scoped backup').id;
 const main=store.ensureRootSession(gid),child=store.createSession(gid,'Child'),memory=createUnderstandingManager({store});
 try{
  store.activateSessionExecution(gid);
  const first=await memory.backup(gid,{force:true});
  assert.equal(first.created,true);
  const owner=await memory.forSession(gid,child.id),before=await owner.read(gid);
  await owner.save(gid,{expectedRevision:before.revision,understanding:{...before.understanding,current_state:'Child-only semantic head'}});
  assert.equal((await memory.readSession(gid,main.id)).revision,0);
  const latest=await owner.backup(gid);
  assert.equal(latest.created,true,'A new scoped semantic head must not be skipped by the root-only throttle');
  assert.notEqual(latest.backup.file,first.backup.file);
  assert.equal(latest.backup.revision,first.backup.revision);
  assert.equal((await owner.backup(gid)).created,false,'Unchanged scoped heads should retain throttle');
  await memory.closeGroup(gid);
  fs.writeFileSync(path.join(root,'SessionGroups',gid,'OngoingUnderstanding','understanding.sqlite'),'damaged fixture');
  const recovered=await memory.readSession(gid,child.id);
  assert.equal(recovered.understanding.current_state,'Child-only semantic head');
  assert.equal(recovered.revision,1);
  assert.equal((await memory.recovery(gid)).state,'review_required');
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Understanding backup, verify and recovery work in deeply relocated Windows data folders',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-deep-portable-'));
 const folder=path.join(root,'Moved Nori '+ 'x'.repeat(Math.max(12,185-root.length)));
 const store=createStore(folder),gid=store.createGroup('Deep Portable').id;
 const memory=createUnderstandingManager({store});
 t.after(async()=>{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})});
 const first=await memory.read(gid);
 await memory.save(gid,{expectedRevision:0,understanding:{...first.understanding,current_state:'Recover from a long path'}});
 const backup=await memory.backup(gid,{force:true});
 assert.equal(backup.created,true);
 const dir=path.join(folder,'SessionGroups',gid,'OngoingUnderstanding');
 assert.ok(path.join(dir,'Recovery',backup.backup.file).length>260);
 await memory.closeGroup(gid);
 fs.writeFileSync(path.join(dir,'understanding.sqlite'),'damaged fixture');
 const recovered=await memory.read(gid);
 assert.equal(recovered.understanding.current_state,'Recover from a long path');
 assert.equal((await memory.lifecycleView(gid)).recovery.state,'review_required');
 assert.equal((await memory.verify(gid)).valid,true);
});
test('EVO R4: missing main database with unusable backup metadata fails closed',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-missing-'));
 try{
  const folder=path.join(dir,'Recovery');fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder,'backup-1700000000000-00000000-0000-0000-0000-000000000000.sqlite'),'unreadable backup');
  assert.throws(()=>{const opened=openRecoverableUnderstanding(dir);opened.close()},/no verified backup/i);
  assert.equal(fs.existsSync(path.join(dir,'understanding.sqlite')),false,'Do not silently initialize an empty Core');
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});

const evoAnalysis={interpretation:'Continue task',goal:'Improve Nori',context:'Current state',uncertainty:'None',approach:'Inspect effects',continuation:true};
const evoAction={pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/fixture.txt',content:'one'}};
test('EVO R5: a prepared mutation cannot dispatch after its owning Analysis changed',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-fence-')),store=createStore(root),gid=store.createGroup('Fence').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'old',sessionId:sid,baseRevision:0});
  life.update('old',{phase:'acting',analysis:evoAnalysis});
  const effect=life.beforeEffect('old',evoAction);
  life.update('old',{phase:'acting',analysis:{...evoAnalysis,approach:'Revised approach'}});
  assert.throws(()=>life.effectState('old',effect.id,'dispatching'),/Analysis|approval/i);
  const revised=life.beforeEffect('old',evoAction);
  life.update('old',{phase:'consolidating'});
  assert.throws(()=>life.effectState('old',revised.id,'dispatching'),/Analysis|approval/i);
  assert.throws(()=>life.effectState('old',effect.id,'dispatching'),/Analysis|approval/i);
  life.update('old',{phase:'completed'});
  life.begin({turnId:'new',sessionId:sid,baseRevision:0});
  life.update('new',{phase:'acting',analysis:evoAnalysis});
  assert.throws(()=>life.effectState('old',effect.id,'dispatching'),/Analysis|approval/i);
  assert.equal(life.effects().unresolved.length,0);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('EVO R5: overlapping preparations of the same effect cannot dispatch twice',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evo-duplicate-')),store=createStore(root),gid=store.createGroup('Duplicate').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'one',sessionId:sid,baseRevision:0});
  life.update('one',{phase:'acting',analysis:evoAnalysis});
  const first=life.beforeEffect('one',evoAction);
  assert.throws(()=>life.beforeEffect('one',evoAction),/approval|already/i);
  life.effectState('one',first.id,'dispatching');
  life.effectState('one',first.id,'succeeded');
  assert.throws(()=>life.beforeEffect('one',evoAction),/already recorded/i);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
