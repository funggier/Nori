import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-thai-'));
const app=createApp({dataDir:path.join(dir,'Data'),enableScopedSessions:true,enableAutomaticMemory:false});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await listenFetchSafe(app.server);
 const g=app.store.createGroup('Thai QA isolated');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);const sid=app.store.getGroup(g.id).rootSessionId;
 app.store.updateSession(g.id,sid,{model:'gemma4:e2b',contextWindow:12288});
 app.store.setPluginAccess(g.id,'LocalComputer',true,0);app.store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_conversation',understanding:'qwen3.5:4b'}});
 const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id;
 const post=async content=>{const r=await fetch(base+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content,model:'gemma4:e2b'})});let text=await r.text();if(r.status!==200||!text.includes('event: done'))throw Error('chat '+r.status+' '+text.slice(-1000));};
 const waitReport=async()=>{for(let i=0;i<240;i++){const view=app.store.roleJournal(g.id).view(),msg=app.store.messages(g.id,sid,40).find(m=>m.coreRoleReport&&m.coreReportSource==='supervisor');if(msg){return {report:msg.content,view}};await delay(1000);}throw Error('No supervisor user-visible report');};
 await post('สวัสดีครับ คุณสามารถเข้าถึงเครื่องมืออะไรใน Nori ได้บ้างครับ โดยเฉพาะการสร้างไฟล์ในเครื่อง');
 const first=await waitReport();assert.match(first.report,/write_file|create_directory/);assert.deepEqual(first.view.work,[],'A capability inquiry must not admit an actual Worker job');console.log(JSON.stringify({first:app.store.messages(g.id,sid,40).map(m=>({role:m.role,content:m.content,model:m.model})),view:{report:first.view.lastSupervisorReport,seq:first.view.lastSequence,through:first.view.through,work:first.view.work}},null,2));
 await post('อ้อครับ ขอบคุณครับ');await delay(1000);
 console.log(JSON.stringify({messages:app.store.messages(g.id,sid,40).map(m=>({role:m.role,content:m.content,model:m.model})),generations:app.store.roleJournal(g.id).view().generations},null,2));
 console.log('ROLE_THAI_PROBE_COMPLETE');
}finally{await app.close?.();if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
