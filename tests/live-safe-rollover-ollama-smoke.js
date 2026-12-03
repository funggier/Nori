// Synthetic local Ollama acceptance: no operator data or Tool actions are changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createSafeRollover} from '../src/core/safe-rollover.js';
import {createOllama} from '../src/core/ollama.js';
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-rollover-ollama-'));
const model=process.argv[2]||'qwen3.5:4b';
try{
 const store=createStore(path.join(folder,'Data')),durable=createDurableTasks({store});
 const group=store.createGroup('Synthetic Thai Safe Rollover','พัฒนา Nori อย่างปลอดภัยและตรวจสอบผลลัพธ์จริง');
 const session=store.createSession(group.id,'Nori session before rollover',model);
 const first=store.addMessage(group.id,session.id,'user','เรากำลังพัฒนา Nori อยากให้เตรียมสรุปสำหรับ Session ใหม่ โดยห้ามสั่ง Tool ซ้ำและต้องคงการควบคุมของผู้ใช้');
 store.addMessage(group.id,session.id,'assistant','จากข้อความผู้ใช้ เป้าหมายคือการต่อเนื่องข้าม Session และรักษาการอนุมัติการใช้ Tool ไม่พบหลักฐานว่างานสร้าง Release เสร็จแล้ว',{status:'complete',model});
 const t=durable.create(group.id,{goal:'Develop Nori safe context rollover',steps:['Design','Test','Verify with user']});
 const api=createSafeRollover({store,durable,modelBackend:createOllama()});
 const stamp=Date.now();
 const draft=await api.prepare(group.id,session.id,{model,taskId:t.id});
 assert.ok(draft.sourceMessageIds.includes(first.id));
 assert.ok(draft.summary.length>=20);
 assert.equal(store.listSessions(group.id).length,1);
 assert.equal(durable.get(group.id,t.id).status,'planned');
 const next=api.commit(group.id,session.id,{token:draft.token,confirmed:true,title:'ต่อเนื่องจาก Nori',summary:draft.summary});
 assert.equal(store.messages(group.id,next.session.id).length,0);
 assert.equal(durable.get(group.id,t.id).actions.length,0);
 assert.equal(next.session.handoff.provenance.kind,'model_generated_operator_confirmed');
 console.log('REAL_OLLAMA_SAFE_ROLLOVER_PASS '+JSON.stringify({model,elapsedMs:Date.now()-stamp,
  summary:draft.summary.slice(0,420),sourceIds:draft.sourceMessageIds,
  linkedTask:next.taskId,operatorConfirmed:true,toolReplayed:false}));
}finally{fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100})}
