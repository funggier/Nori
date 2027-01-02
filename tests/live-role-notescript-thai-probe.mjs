import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-notescript-thai-'));
const app=createApp({dataDir:path.join(dir,'Data'),enableScopedSessions:true,enableAutomaticMemory:false,ollamaUrl:'http://127.0.0.1:11434'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await listenFetchSafe(app.server);
 const g=app.store.createGroup('NoteScript Thai QA isolated');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);const sid=app.store.getGroup(g.id).rootSessionId;
 app.store.updateSession(g.id,sid,{model:'gemma4:e2b',contextWindow:24576});
 app.store.setPluginAccess(g.id,'CreativeApps',true,0);
 app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_conversation',understanding:'qwen3.5:9b',contextWindows:{understanding:24576}}});
 const url='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/'+sid+'/chat';
 const post=async content=>{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content,model:'gemma4:e2b'})});const text=await r.text();if(r.status!==200||!text.includes('event: done'))throw Error('chat '+r.status+' '+text.slice(-500));};
 const wait=async count=>{for(let i=0;i<360;i++){const view=app.store.roleJournal(g.id).view(),msgs=app.store.messages(g.id,sid,40).filter(m=>m.coreRoleReport&&m.coreReportSource==='supervisor');if(msgs.length>=count)return {report:msgs.at(-1).content,view};await delay(1000);}throw Error('No supervisor report '+count);};
 for(const [i,q] of ['คุณสามารถใช้ notescript ทำอะไรได้บ้างครับ','เป็นสคริปต์เกี่ยวกับอะไรครับ'].entries()){
  await post(q);const result=await wait(i+1);console.log('ACTUAL_NOTESCRIPT_REPLY',JSON.stringify({question:q,report:result.report,work:result.view.work.length}));assert.match(result.report,/เพลง|ดนตรี|โน้ต|เครื่องดนตรี|音楽/i);assert.doesNotMatch(result.report,/สร้างไฟล์\s*Python|รันโค้ด\s*Python/i);assert.deepEqual(result.view.work,[]);
 }
 console.log('ACTUAL_NOTESCRIPT_ROLE_THAI_PASS');
}finally{await app.close?.();if(app.server.listening)await new Promise(done=>app.server.close(done));for(const k of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[k]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
