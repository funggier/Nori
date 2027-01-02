import test from 'node:test';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
const waitFor=async fn=>{for(let i=0;i<600;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};

test('Split-role NoteScript capability question and contextual follow-up preserve actual music metadata without executing tools',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-notescript-'));
 const first='คุณสามารถใช้ notescript ทำอะไรได้บ้างครับ', follow='เป็นสคริปต์เกี่ยวกับอะไรครับ';
 const checks=[],calls=[];let executes=0;
 const creativeAdapter={async listCreativeAppsTools(){return []},async invokeCreativeApps(){executes++;throw Error('Capability question must not execute tools')}};
 const modelBackend={base:'mock://role-notescript',models:async()=>['talk','analysis'].map(id=>({id,name:id})),async chat(o){
  if(o.model==='talk')return JSON.stringify({reply:'NoteScript เป็นแอปสำหรับเขียนสคริปต์และโค้ดค่ะ',handoff:'none'});
  const p=JSON.parse(o.messages[1].content),user=p.events.find(e=>e.kind==='user'&&[first,follow].includes(e.content));
  if(!user)return JSON.stringify({summary:'No additional work',work:[]});
  calls.push(user.content);
  const cr=p.liveCapabilityCatalog?.find(x=>x.id==='CreativeApps');
  checks.push({question:user.content,details:cr?.toolDescriptions??[],families:cr?.toolFamilies??[],enabled:cr?.enabled,tools:cr?.tools??[],schemas:cr?.toolDescriptions?.some(x=>x.inputSchema),needsReply:p.requiredUserAnswer});
  return JSON.stringify({summary:'NoteScript music notation question',work:[{sourceIds:[user.id],content:'Do not admit this proposed operation.'}],report:{text:'NoteScript แต่งเพลงจากโน้ต Markdown เลือกเครื่องดนตรี จังหวะ และ render WAV ได้',evidenceIds:[user.id]}});
 }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend,creativeAdapter,enableScopedSessions:true,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);const g=app.store.createGroup('NoteScript QA');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);const sid=app.store.getGroup(g.id).rootSessionId;
  app.store.updateSession(g.id,sid,{model:'talk'});app.store.setPluginAccess(g.id,'CreativeApps',true,0);
  app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_conversation',understanding:'analysis'}});
  const url='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/'+sid+'/chat';
  async function post(content){const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'talk',requestId:crypto.randomUUID()})});assert.match(await res.text(),/event: done/);}
  await post(first);await waitFor(()=>app.store.messages(g.id,sid,30).filter(m=>m.coreReportSource==='supervisor').length===1);
  await post(follow);await waitFor(()=>app.store.messages(g.id,sid,30).filter(m=>m.coreReportSource==='supervisor').length===2);
  assert.deepEqual(calls,[first,follow]);assert.equal(checks.length,2);
  for(const check of checks){
   assert.equal(check.enabled,true);assert.equal(check.schemas,false);
   assert.ok(check.needsReply,'capability question must require direct supervisor answer');
   assert.ok(check.tools.includes('creative_notescript_create'));
   assert.ok(check.families.includes('notescript-music'));
   const note=check.details.filter(x=>x.name.startsWith('creative_notescript_'));
   assert.equal(note.length,5,'all five focused NoteScript live descriptions must be provided');
   assert.match(note.find(x=>x.name.endsWith('_create')).description,/music|piano|notation/i);
   assert.match(note.find(x=>x.name.endsWith('_render')).description,/WAV/i);
  }
  const msgs=app.store.messages(g.id,sid,30);
  assert.equal(msgs.filter(m=>m.role==='assistant'&&!m.coreReportSource).length,2);
  assert.ok(msgs.filter(m=>m.role==='assistant'&&!m.coreReportSource).every(m=>/ตรวจสอบ|เช็ค/.test(m.content)),'wrong conversation role answer must fall back to factual acknowledgment');
  assert.equal(app.store.roleJournal(g.id).view().work.length,0);assert.equal(executes,0);
 }finally{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});
