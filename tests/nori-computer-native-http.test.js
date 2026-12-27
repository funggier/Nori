import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../src/server.js';import {decodeBrowserFrame} from '../Plugins/WebAccess/vendor/native-window-stream.mjs';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
test('native HTTP frame stream is same-origin, private, binary and closes viewer without browser',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-native-http-')),open=new Set();let stopped=0;
 const browser={displayMode:'native-window',async operatorStatus(g){return{open:open.has(g),displayMode:'native-window'}},async operatorStart(g){open.add(g);return{open:true,displayMode:'native-window'}},async operatorSubscribe(g,emit){queueMicrotask(()=>emit({image:Buffer.from([255,216,255,217]),width:900,height:650,x:10,y:20,timestamp:Date.now(),url:'https://example.com',displayMode:'native-window'}));return async()=>{stopped++}},async closeAll(){open.clear()}};
 const {server,store}=createApp({dataDir:temp,enableUnderstandingLifecycle:false,enableAutomaticMemory:false,modelBackend:{base:'mock',async models(){return[]},async chat(){return'ok'}},webBrowserAdapter:browser});
 let controller;
 try{await listenFetchSafe(server);const g=store.createGroup('native window').id,base='http://127.0.0.1:'+server.address().port+'/api/groups/'+g+'/computer/';
 assert.equal((await fetch(base+'stream')).status,403);
 store.setPluginAccess(g,'WebAccess',true,0);store.setPluginPermission(g,'WebAccess','allow',1,true);
 assert.equal((await fetch(base+'stream',{headers:{'sec-fetch-site':'cross-site'}})).status,403);
 const take=await fetch(base+'takeover',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(take.status,200);
 controller=new AbortController();const resp=await fetch(base+'stream',{signal:controller.signal});assert.equal(resp.status,200);assert.equal(resp.headers.get('cache-control'),'no-store');assert.match(resp.headers.get('content-type'),/application\/x-nori-browser-stream/);
 const reader=resp.body.getReader();let b=Buffer.alloc(0);while(b.length<8||b.length<8+b.readUInt32LE(0)+b.readUInt32LE(4)){const r=await reader.read();assert.equal(r.done,false);b=Buffer.concat([b,Buffer.from(r.value)])}
 const f=decodeBrowserFrame(b);assert.equal(f.metadata.displayMode,'native-window');assert.equal(f.metadata.owner,'human');assert.equal(f.metadata.x,undefined);assert.equal(f.metadata.lease,undefined);assert.equal(f.image.length,4);controller.abort();await new Promise(r=>setTimeout(r,150));assert.equal(stopped,1);assert(open.has(g));
   const resp2=await fetch(base+'stream');assert.equal(resp2.status,200);await resp2.body.getReader().read();
   await Promise.race([new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('active native stream blocked graceful server close')),3000);timer.unref?.()})]);assert.equal(stopped,2);assert.equal(open.size,0);
 }finally{controller?.abort();server.closeAllConnections?.();if(server.listening)await new Promise(r=>server.close(r));fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
});
