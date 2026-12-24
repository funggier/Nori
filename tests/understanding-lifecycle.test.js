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

test('Stale approvals cannot dispatch and in-flight effects cannot be manually resolved before recovery',async()=>{
 const root=dir(),store=createStore(root),gid=store.createGroup('Approval boundary').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'stale-approval',sessionId:sid,baseRevision:0});
  life.update('stale-approval',{phase:'acting',analysis});
  const stale=life.beforeEffect('stale-approval',{...action,args:{path:'T:/stale-approval.txt',content:'must not dispatch'}});
  assert.equal(life.effects().recent[0].status,'awaiting_approval');
  life.update('stale-approval',{phase:'consolidating'});
  assert.throws(()=>life.effectState('stale-approval',stale.id,'dispatching'),/approval is no longer valid/);
  assert.equal(life.effects().recent[0].status,'blocked');
  assert.deepEqual(life.effects().unresolved,[]);

  life.update('stale-approval',{phase:'acting'});
  const inFlight=life.beforeEffect('stale-approval',{...action,args:{path:'T:/in-flight.txt',content:'outcome unknown'}});
  life.effectState('stale-approval',inFlight.id,'dispatching');
  assert.throws(()=>life.resolve(inFlight.id,{status:'verified_failed',note:'Premature review'}),error=>error.status===404);
  assert.equal(life.effects().unresolved[0].status,'dispatching');
  life.settle('stale-approval');
  assert.equal(life.effects().unresolved[0].status,'uncertain');
  const reviewed=life.resolve(inFlight.id,{status:'verified_failed',note:'Independent readback confirms the target was not changed.'});
  assert.equal(reviewed.status,'blocked');
  assert.match(reviewed.resolution,/Independent readback confirms the target was not changed/);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});

