import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const model=process.argv[2]||'qwen3.5:4b';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-execution-round-'));
const app=createApp({dataDir:path.join(dir,'Data'),enableAutomaticMemory:false});
try{
 const group=app.store.createGroup('Synthetic real model execution round test');
 // No external broker may perform an effect in this fixture.
 for(const plugin of ['LocalComputer','CreativeApps','WebAccess','EpiWeave','SearXNG']){
  const access=app.store.getPluginAccess(group.id);
  app.store.setPluginAccess(group.id,plugin,false,access.revision);
 }
 const session=app.store.createSession(group.id,'Original',model);
 await listenFetchSafe(app.server);
 const started=performance.now();
 const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'This is an isolated execution-round test. No external tools or file writes. First call nori_continue_execution exactly once with progress "Fixture Alpha reviewed" and nextStep "Return the final marker ORCHID-ROUND-PASS". When the new execution context includes that checkpoint, do not call any tool again; return ORCHID-ROUND-PASS as your final answer.',model,useTools:true,thinkMode:'off'})});
 assert.equal(response.status,200);
 const events=[],decoder=new TextDecoder();let buffer='';
 for await(const chunk of response.body){
  buffer+=decoder.decode(chunk,{stream:true});let end;
  while((end=buffer.indexOf('\n\n'))>=0){
   const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
   const kind=/^event: (.+)$/m.exec(block)?.[1],raw=/^data: (.+)$/m.exec(block)?.[1];
   if(kind&&raw){const data=JSON.parse(raw);events.push({kind,data});if(['round_continued','context_pressure','error','paused','failed','done'].includes(kind))console.log('REAL_ROUND_EVENT',kind,JSON.stringify(data).slice(0,1000));}
  }
 }
 const renewals=events.filter(e=>e.kind==='round_continued'),done=events.findLast(e=>e.kind==='done');
 const life=await app.memory.lifecycleView(group.id),checkpoint=await app.memory.readWork(group.id);
 console.log('REAL_ROUND_OBSERVED',JSON.stringify({model,renewals:renewals.length,sessions:app.store.listSessions(group.id).length,phase:life.current.phase,checkpoint:checkpoint.revision,usage:app.store.getSession(group.id,session.id).lastContext,elapsedMs:Math.round(performance.now()-started)}));
 assert.equal(renewals.length,1,'The actual model must choose the explicit continuation tool exactly once');
 assert.equal(renewals[0].data.sessionId,session.id);
 assert.equal(app.store.listSessions(group.id).length,1);
 assert.match(done?.data.assistant?.content||'',/ORCHID-ROUND-PASS/);
 assert.equal(life.current.phase,'completed');
 assert.equal(life.current.sessionId,session.id);
 assert.equal(checkpoint.exists,true);
 assert.equal(life.recent.length,0,'No external effects in this fixture');
 assert.equal((await app.memory.verify(group.id)).valid,true);
 console.log('REAL_EXECUTION_ROUND_PASS');
}finally{
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
 app.processObserver?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
