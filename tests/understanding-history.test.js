import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {runAgentTurn} from '../src/core/agent.js';
test('Core history retrieval searches older sessions, returns provenance, is bounded and isolates groups',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-core-history-'));
 try{
  const store=createStore(dir);
  const a=store.createGroup('A'),b=store.createGroup('B');
  const old=store.createSession(a.id,'Old Session'),fresh=store.createSession(a.id,'Current Session');
  const hidden=store.createSession(b.id,'Other Group');
  const older=store.addMessage(a.id,old.id,'user','The decision was to use a PORTABLE architecture.');
  const newer=store.addMessage(a.id,old.id,'assistant','Portable build not yet verified.',{status:'complete'});
  store.addMessage(b.id,hidden.id,'user','portable private information from other group');
  for(let i=0;i<55;i++)store.addMessage(a.id,fresh.id,'user','Unrelated message '+i);
  let result=store.searchChatHistory(a.id,{query:'portable'});
  assert.equal(result.results.length,2);
  assert.equal(result.results[0].messageId,newer.id);
  assert.equal(result.results[1].messageId,older.id);
  assert.equal(result.results[1].role,'user');
  assert.doesNotMatch(JSON.stringify(result),/private information/);
  assert.equal(store.searchChatHistory(a.id,{query:'portable',limit:1}).truncated,true);
  result=store.searchChatHistory(a.id,{query:'portable',sessionId:old.id,before:newer.id});
  assert.equal(result.results[0].messageId,older.id);
  assert.throws(()=>store.searchChatHistory(a.id,{query:'portable',sessionId:hidden.id}),e=>e.status===404);
  assert.throws(()=>store.searchChatHistory(a.id,{query:''}),e=>e.status===400);
  let called=false;
  const agent=await runAgentTurn({model:'mock',groupId:a.id,sessionId:fresh.id,messages:[{role:'user',content:'Find the original portable decision'}],
   registry:{discover:()=>[]},broker:{},searchHistory:options=>store.searchChatHistory(a.id,options),
   modelBackend:{async chat({messages,tools}){
    assert.ok(tools.some(tool=>tool.function.name==='nori_search_chat_history'));
    const output=messages.findLast(m=>m.role==='tool');
    if(!output)return {content:'',tool_calls:[{function:{name:'nori_search_chat_history',arguments:{query:'portable'}}}]};
    assert.match(output.content,new RegExp(older.id));called=true;
    return {content:'Found the original decision.',tool_calls:[]};
   }}});
  assert.equal(called,true);
  assert.match(agent.content,/Found/);
  store.deleteSession(a.id,old.id);
  assert.equal(store.searchChatHistory(a.id,{query:'portable'}).results.length,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
