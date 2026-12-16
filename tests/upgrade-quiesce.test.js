import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createUpgradeQuiesce} from '../src/core/upgrade-quiesce.js';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('quiesce gate is atomic at admission, tracks in-flight mutations, times out safely and can resume',async()=>{
 let runningTools=1;
 const gate=createUpgradeQuiesce({getBusy:()=>({runningTools}),pollMs:5});
 const release=gate.admitMutation();
 assert.equal(typeof release,'function');
 const initiated=gate.begin();
 assert.equal(initiated.phase,'draining');
 assert.equal(initiated.mutationRequests,1);
 assert.equal(initiated.snapshotCertified,false);
 assert.equal(gate.admitMutation(),null);
 assert.throws(()=>gate.begin(),/already draining/);
 const timed=await gate.waitIdle({timeoutMs:20});
 assert.equal(timed.drained,false);
 assert.equal(timed.timedOut,true);
 assert.equal(timed.totalBusy,2);
 assert.equal(release(),true);
 assert.equal(release(),false);
 assert.equal(gate.status().mutationRequests,0);
 assert.equal(gate.status().busy.runningTools,1);
 runningTools=0;
 const cleared=await gate.waitIdle({timeoutMs:20});
 assert.equal(cleared.drained,true);
 assert.equal(cleared.snapshotCertified,false,'HTTP drain is not equivalent to an OS/DB-consistent snapshot');
 assert.equal(typeof gate.admitMutation({allowDuringDrain:true}),'function');
 const restored=gate.resume();
 assert.equal(restored.phase,'accepting');
 assert.equal(typeof gate.admitMutation(),'function');
});

test('Nori Core drain fences new mutations before writing, keeps read-only health available, and resumes normal Chat API admission',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-quiesce-core-'));
 const backend={
  base:'mock://quiesce',
  async catalog(){return {online:true,models:[]}},
  definitionsForUi(){return []},close(){}
 };
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false});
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

test('a disconnected Tool API caller keeps the drain busy until the broker settles',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-quiesce-disconnect-'));
 const started=Promise.withResolvers(),invocation=Promise.withResolvers();
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,toolAdapter:{
  async listLocalComputerTools(){return [{name:'write_file',description:'Mock write',metadata:{safety:'file-write'}}];},
  async invokeLocalComputer(){
   started.resolve();
   return invocation.promise;
  }
 }});
 try{
  await listenFetchSafe(app.server);
  const g=app.store.createGroup('Tool Request');
  app.store.setPluginAccess(g.id,'LocalComputer',true,0);
  const approval=await app.tools.prepare(g.id,'write_file',{path:'fixture.txt'});
  const body=JSON.stringify({ticketId:approval.ticketId,confirmed:true});
  const request=http.request({hostname:'127.0.0.1',port:app.server.address().port,method:'POST',
   path:'/api/groups/'+g.id+'/plugins/LocalComputer/execute',
   headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}});
  const closed=new Promise(resolve=>request.once('close',resolve));
  request.on('error',()=>{});
  request.end(body);
  await started.promise;
  request.destroy();
  await closed;
  app.upgradeControl.begin();
  const pending=await app.upgradeControl.waitIdle({timeoutMs:30});
  assert.equal(pending.timedOut,true);
  assert.equal(pending.mutationRequests,1);
  invocation.resolve({isError:false,content:[]});
  assert.equal((await app.upgradeControl.waitIdle({timeoutMs:500})).drained,true);
 }finally{
  invocation.resolve({isError:false,content:[]});
  await new Promise(resolve=>app.server.close(resolve));
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }
});
