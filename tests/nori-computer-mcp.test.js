import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('external ChatGPT-MCP browser proposal is blocked without uncertain effect across human takeover/return',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-computer-mcp-'));
 const tabs=new Map(),calls=[];
 const browser={
  async open(g,url){const tab={url};tabs.set(g,tab);return tab},
  async click(g,selector){calls.push(selector);return tabs.get(g)},
  async snapshot(g){return tabs.get(g)},
  async operatorStart(g){if(!tabs.has(g))tabs.set(g,{url:'about:blank'});return {open:true}},
  async operatorStatus(g){return{open:tabs.has(g)}},
  async close(g){tabs.delete(g)},async closeAll(){tabs.clear()}
 };
 const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:{base:'mock://',async models(){return[]},async chat(){return'ok'}},
  enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableScopedSessions:true,webBrowserAdapter:browser});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1'),origin='http://127.0.0.1:'+port;
  const group=app.store.createGroup('Web external root'),gid=group.id,root=app.store.ensureRootSession(gid);
  app.store.activateSessionExecution(gid);app.store.updateSession(gid,root.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  app.store.setPluginAccess(gid,'WebAccess',true,0);app.store.setPluginPermission(gid,'WebAccess','allow',1,true);
  const rpc=async(name,args)=>{
   const response=await fetch(origin+'/mcp/chatgpt',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:name==='tools/list'?name:'tools/call',params:name==='tools/list'?{}:{name,arguments:args}})});
   return (await response.json()).result;
  };
  const call=async(name,args)=>{const result=await rpc(name,args);assert.notEqual(result.isError,true,JSON.stringify(result));return JSON.parse(result.content[0].text)};
  const scope={groupId:gid,sessionId:root.id,pluginId:'WebAccess'};
  const prep=async(name,args)=>(await call('nori_prepare_tool',{...scope,toolName:name,arguments:args})).approval;
  const run=async approval=>(await call('nori_execute_tool',{...scope,ticketId:approval.ticketId,confirmed:true})).execution;
  assert.equal((await run(await prep('web_browser_open',{url:'https://example.com/'}))).success,true);
  const stale=await prep('web_browser_click',{selector:'#old'});
  const takeover=await app.webTools.computer.takeover(gid);
  const blocked=await run(stale);
  assert.equal(blocked.success,false);assert.equal(blocked.outcome.journalState,'blocked');assert.equal(blocked.outcome.effectState,'none');
  assert.equal(calls.length,0);
  const denied=await rpc('nori_prepare_tool',{...scope,toolName:'web_browser_snapshot',arguments:{}});
  assert.equal(denied.isError,true);
  const toolList=await rpc('tools/list');
  assert.ok(!toolList.tools.some(t=>/operator|takeover|computer_frame/i.test(t.name)));
  await app.webTools.computer.release(gid,takeover.lease);
  const active=await prep('web_browser_click',{selector:'#new'});
  assert.equal((await run(active)).success,true);
  assert.deepEqual(calls,['#new']);
  const continuity=await call('nori_read_continuity',{groupId:gid,sessionId:root.id});assert.equal(continuity.unresolvedEffects.total,0);
  const lifecycle=(await call('nori_read_lifecycle',{groupId:gid,sessionId:root.id})).lifecycle;
  assert.ok(lifecycle.recent.some(e=>e.externalActionId===blocked.actionId));
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 }
});
