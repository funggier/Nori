import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('Safe Suspension interrupts generation at a safe point, persists the work checkpoint and skips consolidation', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-http-'));
 const entered=Promise.withResolvers();
 const phases=[];
 const analysis={interpretation:'Understand the request',goal:'Inspect safely',context:'Use current state',uncertainty:'None',approach:'Inspect and report',continuation:false};
 const backend={
  base:'mock://safe-suspension',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'Suspended before work completed',nextSteps:['Resume inspection'],userQuotes:[]});
   }
   phases.push('action');
   entered.resolve();
   if(options.signal?.aborted)options.signal.throwIfAborted();
   await new Promise((resolve,reject)=>{
    const aborted=()=>reject(options.signal.reason);
    options.signal?.addEventListener('abort',aborted,{once:true});
   });
   options.signal.throwIfAborted();
   return {content:'Unexpected model completion',tool_calls:[]};
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension fixture');
 const session=app.store.createSession(group.id,'First','mock');
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Inspect the fixture and continue',model:'mock',useTools:true});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'พักไว้ก่อนครับ',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  const output=await response.text();
  assert.match(output,/event: suspension_state/);
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output, /\"persisted\":true/, 'A checkpoint notice must identify a persisted execution checkpoint');
  assert.match(output,/event: paused/);
  const after=await (await fetch(ticketRoute)).json();
  assert.equal(after.ticket.status,'paused');
  assert.equal(after.ticket.reason,'user_pause');
  assert.deepEqual(phases,['analysis','action'],'Semantic consolidation must be skipped');
  const lifecycle=(await app.memory.lifecycleView(group.id)).current;
  assert.equal(lifecycle.phase,'paused');
  assert.ok(lifecycle.workCheckpoint);
  assert.ok(lifecycle.workCheckpoint.roundsCompleted>=1);
  assert.equal((await app.memory.read(group.id)).revision,0);
  const assistant=app.store.messages(group.id,session.id).at(-1);
  assert.equal(assistant.status,'paused');
  assert.equal(assistant.pauseReason,'user_pause');
 }finally{
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});

test('Safe Suspension remains a safe pause when Understanding Lifecycle is disabled', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-legacy-http-'));
 const entered=Promise.withResolvers();
 const signalRef={value:null};
 const backend={
  base:'mock://safe-suspension-without-lifecycle',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   signalRef.value=options.signal;
   entered.resolve();
   if(options.signal?.aborted)throw options.signal.reason;
   await new Promise((resolve,reject)=>{
    const aborted=()=>reject(options.signal.reason);
    options.signal?.addEventListener('abort',aborted,{once:true});
   });
   throw options.signal.reason;
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,
  enableUnderstandingLifecycle:false,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension without Lifecycle fixture');
 const session=app.store.createSession(group.id,'First','mock');
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Analyze this fixture and report what you can establish',model:'mock',useTools:true});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'pause',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok);
  const pauseResult=await pause.json();
  assert.equal(pauseResult.pauseAccepted,true);
  const output=await response.text();
  assert.equal(signalRef.value?.aborted,true,'The active generation should be interrupted through the generation signal');
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output,/"persisted":false/,'No Understanding checkpoint is expected when Lifecycle is disabled');
  assert.match(output,/event: paused/);
  assert.doesNotMatch(output,/event: error/);
  const after=await (await fetch(ticketRoute)).json();
  assert.equal(after.ticket.status,'paused');
  assert.equal(after.ticket.reason,'user_pause');
  const assistant=app.store.messages(group.id,session.id).at(-1);
  assert.equal(assistant.status,'paused');
  assert.equal(assistant.pauseReason,'user_pause');
 }finally{
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});


test('Safe Suspension during Understanding Analysis reports no execution checkpoint', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-analysis-'));
 const entered=Promise.withResolvers();
 const phases=[];
 const backend={
  base:'mock://safe-suspension-analysis',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    entered.resolve();
    if(options.signal?.aborted)throw options.signal.reason;
    await new Promise((resolve,reject)=>{
     const aborted=()=>reject(options.signal.reason);
     options.signal?.addEventListener('abort',aborted,{once:true});
    });
    throw options.signal.reason;
   }
   if(system.includes('Maintain the CURRENT understanding'))phases.push('consolidation');
   else phases.push('action');
   return {content:'Unexpected model completion',tool_calls:[]};
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension analysis fixture');
 const session=app.store.createSession(group.id,'First','mock');
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Inspect this fixture',model:'mock',useTools:true});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'พักไว้ก่อนครับ',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  const output=await response.text();
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output,/"persisted":false/);
  assert.match(output,/event: paused/);
  assert.deepEqual(phases,['analysis'],'Execution must not begin when analysis is suspended');
  const lifecycle=(await app.memory.lifecycleView(group.id)).current;
  assert.equal(lifecycle.phase,'paused');
  assert.equal(lifecycle.analysis,null);
  assert.equal(lifecycle.workCheckpoint,undefined);
  const assistant=app.store.messages(group.id,session.id).at(-1);
  assert.equal(assistant.status,'paused');
  assert.equal(assistant.pauseReason,'user_pause');
 }finally{
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});


