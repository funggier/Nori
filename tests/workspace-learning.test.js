import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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
test('NoriCortex scoped consolidation learns once from exact child sources without consuming sibling history',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-cortex-scope-')),store=createStore(dir,{coreManagedMemory:true}),gid=store.createGroup('Cortex Learning').id;
 const root=store.ensureRootSession(gid),child=store.createSession(gid,'Child');store.activateSessionExecution(gid);
 const memory=createUnderstandingManager({store,coreRequired:true}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 let calls=0;
 const childTurn={...source,sessionId:child.id,toolActivity:false,outcome:'success'};
 const sibling={...source,userId:'sibling-u',assistantId:'sibling-a',sessionId:root.id,userExcerpt:'Private sibling context must not be consumed'};
 knowledge.queueDialogue(gid,[sibling]);
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls++;
  assert.ok(options.format.properties.knowledge);
  assert.doesNotMatch(JSON.stringify(options.messages),/Private sibling context/);
  return JSON.stringify({summary:'Child learned portable resource locations',nextSteps:[],userQuotes:[],knowledge:[proposal]});
 }}});
 try{
  assert.equal(await refiner.refine(gid,'mock',{turn:childTurn,pending:[childTurn],sessionId:child.id}),true);
  assert.equal(calls,1);
  assert.equal((await memory.readSession(gid,child.id)).revision,1);
  assert.equal((await memory.readSession(gid,root.id)).revision,0);
  assert.equal(knowledge.search(gid,'relative path').length,1);
  assert.ok(knowledge.pendingDialogue(gid).some(item=>item.messageId==='sibling-u'));
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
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
test('dialogue recovery: missing extraction does not discard source and history is recovered after reopening',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-dialogue-recovery-')),store=createStore(root),gid=store.createGroup('Learning').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store});let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 let refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async()=>JSON.stringify({summary:'First attempt',nextSteps:[],userQuotes:[]})}});
 const old={...source,sessionId:sid};
 try{
  assert.equal(await refiner.refine(gid,'mock',{turn:old,pending:[old]}),true);
  assert.equal(knowledge.pendingDialogue(gid).length,2);
  await refiner.close();knowledge.close();knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  let calls=0;
  refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
   calls++;
   const input=JSON.parse(options.messages[1].content),index=input.historyEvidence.findIndex(x=>x.role==='user'&&x.excerpt.includes('relative path'));
   assert.ok(index>=0);
   return JSON.stringify({summary:'Recovered learning',nextSteps:[],userQuotes:[],knowledge:[{...proposal,role:'history',source:index}]});
  }}});
  const turn={sessionId:sid,userId:'u2',userExcerpt:'Another question'};
  assert.equal(await refiner.refine(gid,'mock',{turn,pending:[turn]}),true);
  assert.equal(calls,1);assert.equal(knowledge.pendingDialogue(gid).length,0);
  assert.equal(knowledge.search(gid,'relative path')[0].sources[0].messageId,'u1');
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('historical backfill is bounded, restartable, group scoped, and skips credential-shaped source',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-backfill-')),store=createStore(root),gid=store.createGroup('Old').id,other=store.createGroup('Other').id,sid=store.createSession(gid).id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 try{
  for(let i=0;i<29;i++)store.addMessage(gid,sid,'user','Historical useful source '+i);
  store.addMessage(gid,sid,'user','password: sensitive');
  assert.equal(knowledge.backfill(gid).added,23);
  knowledge.close();knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  assert.equal(knowledge.backfill(gid).added,6);
  assert.equal(knowledge.backfill(gid).complete,true);
  assert.equal(knowledge.pendingDialogue(other).length,0);
  let count=0;
  for(let pending; (pending=knowledge.pendingDialogue(gid)).length;){
   assert.doesNotMatch(JSON.stringify(pending),/sensitive/);
   count+=pending.length;knowledge.learn(gid,[],[],[],pending);
  }
  assert.equal(count,29);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('terminal managed test evidence records actual exit outcome and no raw arguments',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-terminal-')),store=createStore(root),gid=store.createGroup('Test').id,sid=store.createSession(gid).id;
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const repo=path.join(root,'private-repo'),started='2026-12-17T01:00:00.000Z',finished='2026-12-17T01:01:00.000Z',proc='proc-123-1';
 const action=(tool,data,args={},actionId=crypto.randomUUID())=>knowledge.observe(gid,{sessionId:sid,pluginId:'LocalComputer',args,execution:{toolName:tool,success:true,actionId,result:{content:[{type:'text',text:JSON.stringify(data)}]}}});
 try{
  assert.equal(action('run_tests',{started:true,operation:'test',project_path:repo,session:{session_id:proc,cwd:repo,started_at:started}},{project_path:repo}),true);
  assert.equal(knowledge.pendingOutcomes(gid).length,0,'A start is not a test outcome');
  const end={session:{session_id:proc,started_at:started,completed_at:finished,running:false,streams_closed:true,exit_code:1},stdout:'password: secret'};
  assert.equal(action('read_process_events',end,{session_id:proc}),true);
  assert.equal(action('read_process_events',end,{session_id:proc}),false);
  assert.equal(action('git_status',{repo_root:repo,head:'a'.repeat(40),clean:true}),true);
  const pending=knowledge.pendingOutcomes(gid);
  assert.equal(pending.length,2);
  assert.equal(pending[0].receipt.status,'failed');assert.equal(pending[0].receipt.exitCode,1);
  assert.equal(pending[0].receipt.operation,'test');assert.equal(pending[1].receipt.kind,'git');
  assert.doesNotMatch(JSON.stringify(pending),/private-repo|password|secret/);
  const lesson={...proposal,role:'tool',category:'experiment',title:'Test failure',insight:'Investigate a test process that exited with code 1',quote:'"exitCode":1'};
  assert.equal(knowledge.learn(gid,[lesson],[],pending).added,1);
  assert.equal(knowledge.search(gid,'test failure')[0].sources[0].receipt.exitCode,1);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('synthesis: six methods persist proposed tests and scoped derivation without fabricated independent roots',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-synthesis-')),store=createStore(root),gid=store.createGroup('Knowledge').id,other=store.createGroup('Other').id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 try{
  const source2={...source,userId:'u2',userExcerpt:'Portable relative path should be checked after relocating the program.'};
  const second={...proposal,title:'Portable relocation check',insight:'Check relative path behavior after relocation',quote:'checked after relocating'};
  assert.equal(knowledge.learn(gid,[proposal],[source]).added,1);
  assert.equal(knowledge.learn(gid,[second],[source2]).added,1);
  const pool=knowledge.related(gid,[{userExcerpt:'portable relative path relocation'}]);
  assert.equal(pool.length,2);assert.equal(knowledge.related(other,[{userExcerpt:'portable relative path'}]).length,0);
  assert.equal(knowledge.related(gid,[{userExcerpt:'unrelated xyz'}]).length,0);
  const methods=['first_principles','analogy','abduction','combination','induction','deduction'];
  const build=(method,parents=[0,1])=>({method,parents,category:'principle',title:'Synthesis '+method,insight:'Hypothesis '+method+' for moving resources',conditions:'Only when resources are inside application root',test:'Move fixture and verify expected output'});
  for(const method of methods)assert.deepEqual(knowledge.synthesize(gid,[build(method)],pool),{added:1,rejected:0});
  assert.equal(knowledge.synthesize(gid,[build('analogy')],pool).added,0);
  assert.equal(knowledge.synthesize(gid,[build('combination',[0,0])],pool).rejected,1);
  assert.equal(knowledge.synthesize(other,[build('analogy')],pool).rejected,1);
  const bad={...build('deduction'),insight:pool[0].insight};
  assert.equal(knowledge.synthesize(gid,[bad],pool).rejected,1);
  assert.equal(knowledge.synthesize(gid,[{...build('abduction'),test:'password: secret'}],pool).rejected,1);
  knowledge.close();knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  const result=knowledge.search(gid,'synthesis');
  assert.equal(result.length,6);
  for(const row of result){assert.equal(row.status,'hypothesis');assert.equal(row.synthesis.sourceRootCount,2);assert.equal(row.synthesis.derivedFrom.length,2);assert.equal(row.synthesis.verification,'proposed_test_not_executed');assert.equal(row.sources.length,0)}
  const oneRoot={...proposal,title:'Another phrasing',insight:'Another portable relative path claim'};
  knowledge.learn(gid,[oneRoot],[source]);
  const sameRoot=[knowledge.search(gid,'another phrasing')[0],pool.find(x=>x.title===proposal.title)];
  assert.equal(knowledge.synthesize(gid,[{...build('combination'),title:'Invalid new combination'}],sameRoot).rejected,1);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('normal consolidation automatically selects relevant existing hypotheses and stores synthesis without extra call',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-synthesis-hook-')),store=createStore(root),gid=store.createGroup('Learning').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});let calls=0;
 knowledge.learn(gid,[proposal],[source]);
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls++;assert.ok(options.format.properties.synthesis);
  assert.match(options.messages[0].content,/compact reusable principle/);
  assert.match(options.messages[0].content,/new case that could disprove/);
  const input=JSON.parse(options.messages[1].content);assert.equal(input.knowledgeContext.length,1);
  return JSON.stringify({summary:'Research resource paths',nextSteps:[],userQuotes:[],knowledge:[],synthesis:[{method:'first_principles',parents:[0],category:'principle',title:'Resource invariance',insight:'Hypothesize root-relative resources survive relocation',conditions:'Contained resources only',test:'Relocate a fixture and compare checksums'}]});
 }}});
 try{
  const turn={sessionId:sid,userId:'u3',userExcerpt:'portable relative path'};
  assert.equal(await refiner.refine(gid,'mock',{turn,pending:[turn]}),true);assert.equal(calls,1);
  const record=knowledge.search(gid,'resource invariance')[0];
  assert.equal(record.synthesis.method,'first_principles');
  assert.equal(record.synthesis.sourceRootCount,1);assert.equal(record.status,'hypothesis');
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('saturated extraction retains unselected dialogue and tool sources for subsequent passes',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-saturation-')),store=createStore(root),gid=store.createGroup('Learning').id;
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 try{
  const recent=[source,{...source,userId:'u2',assistantId:'a2'}];
  knowledge.queueDialogue(gid,recent);
  knowledge.queueOutcome(gid,{turnId:'t1',sessionId:'s1',ordinal:1,trace:{pluginId:'LocalComputer',toolName:'read_text_file',status:'tool_error',readOnly:true}});
  const pending=knowledge.pendingOutcomes(gid);
  const proposals=[0,1,2].map(i=>({...proposal,title:'Different aspect '+i,insight:'Learning aspect '+i}));
  assert.equal(knowledge.learn(gid,proposals,recent,pending).added,3);
  assert.equal(knowledge.pendingDialogue(gid).length,3);
  assert.equal(knowledge.pendingOutcomes(gid).length,1);
  knowledge.learn(gid,[],[],pending,knowledge.pendingDialogue(gid));
  assert.equal(knowledge.pendingDialogue(gid).length,0);
  assert.equal(knowledge.pendingOutcomes(gid).length,0);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('historical backfill drains pending pages before expanding backlog',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-backpressure-')),store=createStore(root),gid=store.createGroup('Old').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 for(let i=0;i<50;i++)store.addMessage(gid,sid,'user','Historical source '+i);
 let calls=0;
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls++;const input=JSON.parse(options.messages[1].content);assert.equal(input.historyEvidence.length,4);
  return JSON.stringify({summary:'Review old sources',nextSteps:[],userQuotes:[],knowledge:[]});
 }}});
 try{
  const original=knowledge.backfill.bind(knowledge);let pages=0;
  knowledge.backfill=(...args)=>{pages++;return original(...args)};
  for(let i=0;i<3;i++){
   const turn={sessionId:sid,userId:'current-'+i,userExcerpt:'Review previous knowledge'};
   assert.equal(await refiner.refine(gid,'mock',{turn,pending:[turn]}),true);
  }
  assert.equal(calls,3);assert.equal(pages,1);
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});

