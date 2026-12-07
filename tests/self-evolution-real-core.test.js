import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';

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
function health(port){
 return new Promise((resolve,reject)=>{
  const request=http.get({hostname:'127.0.0.1',port,path:'/api/health'},response=>{
   let data='';response.setEncoding('utf8');response.on('data',s=>data+=s);
   response.on('end',()=>{try{resolve(JSON.parse(data))}catch(e){reject(e)}});
  });
  request.on('error',reject);
 });
}
test('experimental Manager promotes two copies of actual Nori Core only after its private Quiesce IPC handshake',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-core-'));
 const testPort=await port();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'ISOLATED_INTEGRATION_TEST');
 const manager=createSlotSupervisor({root,port:testPort,startupTimeoutMs:6000,drainTimeoutMs:3000});
 try{
  const a=stageActualCore(root,'CoreA'),b=stageActualCore(root,'CoreB');
  const launched=await manager.start('CoreA');
  assert.equal(path.resolve((await health(testPort)).instanceRoot),path.resolve(a));
  assert.equal(manager.getActiveProcess().pid,launched.pid);
  const promoted=await manager.switchTo('CoreB');
  assert.equal(promoted.promoted,true);
  assert.equal(promoted.slot,'CoreB');
  assert.notEqual(promoted.pid,launched.pid);
  const actual=await health(testPort);
  assert.equal(path.resolve(actual.instanceRoot),path.resolve(b));
  assert.equal(actual.processId,promoted.pid);
  assert.equal(actual.ok,true);
 }finally{
  await manager.stop().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
