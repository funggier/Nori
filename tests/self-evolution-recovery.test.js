import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';

const fixture=`import http from 'node:http';
const server=http.createServer((req,res)=>{
 if(req.url==='/api/health'){
 res.writeHead(200,{'Content-Type':'application/json'});
 res.end(JSON.stringify({ok:true,instanceRoot:process.cwd(),processId:process.pid}));
 }else{res.writeHead(404);res.end()}
});
server.listen(Number(process.env.NORI_PORT),'127.0.0.1');
process.on('message',m=>{
 if(m?.kind!=='nori:self-evolution:experimental'||m.reply)return;
 if(m.action==='drain'||m.action==='resume'||m.action==='status')
  process.send({kind:m.kind,reply:true,requestId:m.requestId,action:m.action,ok:true,
   result:m.action==='drain'?{drained:true,idle:true,totalBusy:0}:{phase:'accepting'}});
});`;
async function port(){
 const server=net.createServer();
 await listenFetchSafe(server);
 const result=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 return result;
}
function slot(root,name){
 const folder=path.join(root,'Slots',name);
 fs.mkdirSync(path.join(folder,'src'),{recursive:true});
 fs.writeFileSync(path.join(folder,'package.json'),'{"type":"module"}');
 fs.writeFileSync(path.join(folder,'src','server.js'),fixture);
 return folder;
}

test('single-controller lease prevents concurrent control and preserves owner state across a second Manager',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-lease-'));
 const p=await port();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const one=createSlotSupervisor({root,port:p,startupTimeoutMs:1600});
 const two=createSlotSupervisor({root,port:p,startupTimeoutMs:1600});
 try{
  slot(root,'A');
  const started=await one.start('A');
  assert.equal(one.getState().activePid,started.pid);
  assert.equal(one.inspectRecovery().hasOwnedChild,true);
  assert.equal(two.inspectRecovery().hasOwnedChild,false);
  assert.equal(two.inspectRecovery().controllerLock.controllerPid,process.pid);
  await assert.rejects(()=>two.start('A'),/Saved state is not stopped/);
  await two.stop(); // an unowned controller must not clear the other lease/state
  assert.equal(one.getState().phase,'active');
  assert.ok(fs.existsSync(path.join(root,'Manager','controller.lock','owner.json')));
  await one.stop();
  assert.equal(one.getState().phase,'stopped');
  assert.equal(one.getState().activePid,null);
  assert.equal(fs.existsSync(path.join(root,'Manager','controller.lock')),false);
  const after=await two.start('A');
  assert.ok(after.pid>0);
  await two.stop();
  assert.equal(two.inspectRecovery().requiresReconciliation,false);
 }finally{
  await one.stop().catch(()=>{});
  await two.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});

test('persisted inconsistent phase or orphaned lease fails closed rather than replaying a launch',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-orphan-'));
 const p=await port();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const manager=createSlotSupervisor({root,port:p,startupTimeoutMs:1000});
 try{
  slot(root,'A');
  const stateFile=path.join(root,'Manager','state.json');
  const state=manager.getState();
  fs.writeFileSync(stateFile,JSON.stringify({...state,phase:'switching',activeSlot:'A',pendingSlot:'B',activePid:12345}));
  const examined=manager.inspectRecovery();
  assert.equal(examined.requiresReconciliation,true);
  assert.match(examined.note,/No automatic takeover/);
  await assert.rejects(()=>manager.start('A'),/Saved state is not stopped/);
  assert.equal(manager.getActiveProcess(),null);
  fs.writeFileSync(stateFile,JSON.stringify(state));
  const lockDir=path.join(root,'Manager','controller.lock');
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir,'owner.json'),JSON.stringify({schema:1,controllerPid:99999,createdAt:'2020-01-01T00:00:00.000Z',token:'opaque'}));
  await assert.rejects(()=>manager.start('A'),/Another controller lease exists/);
  assert.equal(manager.inspectRecovery().controllerLock.controllerPid,99999);
  await manager.stop();
  assert.ok(fs.existsSync(lockDir),'unowned lock must not be removed');
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});
