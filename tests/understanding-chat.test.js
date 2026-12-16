import test from 'node:test';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
test('HTTP Chat consolidates before next turn and uses reduced context with historical retrieval',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-chat-'));
 const prompts=[],retrieved=[];
 let synthesized=0;
 const modelBackend={base:'mock://local',models:async()=>[{id:'mock',name:'Mock'}],
  async chat(input){
   const system=input.messages[0]?.content??'';
   if(system.includes('Maintain the CURRENT understanding')){
    const payload=JSON.parse(input.messages[1].content);
    synthesized++;
    const latest=payload.recent.at(-1).userReported;
    return JSON.stringify({summary:'The user and Nori are discussing the portable architecture. Most recent request: '+latest,nextSteps:['Continue with verified work'],decisions:['Keep portable']});
   }
   if(input.format)return '{}';
   if(input.returnMessage){
    const tool=input.messages.findLast(m=>m.role==='tool');
    const request=input.messages.findLast(m=>m.role==='user')?.content;
    if(tool){retrieved.push(JSON.parse(tool.content));return {content:'Found the earlier exact decision.',tool_calls:[]};}
    prompts.push(structuredClone(input.messages));
    if(request==='Retrieve the original phrase')return {content:'',tool_calls:[{function:{name:'nori_search_chat_history',arguments:{query:'Unique old design decision'}}}]};
    return {content:'Discussion acknowledged; no external work claimed.',tool_calls:[]};
   }
   return 'Discussion acknowledged.';
  }};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'Plugins'),modelBackend});
 try{
  await listenFetchSafe(app.server);
  const g=app.store.createGroup('Understanding-driven');
  const s=app.store.createSession(g.id,'Original','mock');
  const uri='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id;
  async function chat(sid,content){
   const response=await fetch(uri+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'mock',useTools:true})});
   const text=await response.text();
   assert.equal(response.status,200);assert.match(text,/event: done/);
   assert.match(text,/event: understanding_update\s+data: \{"state":"saved"\}/);
  }
  await chat(s.id,'Unique old design decision: use portable modules');
  for(let i=1;i<=8;i++)await chat(s.id,'Discussion step '+i);
  assert.equal(synthesized,9);
  const before=await app.memory.read(g.id);
  assert.equal(before.revision,9);
  assert.match(before.understanding.current_state,/Discussion step 8/);
  assert.ok(prompts.at(-1).length<=7,'system plus six raw recent messages');
  assert.doesNotMatch(JSON.stringify(prompts.at(-1).slice(1)),/Unique old design decision/);
  assert.match(prompts.at(-1)[0].content,/OngoingUnderstanding revision 8/);
  assert.match(prompts.at(-1)[0].content,/nori_search_chat_history/);
  const s2=app.store.createSession(g.id,'Fresh','mock');
  await chat(s2.id,'Retrieve the original phrase');
  assert.match(JSON.stringify(retrieved),/Unique old design decision/);
  assert.equal(retrieved[0].results[0].sessionId,s.id);
  assert.equal((await app.memory.read(g.id)).revision,10);
 }finally{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 }
});