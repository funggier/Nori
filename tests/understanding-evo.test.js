import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
