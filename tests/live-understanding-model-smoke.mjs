import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const model=process.argv[2]||'qwen3.5:4b';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-understanding-'));
const app=createApp({dataDir:path.join(dir,'Data'),enableAutomaticMemory:false});
try{
 const group=app.store.createGroup('Real model Understanding test'),s=app.store.createSession(group.id,'First',model);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id;
 async function chat(sid,content){
  const start=performance.now(),response=await fetch(base+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,model,useTools:false,thinkMode:'off'})});
  assert.equal(response.status,200);
  const decoder=new TextDecoder(),events=[];let buffer='';
  for await(const chunk of response.body){
   buffer+=decoder.decode(chunk,{stream:true});
   let end;while((end=buffer.indexOf('\n\n'))>=0){
    const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
    const kind=/^event: (.+)$/m.exec(block)?.[1],raw=/^data: (.+)$/m.exec(block)?.[1];
    if(kind&&raw)events.push({kind,data:JSON.parse(raw),ms:Math.round(performance.now()-start)});
   }
  }
  const phases=events.filter(e=>e.kind==='understanding_analysis').map(e=>({phase:e.data.current?.phase,ms:e.ms}));
  const answer=events.findLast(e=>e.kind==='done')?.data.assistant?.content;
  console.log(JSON.stringify({model,content,phases,answer,events:events.filter(e=>['understanding_update','understanding_warning','error'].includes(e.kind)),elapsedMs:Math.round(performance.now()-start)}));
  assert.ok(answer,'No final answer');
  assert.ok(!events.some(e=>e.kind==='understanding_warning'&&e.data.message?.startsWith('Understanding backup failed')),'Backup must succeed during the real-model turn');
  assert.equal(phases[0].phase,'analyzing');assert.ok(phases.some(x=>x.phase==='acting'));
  assert.equal(phases.at(-1).phase,'completed','Semantic consolidation must succeed with real model');
  return answer;
 }
 await chat(s.id,'สวัสดีครับ โปรเจกต์ทดลองนี้ชื่อ Blue Orchid และมีเป้าหมายทำโปรแกรม portable ที่ไม่ต้องติดตั้ง');
 const fresh=app.store.createSession(group.id,'Fresh',model);
 const answer=await chat(fresh.id,'โปรเจกต์ของเราชื่ออะไรครับ และเป้าหมายคืออะไร');
 assert.match(answer,/Blue Orchid/i);
 const result=await app.memory.lifecycleView(group.id);
 assert.equal(result.previous.phase,'completed');
 assert.ok(result.backups.length>=2,'Initial and consolidated Understanding backups must both be available');
 assert.equal((await app.memory.verify(group.id)).valid,true);
 console.log('REAL_UNDERSTANDING_PASS',JSON.stringify({model,revision:(await app.memory.read(group.id)).revision,backups:result.backups.length}));
}finally{
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
