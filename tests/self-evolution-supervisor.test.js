import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';

const fixture=`import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const port=Number(process.env.NORI_PORT);
fs.mkdirSync(process.env.NORI_DATA_DIR,{recursive:true});
fs.appendFileSync(path.join(process.env.NORI_DATA_DIR,'started.txt'),path.basename(process.cwd())+String.fromCharCode(10));
const server=http.createServer((req,res)=>{
 if(req.url==='/api/health'){
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({ok:true,instanceRoot:process.cwd(),processId:process.pid}));
  return;
 }
 res.writeHead(404);res.end();
});
server.listen(port,'127.0.0.1');
`;

async function availablePort(){
 const s=net.createServer();
 await new Promise((resolve,reject)=>s.once('error',reject).listen(0,'127.0.0.1',resolve));
 const port=s.address().port;
 await new Promise(resolve=>s.close(resolve));
 return port;
}
function makeSlot(root,name,server,success=true){
 const slot=path.join(root,'Slots',name);
 fs.mkdirSync(path.join(slot,'src'),{recursive:true});
 fs.mkdirSync(path.join(slot,'Verification'),{recursive:true});
 fs.writeFileSync(path.join(slot,'package.json'),JSON.stringify({type:'module'}));
 fs.writeFileSync(path.join(slot,'src','server.js'),server);
 fs.writeFileSync(path.join(slot,'Verification','last-result.json'),JSON.stringify({success,checkedAt:new Date().toISOString()}));
 return slot;
}

test('isolated A/B supervisor starts, promotes, health-checks and rolls back failed candidate without copying shared Data',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-slot-supervisor-'));
 const port=await availablePort();
 assert.throws(()=>createSlotSupervisor({root,port,startupTimeoutMs:1600}),/unmarked root/);
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const manager=createSlotSupervisor({root,port,startupTimeoutMs:1600});
 try{
  makeSlot(root,'A',fixture,true);
  makeSlot(root,'B',fixture,true);
  makeSlot(root,'C','process.stderr.write("broken candidate");process.exit(1);',true);
  makeSlot(root,'Unverified',fixture,false);
  await assert.rejects(()=>manager.start('missing'),/does not exist/);
  const a=await manager.start('A');
  assert.equal(manager.getState().activeSlot,'A');
  assert.equal(manager.getActiveProcess().pid,a.pid);
  await assert.rejects(()=>manager.switchTo('Unverified'),/Verification/);
  assert.equal(manager.getActiveProcess().pid,a.pid,'unverified candidate cannot stop running Core');
  const b=await manager.switchTo('B');
  assert.equal(b.promoted,true);
  assert.equal(b.previous,'A');
  assert.equal(manager.getState().activeSlot,'B');
  assert.notEqual(b.pid,a.pid);
  const failed=await manager.switchTo('C');
  assert.equal(failed.promoted,false);
  assert.equal(failed.rolledBack,true);
  assert.equal(failed.restored.slot,'B');
  assert.equal(manager.getState().activeSlot,'B');
  assert.equal(manager.getState().lastFailure.rolledBack,true);
  assert.deepEqual(fs.readFileSync(path.join(root,'Data','started.txt'),'utf8').trim().split(/\r?\n/),
    ['A','B','B'],'Only the single active child can write shared Data during promotion');
  await manager.stop();
  assert.equal(manager.getState().phase,'stopped');
  assert.equal(manager.getActiveProcess(),null);
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});
