import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {inspectToolOutcome} from '../src/core/tool-outcome.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('Group NoriComputer HTTP controls the exact WebAccess tab and protects model tickets and scopes',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-computer-http-')),tabs=new Map();
 const browser={
   async open(gid,url){tabs.set(gid,{url,text:''});return {...tabs.get(gid)}},
   async snapshot(gid){return {...tabs.get(gid)}},
   async click(gid){return {...tabs.get(gid)}},
   async close(gid){return {closed:tabs.delete(gid)}},
   async closeAll(){tabs.clear()},
   async operatorStatus(gid){return {open:tabs.has(gid)}},
   async operatorStart(gid){if(!tabs.has(gid))tabs.set(gid,{url:'about:blank',text:''});return {open:true}},
   async operatorFrame(gid){return {mimeType:'image/jpeg',image:'ZmFrZQ==',width:1280,height:800,url:tabs.get(gid).url}},
   async operatorInput(gid,a){if(a.kind==='type')tabs.get(gid).text=a.text;return{ok:true}}
 };
 const app=createApp({dataDir:temp,enableUnderstandingLifecycle:false,enableAutomaticMemory:false,
   modelBackend:{base:'mock',async models(){return[]},async chat(){return'ok'}},webBrowserAdapter:browser});
 const {server,store,webTools}=app;
 try{
   await listenFetchSafe(server);
   const base='http://127.0.0.1:'+server.address().port;
   const a=store.createGroup('NoriComputer A').id,b=store.createGroup('NoriComputer B').id;
   const route=(g,action)=>'/api/groups/'+g+'/computer/'+action;
   async function call(g,action,method='GET',body,headers={}){
     const res=await fetch(base+route(g,action),{method,headers:body===undefined?headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
     return {status:res.status,body:await res.json(),cache:res.headers.get('Cache-Control')};
   }
   assert.equal((await call(a,'status')).body.state.enabled,false);
   assert.equal((await call(a,'takeover','POST',{})).status,403);
   assert.equal((await call(a,'frame')).status,403);
   for(const gid of [a,b]){store.setPluginAccess(gid,'WebAccess',true,0);store.setPluginPermission(gid,'WebAccess','allow',1,true)}
   const orig=await webTools.prepare(a,'web_browser_open',{url:'https://example.com'});
   await webTools.execute(a,orig.ticketId,true);
   const tab=tabs.get(a);
   const prepared=await webTools.prepare(a,'web_browser_click',{selector:'a'});
   const taken=await call(a,'takeover','POST',{});
   assert.equal(taken.status,200);const lease=taken.body.lease;
   assert.equal(taken.body.state.owner,'human');assert.equal(tab,tabs.get(a));
   assert.equal(Object.hasOwn((await call(a,'status')).body.state,'lease'),false);
   const denied=await webTools.execute(a,prepared.ticketId,true);
   const {outcome}=inspectToolOutcome({pluginId:'WebAccess',toolName:'web_browser_click',execution:denied});
   assert.equal(denied.success,false);assert.equal(outcome.journalState,'blocked');assert.equal(outcome.effectState,'none');assert.equal(outcome.reasonCode,'BROWSER_CONTROL_BLOCKED');
   await assert.rejects(()=>webTools.prepare(a,'web_browser_snapshot',{}),e=>e.status===409);
   const frame=await call(a,'frame');assert.equal(frame.status,200);assert.equal(frame.cache,'no-store');assert.equal(frame.body.frame.url,tab.url);
   assert.equal((await call(a,'frame','GET',undefined,{'sec-fetch-site':'cross-site'})).status,403);
   assert.equal((await call(a,'input','POST',{lease,action:{kind:'type',text:'bad'}},{origin:'https://other.example'})).status,403);
   assert.equal((await call(b,'input','POST',{lease,action:{kind:'type',text:'wrong group'}})).status,409);
   assert.equal((await call(a,'input','POST',{lease,action:{kind:'type',text:'private'},unexpected:true})).status,400);
   assert.equal((await call(a,'input','POST',{lease,action:{kind:'type',text:'operator input'}})).status,200);
   assert.equal(tab.text,'operator input');
   const logs=fs.readFileSync(path.join(temp,'SessionGroups',a,'Tools','audit.jsonl'),'utf8');
   assert(!logs.includes('operator input')&&!logs.includes(lease));
   const other=await call(b,'takeover','POST',{});
   assert.equal(other.status,200);assert.notEqual(tab,tabs.get(b));
   const access=store.getPluginAccess(a);store.setPluginAccess(a,'WebAccess',false,access.revision);
   assert.equal((await call(a,'frame')).status,403);
   assert.equal((await call(a,'input','POST',{lease,action:{kind:'type',text:'blocked'}})).status,403);
   assert.equal((await call(a,'return','POST',{lease})).status,200);
   const again=store.getPluginAccess(a);store.setPluginAccess(a,'WebAccess',true,again.revision);
   assert.equal((await call(a,'input','POST',{lease,action:{kind:'type',text:'stale'}})).status,409);
   const snap=await webTools.prepare(a,'web_browser_snapshot',{});
   assert.equal((await webTools.execute(a,snap.ticketId,true)).result.structuredContent.text,'operator input');
   assert.equal((await call(b,'close','POST',{lease:other.body.lease})).status,200);assert(!tabs.has(b));
   assert(tabs.has(a));assert.equal(tab,tabs.get(a));
   assert.equal((await call('00000000-0000-0000-0000-000000000000','status')).status,404);
 }finally{
   await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
   fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
 assert.equal(tabs.size,0);
});
