import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';

test('Terminal work history persists resource aggregates when no periodic checkpoint exists',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'nori-terminal-work-history-'));
 const store=createStore(path.join(directory,'Data'));
 const memory=createUnderstandingManager({store});
 try{
  const group=store.createGroup('Terminal resources');
  const life=await memory.lifecycle(group.id);
  const analysis={interpretation:'Inspect the current state',goal:'Inspect and report current state',approach:'Use available read-only evidence',continuation:false};
  const resources={calls:2,reportedCalls:1,promptTokens:1200,completionTokens:80,elapsedMs:5400};

  life.begin({turnId:'turn-terminal-complete',sessionId:'session-a',baseRevision:0});
  life.update('turn-terminal-complete',{phase:'acting',analysis});
  assert.equal(life.view().current.workCheckpoint,undefined);
  life.update('turn-terminal-complete',{phase:'completed',resources});

  const completed=life.workHistory({turnId:'turn-terminal-complete'}).events;
  assert.equal(completed.length,1);
  assert.equal(completed[0].kind,'completed');
  assert.equal(completed[0].roundsCompleted,0);
  assert.equal(completed[0].checkpointed,false);
  assert.deepEqual(completed[0].resources,resources);

  life.begin({turnId:'turn-terminal-interrupted',sessionId:'session-a',baseRevision:0});
  life.update('turn-terminal-interrupted',{phase:'acting',analysis});
  life.update('turn-terminal-interrupted',{phase:'interrupted',resources:{calls:1,reportedCalls:0,promptTokens:0,completionTokens:0,elapsedMs:3100}});
  const interrupted=life.workHistory({turnId:'turn-terminal-interrupted'}).events;
  assert.equal(interrupted.length,1);
  assert.equal(interrupted[0].kind,'interrupted');
  assert.equal(interrupted[0].checkpointed,false);
  assert.equal(interrupted[0].resources.elapsedMs,3100);
 }finally{
  await memory.close();
  fs.rmSync(directory,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 }
});
