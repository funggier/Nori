import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {nativeContextUsage} from '../src/core/auto-rollover.js';

const dir=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-context-indicator-'));
const get=async(base,group,session)=> {
 const result=await fetch(base+'/api/groups/'+group+'/sessions/'+session+'/context');
 assert.equal(result.status,200);
 return result.json();
};

test('Session Context indicator reuses native Ollama usage and active rollover window, never a byte estimate',async()=>{
 const folder=dir(),windows=[];
 const backend={
  base:'fake://',
  async models(){return[{id:'mock',name:'mock'}]},
  async activeContextWindow(model){windows.push(model);return model==='mock'?24576:null;},
  async chat(){return 'unused'}
 };
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 try{
  const group=app.store.createGroup('Indicator Group');
  const session=app.store.createSession(group.id,'First','mock');
  app.store.updateSession(group.id,session.id,{contextWindow:8192});
  let result=await get(base,group.id,session.id);
  assert.equal(result.nativeUsage,null,'Do not manufacture native token count for empty Session');
  app.store.recordContextUsage(group.id,session.id,{model:'mock',promptTokens:6300,completionTokens:125});
  result=await get(base,group.id,session.id);
  assert.deepEqual(windows,['mock']);
  assert.equal(result.nativeUsage.promptTokens,6300);
  assert.equal(result.nativeUsage.windowTokens,24576);
  assert.equal(result.nativeUsage.windowSource,'ollama_active_runtime');
  assert.equal(result.nativeUsage.percent,25.6);
  assert.equal(result.context.lastOllamaUsage.promptTokens,6300);
  assert.equal(result.context.configuredWindowTokens,8192,
   'Existing advisory estimate is unchanged and not used for native indicator');
  const persisted=app.store.getSession(group.id,session.id);
  assert.deepEqual(result.nativeUsage,nativeContextUsage(persisted,24576));
  app.store.recordLiveContext(group.id,session.id,{provider:'ollama',model:'mock',round:2,phase:'execution',
   promptTokens:6400,completionTokens:120,contextTokens:6520,understandingTokens:900,estimated:false});
  const runtimeResponse=await fetch(base+'/api/groups/'+group.id+'/sessions/'+session.id+'/runtime-state');
  assert.equal(runtimeResponse.status,200);
  const runtime=await runtimeResponse.json();
  assert.equal(runtime.group.id,group.id);assert.equal(runtime.session.id,session.id);
  assert.equal(runtime.session.provider,'ollama');assert.equal(runtime.context.liveUsage.promptTokens,6400);
  assert.equal(runtime.context.nativeUsage.promptTokens,6300);
  assert.equal(runtime.execution.active,false);assert.ok(Array.isArray(runtime.activity.events));

  app.store.updateSession(group.id,session.id,{model:'changed'});
  result=await get(base,group.id,session.id);
  assert.equal(result.nativeUsage,null,'Last usage from previous model must not be labelled as current');
  assert.deepEqual(windows,['mock'],'Mismatched model must not trigger a runtime query');

  const fallbackGroup=app.store.createGroup('Fallback Group');
  const other=app.store.createSession(fallbackGroup.id,'Fallback','different');
  app.store.updateSession(fallbackGroup.id,other.id,{contextWindow:12288});
  app.store.recordContextUsage(fallbackGroup.id,other.id,{model:'different',promptTokens:2048,completionTokens:32});
  result=await get(base,fallbackGroup.id,other.id);
  assert.equal(result.nativeUsage.windowTokens,12288);
  assert.equal(result.nativeUsage.windowSource,'operator_requested');
  assert.equal(result.nativeUsage.percent,16.7);

  const unknownGroup=app.store.createGroup('Unknown Window Group');
  const unknown=app.store.createSession(unknownGroup.id,'Unknown size','different');
  app.store.recordContextUsage(unknownGroup.id,unknown.id,{model:'different',promptTokens:777,completionTokens:12});
  result=await get(base,unknownGroup.id,unknown.id);
  assert.equal(result.nativeUsage.promptTokens,777);
  assert.equal(result.nativeUsage.windowTokens,null);
  assert.equal(result.nativeUsage.percent,null,'Never guess an unknown active Context window');
  assert.equal((await fetch(base+'/api/groups/'+crypto.randomUUID()+'/sessions/'+session.id+'/context')).status,404);
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  for(const id of ['tools','creativeTools','webTools','autoRollover','groupContinuity','memory','autoMemory']){
   await app[id]?.close?.();
  }
  app.processObserver?.close?.();
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 }
});
