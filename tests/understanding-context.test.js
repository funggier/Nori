import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {coreChatContext} from '../src/core/understanding/context.js';
test('Context omits only synthesized source-linked older messages, keeps recent, attachments and unresolved history',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-core-context-'));
 const store=createStore(dir),memory=createUnderstandingManager({store});
 try{
  const gid=store.createGroup('A').id,sid=store.createSession(gid).id;
  const messages=[];
  for(let i=0;i<9;i++){
   messages.push(store.addMessage(gid,sid,'user','User request '+i,i===1?{attachments:[{id:'fixture'}]}:{}));
   messages.push(store.addMessage(gid,sid,'assistant','Assistant reply '+i,{status:i===2?'paused':'complete'}));
  }
  const current=store.addMessage(gid,sid,'user','Current request');
  messages.push(current);
  const first=await memory.read(gid);
  const refs=entries=>entries.map(m=>m.role+'-message:'+m.id);
  const reason='Core semantic consolidation after Chat';
  await memory.save(gid,{expectedRevision:0,understanding:{...first.understanding,current_state:'Earlier design decisions have been discussed.'},changeReason:reason,sourceRefs:refs(messages.slice(0,8).filter((_,i)=>i!==6))});
  const before=await memory.read(gid);
  await memory.save(gid,{expectedRevision:before.revision,understanding:{...before.understanding,current_state:'The latest decisions are synthesized without treating claims as proof.'},changeReason:reason,sourceRefs:refs(messages.slice(8,18))});
  const result=await coreChatContext({memory,groupId:gid,history:messages,allowRetrieval:true});
  assert.equal(result.omitted,10);
  assert.ok(result.messages.some(m=>m.id===messages[2].id),'attachment retained');
  assert.ok(result.messages.some(m=>m.id===messages[5].id),'paused answer retained');
  assert.ok(result.messages.some(m=>m.id===messages[6].id),'uncovered message retained');
  assert.deepEqual(result.messages.slice(-6),messages.slice(-6));
  assert.equal(result.messages.at(-1).id,current.id);
  assert.equal((await coreChatContext({memory,groupId:gid,history:messages,allowRetrieval:false})).omitted,0);
  const now=await memory.read(gid);
  await memory.note(gid,{kind:'state',text:'Manual change to the context',expectedRevision:now.revision});
  assert.equal((await coreChatContext({memory,groupId:gid,history:messages,allowRetrieval:true})).omitted,0);
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});
