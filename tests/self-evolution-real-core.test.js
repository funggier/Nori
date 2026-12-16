import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';
import {createStore} from '../src/core/storage.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';

const sourceRoot=fileURLToPath(new URL('..',import.meta.url));
const port=async()=>{
 const socket=net.createServer();
 await new Promise((resolve,reject)=>socket.once('error',reject).listen(0,'127.0.0.1',resolve));
 const number=socket.address().port;
 await new Promise(resolve=>socket.close(resolve));
 return number;
};
function stageActualCore(root,slot){
 const dir=path.join(root,'Slots',slot);
 fs.mkdirSync(dir,{recursive:true});
 fs.cpSync(path.join(sourceRoot,'src'),path.join(dir,'src'),{recursive:true});
 fs.copyFileSync(path.join(sourceRoot,'package.json'),path.join(dir,'package.json'));
 fs.mkdirSync(path.join(dir,'Plugins'));
 fs.mkdirSync(path.join(dir,'Verification'));
 fs.writeFileSync(path.join(dir,'Verification','last-result.json'),JSON.stringify({success:true}));
 return dir;
}
function requestJson(port,route,method='GET',body){
 const payload=body===undefined?null:JSON.stringify(body);
 return new Promise((resolve,reject)=>{
  const request=http.request({hostname:'127.0.0.1',port,path:route,method,
   ...(payload?{headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}}:{})
  },response=>{
   let data='';response.setEncoding('utf8');response.on('data',s=>data+=s);
   response.on('end',()=>{try{
    assert.equal(response.statusCode,200,data);
    resolve(JSON.parse(data));
   }catch(e){reject(e)}});
  });
  request.on('error',reject);
  request.end(payload);
 });
}
const health=port=>requestJson(port,'/api/health');
test('experimental Manager promotes two copies of actual Nori Core only after its private Quiesce IPC handshake',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-core-'));
 const testPort=await port();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'ISOLATED_INTEGRATION_TEST');
 const manager=createSlotSupervisor({root,port:testPort,startupTimeoutMs:6000,drainTimeoutMs:3000});
 try{
  const a=stageActualCore(root,'CoreA'),b=stageActualCore(root,'CoreB');
  const store=createStore(path.join(root,'Data'));
  const group=store.createGroup('Isolated migration test');
  const session=store.createSession(group.id);
  const ledger=createDurableTasks({store});
  const task=ledger.create(group.id,{goal:'Check the earlier Tool outcome',sessionId:session.id});
  const turn=ledger.startTurn(group.id,task.id,session.id);
  const call=ledger.beforeAction(group.id,task.id,turn.runId,{
   pluginId:'LocalComputer',toolName:'write_file',risk:'file-write',args:{path:'fixture.txt'}
  });
  ledger.actionState(group.id,task.id,turn.runId,call.id,'dispatching');
  const launched=await manager.start('CoreA');
  assert.equal(path.resolve((await health(testPort)).instanceRoot),path.resolve(a));
  assert.equal(manager.getActiveProcess().pid,launched.pid);
  const taskRoute='/api/groups/'+group.id+'/tasks/'+task.id;
  const recovered=(await requestJson(testPort,taskRoute)).task;
  assert.equal(recovered.actions[0].status,'uncertain');
  const coreRoute='/api/groups/'+group.id+'/understanding';
  const view=()=>requestJson(testPort,coreRoute+'/lifecycle').then(x=>x.lifecycle);
  const review=(status,note)=>requestJson(testPort,coreRoute+'/effects/'+call.id+'/review','POST',{status,note}).then(x=>x.effect);
  assert.equal((await view()).unresolved[0].id,call.id);
  await assert.rejects(manager.switchTo('CoreB'),/1 unresolved Tool receipt/);
  assert.equal((await health(testPort)).processId,launched.pid);
  const dismissed=await review('dismissed','Temporarily defer review of this fixture');
  assert.equal(dismissed.status,'dismissed');
  assert.equal((await view()).dismissed[0].id,call.id);
  await assert.rejects(manager.switchTo('CoreB'),/1 unresolved Tool receipt/);
  const verified=await review('not_executed','Synthetic fixture never dispatched this Tool.');
  assert.equal(verified.status,'blocked');
  assert.match(verified.resolution,/Previous dismissal/);
  const promoted=await manager.switchTo('CoreB');
  assert.equal(promoted.promoted,true,promoted.reason);
  assert.equal(promoted.slot,'CoreB');
  assert.notEqual(promoted.pid,launched.pid);
  const actual=await health(testPort);
  assert.equal(path.resolve(actual.instanceRoot),path.resolve(b));
  assert.equal(actual.processId,promoted.pid);
  assert.equal(actual.ok,true);
  assert.deepEqual((await requestJson(testPort,taskRoute)).task,recovered);
  assert.equal((await view()).recent.find(x=>x.id===call.id).status,'blocked');
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
