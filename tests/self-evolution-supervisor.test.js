import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {DatabaseSync} from 'node:sqlite';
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
process.on('message',m=>{
 if(m?.kind!=='nori:self-evolution:experimental'||m.reply)return;
 if(m.action==='drain'||m.action==='resume'||m.action==='status')
  process.send({kind:m.kind,reply:true,requestId:m.requestId,action:m.action,ok:true,
   result:m.action==='drain'?{drained:true,idle:true,totalBusy:0}:{phase:'accepting'}});
});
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

test('isolated A/B supervisor promotes with prepared Data and restores the previous SQLite schema on candidate failure',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-slot-supervisor-'));
 const port=await availablePort();
 assert.throws(()=>createSlotSupervisor({root,port,startupTimeoutMs:1600}),/unmarked root/);
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 // Allow the fixture to execute its intentional SQLite migration/crash
 // under full-suite Windows scheduling load; production timeout is unchanged.
 const manager=createSlotSupervisor({root,port,startupTimeoutMs:10000});
 try{
  makeSlot(root,'A',fixture,true);
  makeSlot(root,'B',fixture,true);
  makeSlot(root,'C',`
   import path from 'node:path';
   import {DatabaseSync} from 'node:sqlite';
   const db=new DatabaseSync(path.join(process.env.NORI_DATA_DIR,'fixture.sqlite'));
   db.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=2; DROP TABLE original; CREATE TABLE candidate (id INTEGER)");
   db.close();
   process.stderr.write("crashed after migration");
   process.exit(1);
  `,true);
  const filename=path.join(root,'Data','fixture.sqlite');
  const original=new DatabaseSync(filename);
  original.exec("PRAGMA user_version=1; CREATE TABLE original (id INTEGER); INSERT INTO original VALUES (42)");
  original.close();
  makeSlot(root,'Unverified',fixture,false);
  await assert.rejects(()=>manager.start('missing'),/does not exist/);
  const a=await manager.start('A');
  assert.equal(manager.getState().activeSlot,'A');
  assert.equal(manager.getActiveProcess().pid,a.pid);
  await assert.rejects(()=>manager.switchTo('Unverified'),/Verification/);
  assert.equal(manager.getActiveProcess().pid,a.pid,'unverified candidate cannot stop running Core');
  const switching=manager.switchTo('B');
  await assert.rejects(manager.switchTo('B'),/already in progress/);
  const b=await switching;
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
  assert.match(failed.reason,/crashed after migration/);
  const restored=new DatabaseSync(filename,{readOnly:true});
  try{
   assert.equal(restored.prepare('PRAGMA user_version').get().user_version,1);
   assert.equal(restored.prepare('SELECT id FROM original').get().id,42);
   assert.equal(restored.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name='candidate'").get().count,0);
  }finally{restored.close();}
  assert.equal(fs.readdirSync(path.join(root,'Manager')).some(name=>name.startsWith('Handoff-')),false);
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

test('Supervisor never stops active Core when drain handshake is absent',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-no-drain-'));
 const port=await availablePort();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const manager=createSlotSupervisor({root,port,startupTimeoutMs:1600,drainTimeoutMs:120});
 try{
  const noReply=fixture.slice(0,fixture.indexOf("process.on('message',m=>"));
  assert.ok(noReply.includes('server.listen'));
  makeSlot(root,'Old',noReply,true);
  makeSlot(root,'New',fixture,true);
  const started=await manager.start('Old');
  await assert.rejects(()=>manager.switchTo('New'),/Promotion deferred; Core drain unconfirmed/);
  assert.equal(manager.getState().phase,'active');
  assert.equal(manager.getState().activeSlot,'Old');
  assert.equal(manager.getActiveProcess()?.pid,started.pid);
  assert.equal(fs.existsSync(path.join(root,'Manager','controller.lock')),true);
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});

test('Supervisor refuses promotion when Core reports outstanding work',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-busy-drain-'));
 const port=await availablePort();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const manager=createSlotSupervisor({root,port,startupTimeoutMs:1600,drainTimeoutMs:300});
 try{
  const busyFixture=fixture.replace('drained:true,idle:true,totalBusy:0','drained:false,idle:false,totalBusy:1');
  makeSlot(root,'Busy',busyFixture,true);
  makeSlot(root,'Next',fixture,true);
  const first=await manager.start('Busy');
  await assert.rejects(()=>manager.switchTo('Next'),/Core still has pending or uncertain work/);
  assert.equal(manager.getActiveProcess()?.pid,first.pid);
  assert.equal(manager.getState().activeSlot,'Busy');
  assert.equal(manager.getState().phase,'active');
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});
