import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createExperimentalManager,managerRequest} from '../scripts/self-evolution-manager.mjs';
const program=fileURLToPath(new URL('../scripts/self-evolution-manager.mjs',import.meta.url));
const fixture=`import http from 'node:http';
const server=http.createServer((req,res)=>{
 if(req.url==='/api/health'){
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({ok:true,instanceRoot:process.cwd(),processId:process.pid}));
  return;
 }
 res.writeHead(404);res.end();
});
server.listen(Number(process.env.NORI_PORT),'127.0.0.1');
process.on('message',m=>{
 if(m?.kind!=='nori:self-evolution:experimental'||m.reply)return;
 if(m.action==='drain'||m.action==='resume'||m.action==='status')
  process.send({kind:m.kind,reply:true,requestId:m.requestId,action:m.action,ok:true,
   result:m.action==='drain'?{drained:true,idle:true,totalBusy:0}:{phase:'accepting'}});
});`;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function port(){
 const server=net.createServer();
 await listenFetchSafe(server);
 const result=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 return result;
}
function mark(root){
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST_ONLY');
}
function slot(root,name,code,verified=true){
 const folder=path.join(root,'Slots',name);
 fs.mkdirSync(path.join(folder,'src'),{recursive:true});
 fs.mkdirSync(path.join(folder,'Verification'),{recursive:true});
 fs.writeFileSync(path.join(folder,'package.json'),'{"type":"module"}');
 fs.writeFileSync(path.join(folder,'src','server.js'),code);
 fs.writeFileSync(path.join(folder,'Verification','last-result.json'),JSON.stringify({success:verified}));
}
test('out-of-Core IPC rejects unauthenticated calls and refuses a production root',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-manager-ipc-'));
 let manager=null;
 try{
  assert.throws(()=>createExperimentalManager({root,port:34444}),/missing Manager/);
  mark(root);
  manager=createExperimentalManager({root,port:34444});
  await manager.listen();
  const denied=await new Promise((resolve,reject)=>{
   const s=net.createConnection(manager.address);
   let result='';
   s.on('connect',()=>s.write(JSON.stringify({action:'status',token:'bad'})+'\n'));
   s.on('data',x=>{result+=String(x);if(result.includes('\n')){s.end();resolve(JSON.parse(result.split('\n')[0]))}});
   s.on('error',reject);
  });
  assert.equal(denied.ok,false);
  assert.match(denied.error,/Unauthorized/);
  assert.equal((await managerRequest({root,action:'status'})).state.phase,'stopped');
  assert.match(fs.readFileSync(path.join(root,'Manager','ipc.token'),'utf8'),/^[0-9a-f]{64}\n$/);
 }finally{
  await manager?.close().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 }
});
test('separate Manager process controls isolated A/B children and provides rollback through authenticated IPC',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-manager-process-'));
 mark(root);
 slot(root,'A',fixture);
 slot(root,'B',fixture);
 slot(root,'Broken','process.exit(1);');
 const p=await port();
 const server=spawn(process.execPath,[program,'serve',root,String(p)],{
  stdio:['ignore','pipe','pipe'],windowsHide:true});
 let errorOutput='';
 server.stderr.on('data',data=>{errorOutput=(errorOutput+data.toString()).slice(-2000)});
 try{
  let connected=false;
  for(let i=0;i<45;i++){
   if(server.exitCode!==null)break;
   try{
    const status=await managerRequest({root,action:'status',timeoutMs:400});
    if(status.state.phase==='stopped'){connected=true;break}
   }catch{}
   await pause(50);
  }
  assert.ok(connected,'Manager did not become reachable: '+errorOutput);
  const first=await managerRequest({root,action:'start',slot:'A'});
  assert.equal(first.slot,'A');
  const promoted=await managerRequest({root,action:'promote',slot:'B'});
  assert.equal(promoted.promoted,true);
  assert.equal(promoted.slot,'B');
  const failed=await managerRequest({root,action:'promote',slot:'Broken'});
  assert.equal(failed.promoted,false);
  assert.equal(failed.rolledBack,true);
  const state=await managerRequest({root,action:'status'});
  assert.equal(state.state.activeSlot,'B');
  const stopped=await managerRequest({root,action:'stop-core'});
  assert.equal(stopped.state.phase,'stopped');
  assert.equal(fs.existsSync(path.join(root,'Manager','controller.lock')),false);
 }finally{
  server.kill('SIGTERM');
  await Promise.race([new Promise(resolve=>server.once('exit',resolve)),pause(5000)]);
  if(server.exitCode===null)server.kill('SIGKILL');
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:50});
 }
});
