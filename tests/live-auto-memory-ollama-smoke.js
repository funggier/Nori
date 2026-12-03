// Synthetic real Ollama test. Never reads or writes the user's Nori Data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createStore} from '../src/core/storage.js';
import {createOllama} from '../src/core/ollama.js';
import {createAutoMemory} from '../src/core/auto-profile-memory.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-memory-real-'));
const model=process.env.NORI_TEST_AUTO_MODEL||'qwen3.5:4b';
const store=createStore(path.join(dir,'Data'));
const group=store.createGroup('Synthetic Profile Learning');
const session=store.createSession(group.id,'Test',model);
const sample=process.env.NORI_TEST_THAI?'ผมชอบให้ตอบภาษาไทยแบบกระชับทุกโปรเจกต์ และเฉพาะกลุ่ม Nori ให้แสดงผลการทดสอบแบบละเอียดด้วย':'I prefer concise Thai-language replies in every project. In this particular project, please show detailed test logs.';
const user=store.addMessage(group.id,session.id,'user',sample);
const ollama=createOllama();
const diagnostic={chat:async args=>{const raw=await ollama.chat(args);console.log('SYNTHETIC_MODEL_RAW '+String(raw).slice(0,2000));return raw;}};
const worker=createAutoMemory({store,modelBackend:diagnostic});
try{
 const start=Date.now();
 worker.enqueue({groupId:group.id,sessionId:session.id,message:user,model});
 await worker.idle();
 const status=worker.status(group.id),global=store.getGlobal(),local=store.getGroupMemory(group.id);
 assert.equal(status.failed,0,'Actual Ollama extractor should return valid JSON');
 assert.equal(status.done,1,'The Nori Core should process the queued source');
 assert.equal(store.verifyGlobalMemory().valid,true);
 assert.equal(store.verifyGroupMemory(group.id).valid,true);
 assert.equal((global.entries||[]).every(e=>e.sourceMessageId===user.id&&e.status==='active'),true);
 assert.equal((local.entries||[]).every(e=>e.sourceMessageId===user.id&&e.status==='active'),true);
 assert.ok((global.entries||[]).length+(local.entries||[]).length>=1,
  'Extractor should derive at least one useful preference from a direct, durable user statement');
 console.log('REAL_OLLAMA_AUTOMATIC_MEMORY_PASS '+JSON.stringify({
  model,elapsedMs:Date.now()-start,global:(global.entries||[]).map(e=>({kind:e.kind,topic:e.topic,text:e.text})),
  group:(local.entries||[]).map(e=>({kind:e.kind,topic:e.topic,text:e.text})),status}));
}finally{await worker.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