test('repeated capture of one broker action is not independent synthesis provenance',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-learning-action-roots-')),store=createStore(root),gid=store.createGroup('Learning').id;
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 try{
  const trace={pluginId:'LocalComputer',toolName:'read_text_file',status:'success',readOnly:true,actionId:'same-action'};
  for(let i=1;i<=2;i++)assert.equal(knowledge.queueOutcome(gid,{turnId:'turn1',sessionId:'s1',ordinal:i,trace}),true);
  const pending=knowledge.pendingOutcomes(gid);
  const lesson=(i)=>({...proposal,role:'tool',source:i,title:'File read method '+i,insight:'File read outcome '+i,quote:'same-action'});
  assert.equal(knowledge.learn(gid,[lesson(0),lesson(1)],[],pending).added,2);
  const pool=knowledge.related(gid,[{userExcerpt:'file read method outcome'}]);
  assert.equal(pool.length,2);
  assert.ok(pool.every(x=>x.sourceRootCount===1));
  const combined={method:'combination',parents:[0,1],category:'principle',title:'Independent read methods',insight:'Two independent outcomes support a combined method',conditions:'Same environment',test:'Repeat independently'};
  assert.deepEqual(knowledge.synthesize(gid,[combined],pool),{added:0,rejected:1});
  const single={...combined,method:'abduction',parents:[0],title:'Read outcome hypothesis',insight:'A testable possible explanation for the read outcome'};
  assert.equal(knowledge.synthesize(gid,[single],pool).added,1);
  const next=knowledge.related(gid,[{userExcerpt:'read outcome hypothesis testable explanation'}]).find(x=>x.title===single.title);
  assert.equal(next.proposedTest,single.test);
  assert.equal(next.sourceRootCount,1);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('greeting keeps Understanding consolidation lightweight while substantive work drains durable learning sources',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-lightweight-learning-')),store=createStore(root),gid=store.createGroup('Learning').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 knowledge.queueDialogue(gid,[{...source,sessionId:sid}]);
 const calls=[];
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls.push(options);
  return JSON.stringify({summary:'Updated understanding',nextSteps:[],userQuotes:[],...(options.format.properties.knowledge?{knowledge:[]}:{})});
 }}});
 try{
  const greeting={sessionId:sid,userId:'greeting',userExcerpt:'สวัสดีครับ',outcome:'success',toolActivity:false};
  assert.equal(await refiner.refine(gid,'mock',{turn:greeting,pending:[greeting]}),true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].format.properties.knowledge,undefined);
  assert.equal(JSON.parse(calls[0].messages[1].content).historyEvidence,undefined);
  assert.equal((await memory.read(gid)).revision,1);
  assert.equal(knowledge.pendingDialogue(gid).length,2);
  const substantive={sessionId:sid,userId:'work',userExcerpt:'Design portable resource loading',outcome:'success',toolActivity:false};
  assert.equal(await refiner.refine(gid,'mock',{turn:substantive,pending:[substantive]}),true);
  assert.equal(calls.length,2);
  assert.ok(calls[1].format.properties.knowledge);
  assert.equal(JSON.parse(calls[1].messages[1].content).historyEvidence.length,2);
  assert.equal(knowledge.pendingDialogue(gid).length,0);
  assert.equal((await memory.read(gid)).revision,2);
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
