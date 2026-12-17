import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createWorkResources} from '../src/core/understanding/work-history.js';
const analysis={interpretation:'Research',goal:'Find a solution',context:'Experiment',uncertainty:'Unknown',approach:'Test',continuation:true};
test('Research checkpoint history is append-only, paged, scoped and recoverable after slot rotation and restart',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-research-history-')),store=createStore(root),gid=store.createGroup('Research').id,other=store.createGroup('Other').id,sid=store.createSession(gid).id;
 let memory=createUnderstandingManager({store});
 try{
  let life=await memory.lifecycle(gid);
  life.begin({turnId:'research-a',sessionId:sid,baseRevision:0});life.update('research-a',{phase:'acting',analysis});
  for(let round=1;round<=35;round++){
   await memory.checkpointActiveWork(gid,'research-a',{roundsCompleted:round,handoff:{progress:'Proposed hypothesis',nextStep:'Experiment '+round},resources:{calls:round,reportedCalls:round,promptTokens:round*10,completionTokens:round*2,elapsedMs:round*100}});
  }
  // Retry same checkpoint and reopen after interruption: no history duplication.
  await memory.checkpointActiveWork(gid,'research-a',{roundsCompleted:35});
  await memory.backup(gid,{force:true});
  await memory.close();memory=createUnderstandingManager({store});
  life=await memory.lifecycle(gid);assert.equal(life.view().current.phase,'interrupted');
  for(let i=0;i<3;i++){life.begin({turnId:'later-'+i,sessionId:sid,baseRevision:0});life.update('later-'+i,{phase:'completed'});}
  const first=await memory.workHistory(gid,{turnId:'research-a',limit:10});
  assert.equal(first.events.length,10);assert.equal(first.events[0].kind,'interrupted');
  assert.equal(first.events[1].handoff.nextStep,'Experiment 35');
  assert.equal(first.events[1].resources.promptTokens,350);
  assert.match(first.events[1].meaning,/not authorization/);
  const all=[...first.events];let cursor=first.next;
  while(cursor!==null){const page=await memory.workHistory(gid,{turnId:'research-a',before:cursor,limit:10});all.push(...page.events);cursor=page.next;}
  assert.equal(all.length,36);assert.equal(new Set(all.map(x=>x.sequence)).size,36);
  assert.equal(all.at(-1).handoff.nextStep,'Experiment 1');
  assert.deepEqual((await memory.workHistory(other)).events,[]);
  await assert.rejects(memory.workHistory(gid,{limit:100}),/Invalid work history/);
 }finally{await memory.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});
test('Resource counters are native reported usage only; missing/failed calls are counted, not estimated',async()=>{
 const tracker=createWorkResources();
 let forwarded=0;
 await tracker.chat(async options=>{options.onUsage({promptTokens:10,completionTokens:2});options.onUsage({promptTokens:12,completionTokens:3});return 'ok';},{onUsage:()=>forwarded++});
 await tracker.chat(async()=> 'no reported usage',{});
 await assert.rejects(tracker.chat(async()=>{throw Error('failure')},{}),/failure/);
 const snapshot=tracker.snapshot();assert.equal(forwarded,2);assert.equal(snapshot.calls,3);assert.equal(snapshot.reportedCalls,1);assert.equal(snapshot.promptTokens,12);assert.equal(snapshot.completionTokens,3);assert.ok(snapshot.elapsedMs>=0);
});
