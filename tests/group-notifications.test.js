import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createChatTickets} from '../src/core/chat-tickets.js';

test('child lifecycle notices are durable, scoped, ordered and need no model',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-notices-'));
 try{
  const store=createStore(dir),group=store.createGroup('Main group'),gid=group.id;
  const root=store.ensureRootSession(gid),child=store.createSession(gid,'Astra','chatgpt://gpt-6.3-astra');
  store.activateSessionExecution(gid);
  const other=store.createGroup('Other group');
  const make=()=>createChatTickets({store,durable:{}});
  const tickets=make(),accept=sid=>tickets.accept(gid,sid,crypto.randomUUID(),{content:'work',model:'mock'},{executionModel:sid===child.id?'chatgpt://gpt-6.3-astra':'mock'}).ticket;
  const a=accept(child.id),approvalId=crypto.randomUUID();
  tickets.notifyApproval(gid,a.id,a.attemptId,{approvalId,status:'pending_approval',toolName:'write_file'});
  tickets.notifyApproval(gid,a.id,a.attemptId,{approvalId,status:'pending_approval',toolName:'write_file'});
  tickets.notifyApproval(gid,a.id,a.attemptId,{approvalId,status:'approval_resolved',toolName:'write_file'});
  tickets.finish(gid,a.id,a.attemptId,{status:'failed',reason:'turn_error',providerFailure:'provider_quota_exhausted'});
  const b=accept(child.id);tickets.finish(gid,b.id,b.attemptId,{status:'completed',reason:null});
  const c=accept(child.id);tickets.finish(gid,c.id,c.attemptId,{status:'paused',reason:'user_pause'});
  const d=accept(root.id);tickets.finish(gid,d.id,d.attemptId,{status:'completed',reason:null});
  const page=tickets.notifications(gid,{after:0,limit:2});
  assert.equal(page.items.length,2);assert.equal(page.hasMore,true);
  assert.deepEqual(page.items.map(x=>x.kind),['pending_approval','approval_resolved']);
  const rest=tickets.notifications(gid,{after:page.nextCursor,limit:50});
  assert.deepEqual(rest.items.map(x=>x.kind),['provider_quota_exhausted','completed','paused']);
  assert.ok(rest.items.every(x=>x.childSessionId===child.id&&x.rootSessionId===root.id));
  assert.equal(rest.items[0].requestId,a.requestId);assert.equal(rest.items[0].provider,'chatgpt');
  assert.equal(rest.items[0].model,'chatgpt://gpt-6.3-astra');
  assert.equal(make().notifications(gid,{after:0,limit:50}).items.length,5);
  assert.equal(tickets.notifications(other.id,{after:0}).items.length,0);
  const e=accept(child.id);tickets.close();
  const recovered=make().notifications(gid,{after:rest.nextCursor});
  assert.deepEqual(recovered.items.map(x=>x.kind),['interrupted']);
  assert.equal(recovered.items[0].requestId,e.requestId);
  assert.throws(()=>tickets.notifications(gid,{after:-1}),/cursor/i);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
test('actual HTTP child quota failure reaches Main next generation with zero notification calls',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-notices-http-'));
 const calls=[];
 const backend={base:'mock://notices',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
  calls.push(structuredClone(options.messages));
  if(options.messages[0]?.content?.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Discuss',goal:'Discuss',context:'Fixture',uncertainty:'None',approach:'Respond',continuation:false,workIntent:'conversation'});
  if(options.messages[0]?.content?.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Fixture',nextSteps:[],userQuotes:[]});
  if(options.messages.some(m=>m.role==='user'&&m.content==='quota failure fixture'))throw Object.assign(new Error('fixture quota exhausted'),{status:429,providerCode:'subscription_sharing_usage_limit_exceeded'});
  return 'Main saw the runtime notices';
 }};
 const app=createApp({dataDir:dir,modelBackend:backend,enableScopedSessions:true,enableUnderstandingLifecycle:true,enableAutomaticMemory:false,enableChatGPTMcp:true});
 try{
  await listenFetchSafe(app.server,'127.0.0.1');
  const base='http://127.0.0.1:'+app.server.address().port;
  const group=app.store.createGroup('Notifications HTTP'),gid=group.id,root=app.store.ensureRootSession(gid),child=app.store.createSession(gid,'Astra','mock');
  app.store.activateSessionExecution(gid);
  app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel'});
  app.store.updateSession(gid,root.id,{model:'mock',useTools:false});
  app.store.updateSession(gid,child.id,{model:'mock',useTools:false});
  const request=crypto.randomUUID(),groupUrl=base+'/api/groups/'+gid;
  const chat=(sid,content,requestId=crypto.randomUUID())=>fetch(groupUrl+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content,useTools:false,model:'mock'})});
  await (await chat(child.id,'quota failure fixture',request)).text();
  const before=calls.length;
  const view=await (await fetch(groupUrl+'/notifications?after=0')).json();
  assert.equal(view.items.length,1,JSON.stringify(view));assert.equal(view.items[0].kind,'provider_quota_exhausted');assert.equal(view.items[0].requestId,request);
  assert.equal(view.modelInvocation,false);assert.equal(calls.length,before);
  await (await chat(root.id,'Read status')).text();
  assert.ok(calls.slice(before).some(messages=>messages[0]?.content?.includes('Session Group runtime notices')&&messages[0].content.includes('provider_quota_exhausted')));
  const other=app.store.createGroup('Other notices');assert.equal((await (await fetch(base+'/api/groups/'+other.id+'/notifications')).json()).items.length,0);
 }finally{if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.memory.close();await app.groupContinuity.close();await app.autoRollover.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});