test('Safe Suspension interrupts Understanding consolidation instead of accepting a no-op pause', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-consolidation-'));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const phases=[],signalRef={value:null};
 const analysis={interpretation:'Understand the request',goal:'Inspect safely',context:'Use current state',uncertainty:'None',approach:'Inspect and report',continuation:false};
 const backend={
  base:'mock://safe-suspension-consolidation',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){phases.push('analysis');return JSON.stringify(analysis);}
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    signalRef.value=options.signal;
    entered.resolve();
    if(options.signal?.aborted)throw options.signal.reason;
    await new Promise((resolve,reject)=>{
     const aborted=()=>reject(options.signal.reason);
     options.signal?.addEventListener('abort',aborted,{once:true});
     release.promise.then(resolve);
    });
    return JSON.stringify({summary:'Should be interrupted',nextSteps:[],userQuotes:[]});
   }
   phases.push('action');
   return {content:'Inspection completed',tool_calls:[]};
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension consolidation fixture');
 const session=app.store.createSession(group.id,'First','mock');
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Inspect this fixture and summarize it',model:'mock',useTools:false});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'pause',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  await new Promise(resolve=>setTimeout(resolve,100));
  const aborted=signalRef.value?.aborted===true;
  if(!aborted)release.resolve();
  const output=await response.text();
  assert.equal(aborted,true,'The active consolidation model signal must be aborted by Safe Suspension');
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output, /"persisted":false/);
  assert.match(output,/event: paused/);
  const after=await (await fetch(ticketRoute)).json();
  assert.equal(after.ticket.status,'paused');
  assert.equal(after.ticket.reason,'user_pause');
  assert.deepEqual(phases,['analysis','action','consolidation']);
  const lifecycle=(await app.memory.lifecycleView(group.id)).current;
  assert.equal(lifecycle.phase,'paused');
  assert.equal((await app.memory.read(group.id)).revision,0,'Interrupted consolidation must not commit a new Understanding revision');
  const assistant=app.store.messages(group.id,session.id).at(-1);
  assert.equal(assistant.status,'paused');
  assert.equal(assistant.pauseReason,'user_pause');
 }finally{
  release.resolve();
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});

test('Safe Suspension aborts an active Agent generation even when Tools are disabled', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-agent-generation-'));
 const entered=Promise.withResolvers();
 const phases=[];
 const analysis={interpretation:'Understand the request',goal:'Prepare a concise design',context:'A small local-first project',uncertainty:'Some user details remain unknown',approach:'Analyze then answer',continuation:false};
 const backend={
  base:'mock://safe-suspension-agent-generation',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){phases.push('analysis');return JSON.stringify(analysis);}
   if(system.includes('Maintain the CURRENT understanding')){phases.push('consolidation');return JSON.stringify({summary:'Should not run',nextSteps:[],userQuotes:[]});}
   phases.push('acting');
   entered.resolve();
   if(options.signal?.aborted)throw options.signal.reason;
   await new Promise((resolve,reject)=>{
    const aborted=()=>reject(options.signal.reason);
    options.signal?.addEventListener('abort',aborted,{once:true});
   });
   throw options.signal.reason;
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension Agent generation fixture');
 const session=app.store.createSession(group.id,'First','mock');
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID(),sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id,ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Analyze this project and give a concise design',model:'mock',useTools:false});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'pause',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  const output=await response.text();
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output,/"persisted":true/);
  assert.match(output,/event: paused/);
  assert.deepEqual(phases,['analysis','acting'],'The active model generation must be interrupted before consolidation');
  const lifecycle=(await app.memory.lifecycleView(group.id)).current;
  assert.equal(lifecycle.phase,'paused');
  assert.ok(lifecycle.analysis);
  assert.ok(lifecycle.workCheckpoint);
  const ticket=(await (await fetch(ticketRoute)).json()).ticket;
  assert.equal(ticket.status,'paused');
  assert.equal(ticket.reason,'user_pause');
 }finally{
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});