test('Core Effect review conformance: every allowed status, exact Group scope, evidence and one-time resolution',async()=>{
 const root=dir(),store=createStore(root),group=store.createGroup('Effect review').id,foreignGroup=store.createGroup('Foreign effect').id;
 const sid=store.createSession(group).id,foreignSid=store.createSession(foreignGroup).id;
 const memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(group),foreignLife=await memory.lifecycle(foreignGroup);
  life.begin({turnId:'review-matrix',sessionId:sid,baseRevision:0});
  life.update('review-matrix',{phase:'acting',analysis:{...analysis,continuation:false}});
  foreignLife.begin({turnId:'foreign-review',sessionId:foreignSid,baseRevision:0});
  foreignLife.update('foreign-review',{phase:'acting',analysis:{...analysis,continuation:false}});
  const foreign=foreignLife.beforeEffect('foreign-review',{...action,args:{path:'T:/foreign-review.txt',content:'foreign'}});
  foreignLife.effectState('foreign-review',foreign.id,'dispatching');
  foreignLife.effectState('foreign-review',foreign.id,'uncertain');
  foreignLife.settle('foreign-review');foreignLife.update('foreign-review',{phase:'interrupted'});
  assert.throws(()=>life.resolve(foreign.id,{status:'verified_succeeded',note:'Wrong Group attempt'}),error=>error.status===404);
  assert.equal(foreignLife.effects().unresolved[0].id,foreign.id);
  const cases=[
   ['verified_succeeded','succeeded'],
   ['verified_failed','blocked'],
   ['not_executed','blocked'],
   ['dismissed','dismissed']
  ];
  const effects=[];
  for(let i=0;i<cases.length;i++){
   const effect=life.beforeEffect('review-matrix',{...action,args:{path:'T:/review-'+i+'.txt',content:'review '+i}});
   life.effectState('review-matrix',effect.id,'dispatching');
   life.effectState('review-matrix',effect.id,'uncertain');
   effects.push(effect);
  }
  life.settle('review-matrix');life.update('review-matrix',{phase:'interrupted'});
  for(let i=0;i<cases.length;i++){
   const [status,expected]=cases[i],effect=life.resolve(effects[i].id,{status,note:'Independent evidence for '+status});
   assert.equal(effect.status,expected);
   assert.match(effect.resolution,new RegExp('Operator review: '+status));
   assert.throws(()=>life.resolve(effects[i].id,{status,note:'Duplicate review'}),error=>error.status===404);
  }
  assert.deepEqual(life.effects().unresolved,[]);
  assert.equal(life.countUnresolved(),1,'Dismissed remains counted as unresolved governance debt');
  assert.equal(foreignLife.effects().unresolved[0].id,foreign.id);
  assert.throws(()=>life.resolve(effects[0].id,{status:'unknown',note:'Evidence'}),error=>error.status===400);
  assert.throws(()=>life.resolve(effects[0].id,{status:'verified_succeeded',note:'  '}),error=>error.status===400);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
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

test('Uncertain resource scopes block only the matching Creative Apps provider and EpiWeave claim',async()=>{
 const root=dir(),store=createStore(root),gid=store.createGroup('Resource scopes').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'old-provider',sessionId:sid,baseRevision:0});
  life.update('old-provider',{phase:'acting',analysis:{...analysis,continuation:false}});
  const providerEffect=life.beforeEffect('old-provider',{pluginId:'CreativeApps',toolName:'vgate_provider_configure',
    risk:'application-configuration',args:{provider:'blender',allowedRoot:'T:\\\\Blender\\\\ProjectA'}});
  life.effectState('old-provider',providerEffect.id,'dispatching');
  life.settle('old-provider');life.update('old-provider',{phase:'interrupted'});
  life.begin({turnId:'new-provider',sessionId:sid,baseRevision:0});
  life.update('new-provider',{phase:'acting',analysis:{...analysis,continuation:false}});
  assert.throws(()=>life.beforeEffect('new-provider',{pluginId:'CreativeApps',toolName:'creative_set_program_location',
    risk:'application-configuration',args:{provider:'blender',location:'D:\\\\Blender\\\\ProjectB'}}),/resource remains uncertain/);
  assert.ok(life.beforeEffect('new-provider',{pluginId:'CreativeApps',toolName:'vgate_provider_set_enabled',
    risk:'application-configuration',args:{provider:'unity',enabled:true}}));
  life.update('new-provider',{phase:'completed',finalRevision:0});

  life.begin({turnId:'old-claim',sessionId:sid,baseRevision:0});
  life.update('old-claim',{phase:'acting',analysis:{...analysis,continuation:false}});
  const claimEffect=life.beforeEffect('old-claim',{pluginId:'EpiWeave',toolName:'epiweave_record',
    risk:'global-knowledge-write',args:{dedupeKey:'group:source-claim-1',subject:'Nori',predicate:'status',object:'A'}});
  life.effectState('old-claim',claimEffect.id,'dispatching');
  life.settle('old-claim');life.update('old-claim',{phase:'interrupted'});
  life.begin({turnId:'new-claim',sessionId:sid,baseRevision:0});
  life.update('new-claim',{phase:'acting',analysis:{...analysis,continuation:false}});
  assert.throws(()=>life.beforeEffect('new-claim',{pluginId:'EpiWeave',toolName:'epiweave_record',
    risk:'global-knowledge-write',args:{dedupeKey:'group:source-claim-1',subject:'Nori',predicate:'status',object:'B'}}),/resource remains uncertain/);
  assert.ok(life.beforeEffect('new-claim',{pluginId:'EpiWeave',toolName:'epiweave_record',
    risk:'global-knowledge-write',args:{dedupeKey:'group:source-claim-2',subject:'Nori',predicate:'status',object:'A'}}));
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('A generic uncertain directory scope conflicts with a different file effect on the same target',async()=>{
 const root=dir(),store=createStore(root),gid=store.createGroup('Cross-kind resource scope').id,sid=store.createSession(gid).id,memory=createUnderstandingManager({store});
 try{
  const life=await memory.lifecycle(gid);
  life.begin({turnId:'old-directory',sessionId:sid,baseRevision:0});
  life.update('old-directory',{phase:'acting',analysis:{...analysis,continuation:false}});
  const effect=life.beforeEffect('old-directory',{pluginId:'LocalComputer',toolName:'create_directory',risk:'file-write',args:{path:'T:\\\\NoriResourceScope\\\\Shared'}});
  life.effectState('old-directory',effect.id,'dispatching');life.settle('old-directory');
  life.update('old-directory',{phase:'interrupted'});
  life.begin({turnId:'new-file',sessionId:sid,baseRevision:0});
  life.update('new-file',{phase:'acting',analysis:{...analysis,continuation:false}});
  assert.throws(()=>life.beforeEffect('new-file',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',
    args:{path:'T:\\\\NoriResourceScope\\\\Shared',content:'different payload'}}),/resource remains uncertain/);
  assert.ok(life.beforeEffect('new-file',{pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',
    args:{path:'T:\\\\NoriResourceScope\\\\Other.txt',content:'independent resource'}}));
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});