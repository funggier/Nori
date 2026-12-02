import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-durable-real-'));
const model=process.argv[2]||'qwen3.5:4b';
const app=createApp({dataDir:path.join(dir,'Data')});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+app.server.address().port;
const group=app.store.createGroup('Real Durable Chat Fixture');
const first=app.store.createSession(group.id,'First',''+model);
const second=app.store.createSession(group.id,'Second',''+model);
const task=app.durable.create(group.id,{goal:'Verify portable task continuity with checkpoint token MAPLE-218',
 steps:['Verify initial state','Continue in new Session'],sessionId:first.id});
async function chat(sid,content){
 const url=base+'/api/groups/'+group.id+'/sessions/'+sid+'/chat';
 const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({content,model,useTools:false,thinkMode:'off',maxTokens:140,taskId:task.id})});
 const raw=await res.text();
 if(!res.ok||!raw.includes('event: done'))throw new Error('Live chat failed: '+res.status+' '+raw.slice(-800));
 return app.store.messages(group.id,sid).filter(x=>x.role==='assistant').at(-1)?.content||'';
}
try{
 const answer1=await chat(first.id,'ตอบสั้นๆ ภาษาไทยว่ารับทราบ Task แล้วและกำลังเริ่มขั้นแรก');
 const state1=app.durable.get(group.id,task.id);
 const saved=app.durable.update(group.id,task.id,{expectedRevision:state1.revision,
   summary:'Completed first checkpoint. The token from the Task goal is MAPLE-218.'});
 const answer2=await chat(second.id,'สรุปจาก Checkpoint ที่บันทึกไว้ว่า token คืออะไร ตอบให้สั้น');
 const final=app.durable.get(group.id,task.id);
 const good=final.status==='paused'&&final.lastAnswer===answer2&&final.summary.includes('MAPLE-218')&&
  app.store.messages(group.id,first.id).length===2&&app.store.messages(group.id,second.id).length===2;
 console.log('DURABLE_REAL_OLLAMA '+JSON.stringify({model,ok:good,taskId:task.id,
  phase1:answer1.slice(0,260),phase2:answer2.slice(0,260),
  status:final.status,revision:final.revision,
  messagesA:app.store.messages(group.id,first.id).length,
  messagesB:app.store.messages(group.id,second.id).length}));
 if(!good)process.exitCode=2;
}finally{
 await new Promise(r=>app.server.close(r));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
