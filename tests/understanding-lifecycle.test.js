import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {analyzeUnderstanding} from '../src/core/understanding/analysis.js';
const analysis={interpretation:'Continue project',goal:'Improve Nori',context:'Existing understanding',uncertainty:'Check file',approach:'Inspect first',continuation:true};
const dir=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-lifecycle-'));
const action={pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'T:/test.txt',content:'verified'}};
test('Atomic current/previous analysis, crash recovery and canonical duplicate prevention across turns',async()=>{
 const root=dir(),store=createStore(root);
 const a=store.createGroup('A'),b=store.createGroup('B'),s=store.createSession(a.id),s2=store.createSession(a.id);
 let memory=createUnderstandingManager({store});
 try{
  let life=await memory.lifecycle(a.id);
  life.begin({turnId:'turn-1',sessionId:s.id,baseRevision:0});
  assert.throws(()=>life.beforeEffect('turn-1',action),/Analysis must complete/);
  life.update('turn-1',{phase:'acting',analysis});
  const effect=life.beforeEffect('turn-1',action);
  life.effectState('turn-1',effect.id,'dispatching');
  assert.equal((await memory.lifecycle(b.id)).view().current,null);
  await memory.close();
  memory=createUnderstandingManager({store});
  life=await memory.lifecycle(a.id);
  assert.equal(life.view().current.phase,'interrupted');
  assert.equal(life.effects().unresolved[0].id,effect.id);
  life.begin({turnId:'turn-2',sessionId:s2.id,baseRevision:0});
  assert.equal(life.view().previous.turnId,'turn-1');
  life.update('turn-2',{phase:'acting',analysis});
  assert.throws(()=>life.beforeEffect('turn-2',action),/uncertain/);
  assert.equal(life.beforeEffect('turn-2',{...action,risk:'read-only'}),null);
  assert.throws(()=>life.resolve(effect.id,{status:'verified_succeeded'}),/reason/);
  life.resolve(effect.id,{status:'verified_succeeded',note:'Operator checked the target file'});
  assert.throws(()=>life.beforeEffect('turn-2',{...action,args:{content:'verified',path:'T:/test.txt'}}),/already recorded/);
  life.update('turn-2',{phase:'completed',finalRevision:0});
  life.begin({turnId:'turn-3',sessionId:s2.id,baseRevision:0});
  life.begin({turnId:'turn-3',sessionId:s2.id,baseRevision:0});
  assert.equal(life.view().previous.turnId,'turn-2');
  life.update('turn-3',{phase:'acting',analysis:{...analysis,continuation:false}});
  assert.ok(life.beforeEffect('turn-3',action));
  life.settle('turn-3');life.update('turn-3',{phase:'interrupted'});
  assert.equal(life.effects().unresolved.length,0);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Verified rotating backup, corrupted database quarantine, recovery hold and revision restore',async()=>{
 const root=dir(),store=createStore(root),gid=store.createGroup('Backup').id,sid=store.createSession(gid).id;
 let memory=createUnderstandingManager({store});
 try{
  const first=await memory.read(gid);
  await memory.save(gid,{expectedRevision:0,understanding:{...first.understanding,current_state:'Verified prior understanding'}});
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'one',sessionId:sid,baseRevision:1});
  life.update('one',{phase:'acting',analysis});
  const effect=life.beforeEffect('one',action);
  life.effectState('one',effect.id,'dispatching');
  const backup=await memory.backup(gid,{force:true});
  assert.equal(backup.created,true);assert.equal(backup.backup.revision,1);
  life.effectState('one',effect.id,'succeeded');
  life.update('one',{phase:'completed',finalRevision:1});
  await memory.note(gid,{kind:'state',text:'New understanding after backup',expectedRevision:1});
  await memory.close();
  const folder=path.join(root,'SessionGroups',gid,'OngoingUnderstanding');
  fs.writeFileSync(path.join(folder,'understanding.sqlite'),'deliberately corrupt database');
  memory=createUnderstandingManager({store});
  const restored=await memory.read(gid);
  assert.equal(restored.revision,1);
  assert.equal(restored.understanding.current_state,'Verified prior understanding');
  const view=await memory.lifecycleView(gid);
  assert.equal(view.recovery.state,'review_required');
  assert.equal(view.current.phase,'interrupted');
  assert.equal(view.unresolved[0].id,effect.id);
  assert.equal(fs.readFileSync(path.join(folder,'Recovery',view.recovery.quarantine,'understanding.sqlite'),'utf8'),'deliberately corrupt database');
  await memory.acknowledgeRecovery(gid,'I inspected the lost interval');
  assert.equal((await memory.recovery(gid)).state,'acknowledged');
  await memory.note(gid,{kind:'state',text:'Reconciled new state',expectedRevision:1});
  await memory.restoreRevision(gid,1,2);
  assert.equal((await memory.read(gid)).revision,3);
  assert.equal((await memory.readRevision(gid,2)).understanding.current_state,'Reconciled new state');
  assert.equal((await memory.verify(gid)).verified_revisions,3);
  for(let i=0;i<4;i++)await memory.backup(gid,{force:true});
  assert.equal((await memory.lifecycleView(gid)).backups.length,3);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Analysis output is a structured explanation, invalid output rejected and credential-shaped fields omitted',async()=>{
 const output=await analyzeUnderstanding({model:'mock',sessionId:'test',context:{understanding:'example'},chat:async input=>{
  assert.equal(input.stream,false);assert.equal(input.tools,undefined);
  assert.match(input.messages[0].content,/NOT hidden chain-of-thought/);
  return JSON.stringify({...analysis,context:'token: abcdefghijklmnop'});
 }});
 assert.equal(output.context,'[Sensitive detail omitted]');
 await assert.rejects(analyzeUnderstanding({model:'mock',context:{},chat:async()=>JSON.stringify({summary:'not valid'})}),/valid observable/);
});

test('Dismissed uncertain effect cannot be replayed by a fresh non-continuation turn',async()=>{
 const root=dir(),store=createStore(root),gid=store.createGroup('Review').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'old',sessionId:sid,baseRevision:0});
  life.update('old',{phase:'acting',analysis});
  const effect=life.beforeEffect('old',action);
  life.effectState('old',effect.id,'dispatching');
  life.settle('old');life.update('old',{phase:'interrupted'});
  life.resolve(effect.id,{status:'dismissed',note:'No reliable readback available'});
  life.begin({turnId:'new',sessionId:sid,baseRevision:0});
  life.update('new',{phase:'acting',analysis:{...analysis,continuation:false}});
  assert.throws(()=>life.beforeEffect('new',action),/already recorded/);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
