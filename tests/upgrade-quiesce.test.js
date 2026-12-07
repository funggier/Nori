import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createUpgradeQuiesce} from '../src/core/upgrade-quiesce.js';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('quiesce gate is atomic at admission, tracks in-flight mutations, times out safely and can resume',async()=>{
 let runningTools=1;
 const gate=createUpgradeQuiesce({getBusy:()=>({runningTools}),pollMs:5});
 const first=new EventEmitter();
 assert.equal(gate.admitMutation(first),true);
 const initiated=gate.begin();
 assert.equal(initiated.phase,'draining');
 assert.equal(initiated.mutationRequests,1);
 assert.equal(initiated.snapshotCertified,false);
 assert.equal(gate.admitMutation(new EventEmitter()),false);
 assert.throws(()=>gate.begin(),/already draining/);
 const timed=await gate.waitIdle({timeoutMs:20});
 assert.equal(timed.drained,false);
 assert.equal(timed.timedOut,true);
 assert.equal(timed.totalBusy,2);
 first.emit('finish');
 first.emit('close'); // idempotent completion, not a double release
 assert.equal(gate.status().mutationRequests,0);
 assert.equal(gate.status().busy.runningTools,1);
 runningTools=0;
 const cleared=await gate.waitIdle({timeoutMs:20});
 assert.equal(cleared.drained,true);
 assert.equal(cleared.snapshotCertified,false,'HTTP drain is not equivalent to an OS/DB-consistent snapshot');
 assert.equal(gate.admitMutation(new EventEmitter(),{allowDuringDrain:true}),true);
 const restored=gate.resume();
 assert.equal(restored.phase,'accepting');
 assert.equal(gate.admitMutation(new EventEmitter()),true);
});

test('Nori Core drain fences new mutations before writing, keeps read-only health available, and resumes normal Chat API admission',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-quiesce-core-'));
 const backend={
  base:'mock://quiesce',
  async catalog(){return {online:true,models:[]}},
  definitionsForUi(){return []},close(){}
 };
 const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  const result=app.upgradeControl.begin();
  assert.equal(result.phase,'draining');
  assert.equal((await fetch(base+'/api/health')).status,200);
  const rejected=await fetch(base+'/api/groups',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({name:'must not exist'})});
  assert.equal(rejected.status,503);
  assert.equal(rejected.headers.get('retry-after'),'2');
  assert.equal(app.store.listGroups().length,0,'rejected command must not change persistent Data');
  const drained=await app.upgradeControl.waitIdle({timeoutMs:300});
  assert.equal(drained.drained,true);
  assert.equal(drained.snapshotCertified,false);
  assert.equal(app.upgradeControl.resume().phase,'accepting');
  const allowed=await fetch(base+'/api/groups',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({name:'allowed after resume'})});
  assert.equal(allowed.status,201);
  assert.equal(app.store.listGroups().length,1);
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  fs.rmSync(folder,{recursive:true,force:true});
 }
});
