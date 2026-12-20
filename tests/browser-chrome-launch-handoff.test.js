import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {ChromeAdapter,resolveBundledChromeBinary} from '../Plugins/LocalComputer/vendor/modules/browser-chrome.mjs';

test('LocalComputer prefers Nori-bundled Full Chrome from the portable root',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-bundled-chrome-'));
 const browserDir=path.join(root,'Runtime','Browsers','chromium-1255','chrome-win64');
 const manifestDir=path.join(root,'Plugins','WebAccess','vendor','node_modules','playwright-core');
 fs.mkdirSync(browserDir,{recursive:true});fs.mkdirSync(manifestDir,{recursive:true});
 const binary=path.join(browserDir,'chrome.exe');
 fs.writeFileSync(binary,'portable chrome fixture');
 fs.writeFileSync(path.join(manifestDir,'browsers.json'),JSON.stringify({browsers:[{name:'chromium',revision:'1255'}]}));
 try{assert.equal(resolveBundledChromeBinary(root),binary)}finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('Chrome CDP readiness survives an exited Windows launcher handoff', async()=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chrome-handoff-'));
 let ready=false;
 const server=http.createServer((req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.url==='/json/version'){
   if(!ready){res.writeHead(503);res.end('{}');return;}
   res.end(JSON.stringify({
    Browser:'Chrome/159.0.8154.6',
    'Protocol-Version':'1.3',
    webSocketDebuggerUrl:'ws://127.0.0.1/devtools/browser/handoff-test'
   }));
   return;
  }
  if(req.url==='/json/list'){res.end('[]');return;}
  res.writeHead(404);res.end('{}');
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',resolve);
 });
 const port=server.address().port;
 const adapter=new ChromeAdapter({
  freePortImpl:async()=>port,
  spawnImpl:()=>({pid:424242,exitCode:0})
 });
 const timer=setTimeout(()=>{ready=true;},120);
 try{
  const result=await adapter.start({
   headless:true,
   options:{
    chrome_binary:process.execPath,
    user_data_dir:profile,
    unsafe_allow_external_profile:true,
    startup_timeout_ms:1500,
    timeout_ms:1000
   }
  });
  assert.equal(result.product,'Chrome');
  assert.equal(result.browser_version,'159.0.8154.6');
  assert.equal(result.protocol_version,'1.3');
  assert.equal(result.handle.chromeProcess.exitCode,0);
  assert.equal(result.handle.cleanupUserDataDir,false);
 }finally{
  clearTimeout(timer);
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});

test('Chrome stop does not confirm shutdown while its CDP endpoint still responds with an error', async()=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chrome-live-endpoint-'));
 const server=http.createServer((_req,res)=>{
  res.writeHead(503,{'content-type':'application/json'});
  res.end(JSON.stringify({error:'CDP endpoint is still responding'}));
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',resolve);
 });
 const endpoint='http://127.0.0.1:'+server.address().port;
 try{
  const adapter=new ChromeAdapter();
  const result=await adapter.stop({
   endpoint,managed:true,chromeProcess:{pid:null,exitCode:null},
   userDataDir:profile,cleanupUserDataDir:true,timeoutMs:1000,defaultTargetId:null
  });
  assert.equal(result.browser_shutdown_confirmed,false,
   'An HTTP error proves the endpoint is still reachable, not that Chrome has exited');
  assert.equal(result.profile_cleanup.attempted,false,'A live CDP endpoint must prevent profile deletion');
  assert.equal(result.profile_cleanup.residue_exists,true);
  assert.equal(result.profile_cleanup.deferred_reason,'browser_shutdown_unconfirmed');
 }finally{
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});
