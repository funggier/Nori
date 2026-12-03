// Isolated Windows Ollama acceptance: REAL LLM summarizes; simulated native
// threshold crossing only to exercise the automatic controller deterministically.
// The live user's Data, Sessions, and Global Knowledge are never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createOllama} from '../src/core/ollama.js';
import {createApp} from '../src/server.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-ollama-autohandoff-'));
const targetModel=process.argv[2]||'qwen3.5:4b';
const native=createOllama();
let realSummaries=0, simulatedNativePromptTokens=0;
const model={base:native.base,models:()=>native.models(),activeContextWindow:m=>native.activeContextWindow(m),async chat(arg){
 if(arg.format==='json'){realSummaries++;return native.chat(arg)}
 arg.onToken?.('Chat response completed.');
 arg.onUsage?.({promptTokens:simulatedNativePromptTokens,completionTokens:21});
 return 'Chat response completed.';
}};
const app=createApp({dataDir:path.join(dir,'Data'),
 modelBackend:model,enableAutomaticMemory:false});
try{
 const g=app.store.createGroup('Synthetic Thai Auto Rollover','พัฒนา Nori ให้ต่อเนื่องและตรวจสอบความปลอดภัย');
 const source=app.store.createSession(g.id,'Thai continuation',targetModel);
 app.store.updateSession(g.id,source.id,{useTools:false});
 const original=app.store.addMessage(g.id,source.id,'user',
 'ผมอยากให้ Nori จดจำสิ่งสำคัญของโปรเจกต์ แล้วสร้าง Session ใหม่เมื่อบริบทใกล้เต็ม โดยไม่ใช้ Tool ซ้ำ');
 app.store.addMessage(g.id,source.id,'assistant',
 'AI แนะนำให้แยก Session ใหม่โดยอ้างอิงข้อความต้นทาง ไม่ถือว่าทดสอบภาคสนามเสร็จแล้ว',
 {status:'complete',model:targetModel});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/'+source.id;
 assert.equal((await fetch(url+'/auto-rollover').then(r=>r.json())).settings.enabled,true);
 const actualWindow=await native.activeContextWindow(targetModel);
 assert.ok(Number.isInteger(actualWindow)&&actualWindow>=1024,'Real Ollama /api/ps must report active model context');
 simulatedNativePromptTokens=Math.ceil(actualWindow*0.9);
 const chat=await fetch(url+'/chat',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({model:targetModel,content:'โปรดเตรียมความต่อเนื่องของ Nori อย่างปลอดภัย',useTools:false})});
 assert.equal(chat.status,200);assert.match(await chat.text(),/event: done/);
 let state;
 for(let i=0;i<150;i++){
  const p=await fetch(url+'/auto-rollover');state=await p.json();
  if(['completed','failed','skipped'].includes(state.status.state))break;
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 assert.equal(state.status.state,'completed',JSON.stringify(state).slice(0,2000));
 const next=app.store.getSession(g.id,state.status.successorSessionId);
 assert.equal(next.handoff.provenance.kind,'model_generated_guarded_auto');
 assert.ok(next.handoff.provenance.sourceMessageIds.includes(original.id));
 const checkpoint=next.handoff.provenance.understandingCheckpoint;
 const stored=await app.memory.readWork(g.id,checkpoint.revision);
 assert.equal(stored.hash,checkpoint.hash);
 assert.equal(stored.understanding.current_state,next.handoff.summary);
 assert.equal(app.store.messages(g.id,next.id).length,0);
 assert.equal(app.durable.list(g.id).length,0);
 assert.equal(realSummaries,1);
 console.log('LIVE_OLLAMA_AUTO_ROLLOVER_PASS '+JSON.stringify({model:targetModel,
   nativePromptTokensSimulatedForTrigger:simulatedNativePromptTokens,activeOllamaWindow:actualWindow,realModelSummaries:realSummaries,
   checkpointRevision:checkpoint.revision,sourceIds:next.handoff.provenance.sourceMessageIds,
   summary:next.handoff.summary.slice(0,500),toolsReplayed:0,successorEmpty:true}));
}finally{
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();
 for(const b of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[b]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}