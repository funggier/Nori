import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createGroupContinuityRefiner} from '../src/core/group-continuity.js';
test('Core understanding needs no Plugin files and synthesizes one revision from a completed turn',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-core-understanding-'));
 const store=createStore(dir),memory=createUnderstandingManager({store,pluginDir:path.join(dir,'absent')});
 try{
  const gid=store.createGroup('Understanding core','Build a portable agent').id;
  const sid=store.createSession(gid,'Conversation').id;
  assert.equal(memory.available(),true);
  await memory.note(gid,{kind:'decision',text:'Keep the portable design',expectedRevision:0});
  const user=store.addMessage(gid,sid,'user','Use the core module for continuity.');
  const assistant=store.addMessage(gid,sid,'assistant','The design is proposed, not implemented.',{status:'complete'});
  store.recordGroupTurn(gid,{sessionId:sid,userMessage:user,assistantMessage:assistant});
  let calls=0;
  const refiner=createGroupContinuityRefiner({store,memory,modelBackend:{async chat(input){
   calls++;
   assert.match(input.messages[1].content,/Keep the portable design/);
   assert.match(input.messages[1].content,/Use the core module/);
   return JSON.stringify({summary:'The user chose the core module; implementation remains pending.',nextSteps:['Implement and test'],openQuestions:['Measure latency']});
  }}});
  assert.equal(await refiner.refine(gid,'mock'),true);
  assert.equal(calls,1);
  const saved=await memory.read(gid);
  assert.equal(saved.revision,2);
  assert.deepEqual(saved.understanding.decisions,['Keep the portable design']);
  assert.deepEqual(saved.understanding.next_steps,['Implement and test']);
  assert.match(await memory.bootstrap(gid),/Measure latency/);
  assert.ok(saved.source_refs.includes('user-message:'+user.id));
  const fresh=store.createSession(gid,'Another conversation');
  assert.equal(store.messages(gid,fresh.id).length,0);
  assert.match(await memory.bootstrap(gid),/implementation remains pending/);
  const invalid=createGroupContinuityRefiner({store,memory,modelBackend:{async chat(){return 'not JSON'}}});
  assert.equal(await invalid.refine(gid,'mock'),false);
  assert.equal((await memory.read(gid)).revision,2);
  assert.equal((await memory.verify(gid)).valid,true);
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});
