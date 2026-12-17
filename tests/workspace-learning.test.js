import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createGroupContinuityRefiner} from '../src/core/group-continuity.js';
import {createWorkspaceKnowledge} from '../src/core/workspace-knowledge.js';
const source={userId:'u1',assistantId:'a1',sessionId:'s1',userExcerpt:'Portable โปรแกรมต้องใช้ relative path ไม่ใช้ absolute path',assistantExcerpt:'A possible solution is resolving resources from the application root.'};
const proposal={source:0,role:'user',category:'procedure',title:'Portable relative path',insight:'ใช้ relative path สำหรับโปรแกรม portable',conditions:'โปรแกรมย้ายโฟลเดอร์',quote:'relative path ไม่ใช้ absolute path'};
test('workspace learning: provenance, nonverified status, dedupe, scope, Thai search and restart',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-')),store=createStore(root),a=store.createGroup('A').id,b=store.createGroup('B').id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 try{
  assert.deepEqual(knowledge.learn(a,[proposal],[source]),{accepted:1,added:1,linked:1});
  assert.deepEqual(knowledge.learn(a,[proposal],[source]),{accepted:1,added:0,linked:0});
  assert.deepEqual(knowledge.learn(a,[proposal],[{...source,userId:'u2'}]),{accepted:1,added:0,linked:1});
  assert.equal(knowledge.search(a,'relative path').length,1);
  assert.equal(knowledge.search(a,'ย้ายโฟลเดอร์').length,1);
  assert.equal(knowledge.search(a,'UNRELATED').length,0);
  assert.equal(knowledge.search(b,'relative path').length,0);
  const [record]=knowledge.search(a,'relative path');
  assert.equal(record.status,'hypothesis');
  assert.equal(record.sources.length,2);
  assert.equal(record.sources[0].excerpt,source.userExcerpt);
  assert.equal(knowledge.learn(a,[{...proposal,quote:'invented'}],[source]).accepted,0);
  assert.equal(knowledge.learn(a,[{...proposal,insight:'token: secret'}],[source]).accepted,0);
  assert.equal(knowledge.learn(a,[proposal],[{...source,userExcerpt:'password: hidden '+source.userExcerpt}]).accepted,0);
  assert.equal(knowledge.learn(a,[{...proposal,role:'assistant',quote:'application root',insight:'A hypothesis about root paths'}],[source]).accepted,1);
  knowledge.close();
  knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  assert.equal(knowledge.search(a,'relative path').length,2);
  store.setPluginAccess(a,'EpiWeave',false,store.getPluginAccess(a).revision);
  assert.equal(knowledge.search(a,'relative path').length,0);
  assert.equal(knowledge.learn(a,[proposal],[source]).added,0);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('normal Core consolidation automatically writes a private candidate with no extra model call',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-hook-')),store=createStore(root),gid=store.createGroup('Learning').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 let calls=0;
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls++;assert.ok(options.format.properties.knowledge);
  return JSON.stringify({summary:'Portable resource locations',nextSteps:[],userQuotes:[],knowledge:[proposal]});
 }}});
 try{
  const turn={...source,sessionId:sid,toolActivity:false,outcome:'success'};
  assert.equal(await refiner.refine(gid,'mock',{turn,pending:[turn]}),true);
  assert.equal(calls,1);
  assert.equal((await memory.read(gid)).revision,1);
  assert.equal(knowledge.search(gid,'relative path').length,1);
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('durable tool evidence inbox survives restart, rejects ungrounded proposals and reviews atomically',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-inbox-')),store=createStore(root),a=store.createGroup('A').id,b=store.createGroup('B').id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const failure={turnId:'t1',sessionId:'s1',ordinal:1,trace:{pluginId:'LocalComputer',toolName:'read_text_file',status:'tool_error',readOnly:true,actionId:'receipt-1',arguments:{password:'sensitive'}}};
 try{
  assert.equal(knowledge.queueOutcome(a,failure),true);
  assert.equal(knowledge.queueOutcome(a,failure),false);
  assert.equal(knowledge.queueOutcome(a,{...failure,ordinal:2,trace:{...failure.trace,toolName:'invalid password: hidden'}}),false);
  assert.equal(knowledge.queueOutcome(a,{...failure,ordinal:3,trace:{...failure.trace,status:'success',actionId:'receipt-2'}}),true);
  knowledge.close();
  knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  const pending=knowledge.pendingOutcomes(a);
  assert.equal(pending.length,2);
  assert.equal(knowledge.pendingOutcomes(b).length,0);
  assert.doesNotMatch(JSON.stringify(pending),/sensitive|password/);
  const idea={...proposal,role:'tool',category:'troubleshooting',title:'Inspect file read failure',insight:'Investigate file reading prerequisites rather than repeating a failed operation',quote:'tool_error'};
  assert.equal(knowledge.learn(a,[{...idea,quote:'invented'}],[],pending).accepted,0);
  assert.equal(knowledge.pendingOutcomes(a).length,2);
  assert.equal(knowledge.learn(a,[idea],[],pending).added,1);
  assert.equal(knowledge.pendingOutcomes(a).length,0);
  const record=knowledge.search(a,'file read')[0];
  assert.equal(record.status,'hypothesis');assert.equal(record.sources[0].receipt.status,'tool_error');
  assert.equal(record.sources[0].receipt.actionId,'receipt-1');
  assert.equal(knowledge.queueOutcome(a,{...failure,ordinal:4}),true);
  knowledge.learn(a,[],[],knowledge.pendingOutcomes(a));
  assert.equal(knowledge.pendingOutcomes(a).length,0,'An explicit empty extraction reviews the queue without inventing knowledge');
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
