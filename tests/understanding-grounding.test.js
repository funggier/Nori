import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {parseConsolidation,reconcileGrounded,analysisSchema,consolidationSchema} from '../src/core/understanding/structured.js';
import {createGroupContinuityRefiner} from '../src/core/group-continuity.js';
const initial={goal:'User-defined goal',current_state:'Earlier understanding',requirements:['Keep portable'],decisions:['Windows only'],open_questions:['Target feature unspecified'],next_steps:['Inspect'],evidence:[]};
test('Grounded consolidation cannot promote invented assistant platform claims or erase previous decisions',()=>{
 const recent=[{userId:'one',userExcerpt:'The project is Blue Orchid and should be portable.',assistantExcerpt:'Supports macOS and Linux'}];
 const parsed=parseConsolidation(JSON.stringify({summary:'The AI proposed multiple platforms, not confirmed.',nextSteps:[],goal:'Fake goal',requirements:['macOS'],decisions:['Linux'],userQuotes:[
  {source:0,quote:'The project is Blue Orchid',kind:'goal'},
  {source:0,quote:'Supports macOS and Linux',kind:'requirement'},
  {source:99,quote:'The project is Blue Orchid',kind:'fact'},
  {source:0,quote:'The project is blue orchid',kind:'fact'}
 ]}));
 const result=reconcileGrounded(initial,parsed,recent);
 assert.deepEqual(result.snapshot.requirements,initial.requirements);
 assert.deepEqual(result.snapshot.decisions,initial.decisions);
 assert.equal(result.snapshot.goal,initial.goal);
 assert.deepEqual(result.snapshot.open_questions,initial.open_questions);
 assert.deepEqual(result.snapshot.evidence,[{claim:'The project is Blue Orchid and should be portable.',source:'user-message:one',status:'reported'}]);
 assert.equal(result.rejected.length,3);assert.equal(result.accepted.length,1);
 assert.equal(initial.evidence.length,0);
 assert.equal(analysisSchema.additionalProperties,false);
 assert.equal(consolidationSchema.required.includes('userQuotes'),true);
});
test('Pending sources survive restart and group switching; process only after successful durable synthesis',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-pending-')),store=createStore(root),g=store.createGroup('A'),other=store.createGroup('B'),sid=store.createSession(g.id).id;
 let memory=createUnderstandingManager({store}),refiner;
 try{
  let life=await memory.lifecycle(g.id);
  life.begin({turnId:'old',sessionId:sid,baseRevision:0,userMessage:{id:'message-old',content:'Use Blue Orchid'}});
  assert.equal(life.pendingCount(),1);
  await memory.close();memory=createUnderstandingManager({store});
  life=await memory.lifecycle(g.id);
  assert.equal(life.view().current.phase,'interrupted');
  assert.equal(life.pending()[0].outcome,'not_completed');
  assert.equal((await memory.lifecycle(other.id)).pendingCount(),0);
  life.begin({turnId:'new',sessionId:sid,baseRevision:0,userMessage:{id:'message-new',content:'Make it portable'}});
  life.finishPending('new',{assistantId:'answer-new',assistantExcerpt:'Proposed Linux support',outcome:'success'});
  const sources=life.pending();
  let valid=false;
  refiner=createGroupContinuityRefiner({store,memory,modelBackend:{chat:async options=>{
   assert.match(options.messages[0].content,/proposals awaiting agreement, user-agreed work and observed outcomes/); assert.match(options.messages[0].content,/without manufacturing a task/); const input=JSON.parse(options.messages[1].content);
   assert.equal(input.recent.length,2);assert.equal(input.recent[0].userReported,'Use Blue Orchid');assert.equal(input.recent[0].outcome,'not_completed');
   return valid?JSON.stringify({summary:'Blue Orchid, portable; Linux is only a proposal',nextSteps:[],userQuotes:[{source:0,quote:'Use Blue Orchid',kind:'goal'},{source:1,quote:'Make it portable',kind:'requirement'}]}):'invalid JSON';
  }}});
  assert.equal(await refiner.refine(g.id,'mock',{turn:sources.at(-1),pending:sources}),false);
  assert.equal(life.pendingCount(),2);assert.equal((await memory.read(g.id)).revision,0);
  valid=true;
  assert.equal(await refiner.refine(g.id,'mock',{turn:sources.at(-1),pending:sources}),true);
  assert.equal(life.pendingCount(),2,'Pending is retained until caller acknowledges successful save');
  const record=await memory.read(g.id);
  assert.equal(record.revision,1);
  assert.deepEqual(record.understanding.evidence.map(x=>x.claim),['Use Blue Orchid','Make it portable']);
  assert.ok(!record.source_refs.includes('assistant-message:null'));
  life.markConsolidated(sources.map(x=>x.turnId));assert.equal(life.pendingCount(),0);
  life.update('new',{phase:'completed',finalRevision:1});
  life.begin({turnId:'secret',sessionId:sid,baseRevision:1,userMessage:{id:'message-secret',content:'token: secret123456789'}});
  assert.equal(life.pending()[0].userExcerpt,'');
  assert.equal(life.pending()[0].userComplete,false);
 }finally{await refiner?.close();await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('Scoped semantic consolidation can overlap separate Sessions without mixing sources or root state',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-scoped-consolidation-')),store=createStore(dir),g=store.createGroup('Main');
 const a=store.createSession(g.id,'A'),b=store.createSession(g.id,'B'),main=store.ensureRootSession(g.id);
 const memory=createUnderstandingManager({store});let refiner;
 try{
  const rootBase=await memory.read(g.id);
  const rootSaved=await memory.save(g.id,{expectedRevision:0,understanding:{...rootBase.understanding,current_state:'Root state kept'}});
  const lifeA=await memory.scopedLifecycle(g.id,a.id),lifeB=await memory.scopedLifecycle(g.id,b.id);
  lifeA.begin({turnId:'scope-a',sessionId:a.id,baseRevision:0,userMessage:{id:'a-user',content:'A unique idea'}});
  lifeB.begin({turnId:'scope-b',sessionId:b.id,baseRevision:0,userMessage:{id:'b-user',content:'B unique idea'}});
  const pa=lifeA.pending(),pb=lifeB.pending();
  let concurrent=0,maxConcurrent=0;const seen=[];
  refiner=createGroupContinuityRefiner({store,memory,modelBackend:{chat:async options=>{
   const input=JSON.parse(options.messages[1].content);
   seen.push(input);
   concurrent++;maxConcurrent=Math.max(maxConcurrent,concurrent);
   await new Promise(resolve=>setImmediate(resolve));concurrent--;
   return JSON.stringify({summary:input.recent[0].userReported,nextSteps:[],userQuotes:[]});
  }}});
  assert.deepEqual(await Promise.all([
   refiner.refine(g.id,'mock',{sessionId:a.id,turn:pa[0],pending:pa}),
   refiner.refine(g.id,'mock',{sessionId:b.id,turn:pb[0],pending:pb})
  ]),[true,true]);
  assert.equal(maxConcurrent,2);
  assert.equal(seen.length,2);
  for(const input of seen){
   assert.equal(input.recent.length,1);
   assert.equal(input.recent[0].sourceSessionId,input.sessionId);
   assert.equal(input.previousUnderstanding,undefined,'Do not inject root or sibling memory');
  }
  assert.equal((await memory.readSession(g.id,a.id)).understanding.current_state,'A unique idea');
  assert.equal((await memory.readSession(g.id,b.id)).understanding.current_state,'B unique idea');
  assert.equal((await memory.readSession(g.id,main.id)).hash,rootSaved.hash);
  assert.equal(await refiner.refine(g.id,'mock',{sessionId:a.id,turn:pa[0],pending:[pa[0],pb[0]]}),false);
  assert.equal(seen.length,2,'Wrong-scope sources must not reach provider');
 }finally{await refiner?.close();await memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});
test('Exploratory user statements and assistant proposals remain reported context, not authorization',()=>{
 const recent=[{userId:'u1',userExcerpt:'What if we built a research agent?',assistantExcerpt:'Proposal: create a prototype.'}];
 const proposal=reconcileGrounded(initial,{summary:'Exploration; prototype is only a proposal.',nextSteps:['Proposal: create a prototype'],userQuotes:[{source:0,quote:'built a research agent',kind:'goal'}]},recent).snapshot;
 assert.equal(proposal.goal,initial.goal);
 assert.deepEqual(proposal.decisions,initial.decisions);
 assert.deepEqual(proposal.evidence,[{claim:recent[0].userExcerpt,source:'user-message:u1',status:'reported'}]);
 const agreed=reconcileGrounded(proposal,{summary:'User agreed to prototype only; no execution evidence.',nextSteps:['Verify prototype'],userQuotes:[{source:0,quote:'prototype only',kind:'decision'}]},[{userId:'u2',userExcerpt:'Yes, make the prototype only.',assistantExcerpt:'I will make it.'}]).snapshot;
 assert.equal(agreed.goal,initial.goal);
 assert.equal(agreed.evidence.length,2);
 assert.equal(agreed.evidence[1].status,'reported');
 assert.deepEqual(agreed.decisions,initial.decisions);
});

test('material user source is paired with AI interpretation and scope in durable Understanding and model preview',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-source-pair-')),store=createStore(root),g=store.createGroup('Source pair'),sid=store.createSession(g.id).id;
 let memory=createUnderstandingManager({store});
 try{
  const {understandingPreview}=await import('../src/core/understanding/projection.js');
  const source={userId:'source-one',sessionId:sid,userExcerpt:'For this project, do not use C: for cache. Use T: instead.'};
  const parsed={summary:'Use T: cache for this project rather than C:.',nextSteps:[],userQuotes:[{source:0,quote:'Use T: instead.',kind:'requirement',interpretation:'Store this project cache on T:, not C:.',scope:'This project cache only'}]};
  const result=reconcileGrounded(initial,parsed,[source]).snapshot;
  const evidence=result.evidence[0];
  assert.equal(evidence.claim,source.userExcerpt);
  assert.equal(evidence.source,'user-message:source-one');
  assert.equal(evidence.status,'reported');
  assert.deepEqual(evidence.interpretation,{meaning:parsed.userQuotes[0].interpretation,scope:parsed.userQuotes[0].scope,kind:'requirement',sourceSessionId:sid});
  assert.deepEqual(result.requirements,initial.requirements,'AI meaning is not a new authorization');
  const saved=await memory.save(g.id,{expectedRevision:0,understanding:result,changeReason:'Source pairing fixture'});
  await memory.close();memory=createUnderstandingManager({store});
  const reopened=await memory.read(g.id);
  assert.equal(reopened.hash,saved.hash);
  assert.deepEqual(reopened.understanding.evidence[0],evidence);
  const preview=understandingPreview(reopened);
  assert.match(preview,/For this project, do not use C: for cache/);
  assert.match(preview,/AI interpretation/);
  assert.match(preview,/Store this project cache on T:/);
  assert.match(preview,/This project cache only/);
  const rejected=reconcileGrounded(result,{summary:'Only greeted',nextSteps:[],userQuotes:[]},[{userId:'greeting',userExcerpt:'สวัสดีครับ'}]).snapshot;
  assert.equal(rejected.evidence.length,1);
  const unsupported=reconcileGrounded(result,{summary:'No new supported evidence',nextSteps:[],userQuotes:[{source:0,quote:'invented words',kind:'fact',interpretation:'invented',scope:'global'}]},[source]).snapshot;
  assert.equal(unsupported.evidence.length,1);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
});