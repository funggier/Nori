import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {coreChatContext} from '../src/core/understanding/context.js';
test('Context compaction is independent of Tool permissions and retains only verified source-linked history',async()=>{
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
  const result=await coreChatContext({memory,groupId:gid,history:messages});
  assert.equal(result.omitted,10);
  assert.ok(result.messages.some(m=>m.id===messages[2].id),'attachment retained');
  assert.ok(result.messages.some(m=>m.id===messages[5].id),'paused answer retained');
  assert.ok(result.messages.some(m=>m.id===messages[6].id),'uncovered message retained');
  assert.deepEqual(result.messages.slice(-6),messages.slice(-6));
  assert.equal(result.messages.at(-1).id,current.id);
  assert.equal((await coreChatContext({memory,groupId:gid,history:messages,allowRetrieval:false})).omitted,10,
   'Tool-disabled turns still use verified synthesized context instead of replaying covered history');
  const now=await memory.read(gid);
  await memory.note(gid,{kind:'fact',text:'A non-destructive fact note',expectedRevision:now.revision});
  assert.equal((await coreChatContext({memory,groupId:gid,history:messages})).omitted,10,
   'A fact note preserves the prior synthesized summary and its source coverage');
  const afterFact=await memory.read(gid);
  await memory.note(gid,{kind:'state',text:'Manual replacement of current state',expectedRevision:afterFact.revision});
  assert.equal((await coreChatContext({memory,groupId:gid,history:messages})).omitted,0,
   'A state replacement may supersede the synthesized summary, so older history is retained');
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('Understanding history pages stay pinned while current snapshot changes and filter decoded Thai source',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ordered-history-')),store=createStore(dir),memory=createUnderstandingManager({store});
 try{
  const gid=store.createGroup('Long research').id;
  let current=await memory.read(gid);
  for(const text of ['สมมติฐานแรก','สมมติฐานที่สอง','ผลใหม่']){
   current=await memory.save(gid,{expectedRevision:current.revision,understanding:{...current.understanding,current_state:text},changeReason:'Research snapshot'});
  }
  const first=await memory.listRevisions(gid,{limit:1,order:'oldest'});
  assert.deepEqual(first.revisions.map(r=>r.revision),[1]);
  assert.equal(first.throughRevision,3);
  current=await memory.save(gid,{expectedRevision:3,understanding:{...current.understanding,current_state:'การเปลี่ยนแปลงล่าสุด'},changeReason:'New evidence'});
  const second=await memory.listRevisions(gid,{limit:2,offset:first.nextOffset,order:'oldest',throughRevision:first.throughRevision});
  assert.deepEqual(second.revisions.map(r=>r.revision),[2,3]);
  assert.equal(second.nextOffset,null);
  const found=await memory.listRevisions(gid,{query:'สมมติฐาน',order:'newest'});
  assert.deepEqual(found.revisions.map(r=>r.revision),[2,1]);
  assert.equal((await memory.read(gid)).revision,4);
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('Agent can review exact historical Understanding revisions on demand without injecting history or altering current state',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-history-')),store=createStore(dir),memory=createUnderstandingManager({store});
 try{
  const gid=store.createGroup('Research').id,other=store.createGroup('Other').id;
  const first=await memory.read(gid);
  const r1=await memory.save(gid,{expectedRevision:0,understanding:{...first.understanding,current_state:'First hypothesis: blue catalyst'},changeReason:'First hypothesis'});
  const r2=await memory.save(gid,{expectedRevision:1,understanding:{...r1.understanding,current_state:'Revised hypothesis: red catalyst'},changeReason:'Revised after observation'});
  const foreign=await memory.read(other);
  await memory.save(other,{expectedRevision:0,understanding:{...foreign.understanding,current_state:'blue catalyst unrelated group'},changeReason:'Other group'});
  const {runAgentTurn}=await import('../src/core/agent.js');
  const call=(arguments_)=>({role:'assistant',content:'',tool_calls:[{function:{name:'nori_read_understanding_history',arguments:arguments_}}]});
  let checked=false;
  const modelBackend={chat:async({messages,tools})=>{
   const replies=messages.filter(m=>m.role==='tool');
   if(!replies.length){
    assert.ok(tools.some(t=>t.function.name==='nori_read_understanding_history'));
    assert.doesNotMatch(JSON.stringify(messages),/blue catalyst/,'history must not enter context until requested');
    return call({order:'oldest',query:'blue catalyst',limit:1});
   }
   const result=JSON.parse(replies.at(-1).content);
   if(replies.length===1){
    assert.equal(result.total,1);
    assert.deepEqual(result.revisions.map(r=>r.revision),[1]);
    assert.equal(result.throughRevision,2);
    return call({revision:1});
   }
   assert.equal(result.revision,1);
   assert.equal(result.understanding.current_state,'First hypothesis: blue catalyst');
   assert.equal(result.historical,true);
   checked=true;
   return {content:'Reviewed the earlier hypothesis',tool_calls:[]};
  }};
  await runAgentTurn({modelBackend,groupId:gid,messages:[{role:'user',content:'Review the previous hypothesis.'}],registry:{discover:()=>[],readSkill:()=>null},memory});
  assert.equal(checked,true);
  const current=await memory.read(gid);
  assert.equal(current.revision,2);
  assert.equal(current.hash,r2.hash);
  assert.equal((await memory.readRevision(gid,1)).hash,r1.hash);
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});
