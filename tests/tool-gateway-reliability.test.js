import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
import {inspectToolOutcome} from '../src/core/tool-outcome.js';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const metadata=(name,safety='application-change')=>({name,description:name,inputSchema:{type:'object'},metadata:{family:'fixture',safety}});
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-gateway-outcome-'));
 const store=createStore(path.join(root,'Data')),group=store.createGroup('One'),other=store.createGroup('Two');
 const sid=store.createSession(group.id,'Work').id,sibling=store.createSession(group.id,'Sibling').id,otherSid=store.createSession(other.id,'Work').id;
 for(const g of [group,other])for(const p of ['LocalComputer','CreativeApps']){
   const rev=store.getPluginAccess(g.id).revision;
   store.setPluginAccess(g.id,p,true,rev);store.setPluginPermission(g.id,p,'allow',rev+1,true);
 }
 const relay={isError:false,structuredContent:{status:'error',error:'Script failed after possible mutations'},content:[{type:'text',text:'Script failed'}]};
 const huge={isError:false,content:[{type:'text',text:JSON.stringify({capture:'a'.repeat(180000)})}]};
 const local=createToolBroker({pluginDir:'Plugins',store,adapter:{listLocalComputerTools:async()=>[metadata('browser_screenshot','read-only')],invokeLocalComputer:async()=>huge}});
 const creative=createCreativeToolBroker({pluginDir:'Plugins',store,adapter:{listCreativeAppsTools:async()=>[metadata('vgate_provider_invoke'),metadata('blender__execute_blender_code'),metadata('blender__inspect_scene')],invokeCreativeApps:async(name,args)=>name==='blender__inspect_scene'?{isError:false,structuredContent:{status:'ok',scene:'empty'},content:[{type:'text',text:'OK'}]}:relay}});
 t.after(async()=>{await local.close();await creative.close();fs.rmSync(root,{recursive:true,force:true});});
 return {store,group,other,sid,sibling,otherSid,local,creative,huge,relay};
}
test('Real observed VGate error shape is a tool operation failure, not a success or verified no-effect',async t=>{
 const f=await fixture(t);
 for(const [name,args] of [['vgate_provider_invoke',{toolName:'blender__execute_blender_code',args:{}}],['blender__execute_blender_code',{}]]){
  const ticket=await f.creative.prepare(f.group.id,name,args,{sessionId:f.sid});
  const execution=await f.creative.execute(f.group.id,ticket.ticketId,false);
  assert.equal(execution.success,false);
  assert.equal(execution.result.isError,true);
  assert.equal(execution.result.structuredContent.status,'error');
  const {outcome}=inspectToolOutcome({pluginId:'CreativeApps',toolName:name,execution});
  assert.equal(outcome.reasonCode,'DOWNSTREAM_REPORTED_ERROR');assert.equal(outcome.journalState,'uncertain');
  assert.equal(outcome.effectState,'unknown','script could have partially mutated before failure');
 }
 const ticket=await f.creative.prepare(f.group.id,'blender__inspect_scene',{}, {sessionId:f.sid});
 assert.equal((await f.creative.execute(f.group.id,ticket.ticketId,false)).success,true);
});
test('Large broker results are bounded parseable deliveries with exact scoped paging and digest; no replay',async t=>{
 const f=await fixture(t),ticket=await f.local.prepare(f.group.id,'browser_screenshot',{}, {sessionId:f.sid});
 const execution=await f.local.execute(f.group.id,ticket.ticketId,false);
 assert.equal(execution.success,true);
 const delivery=execution.result.delivery;
 assert.equal(delivery.contract,'nori.tool-result-page.v1');assert.equal(delivery.truncated,true);
 assert.ok(JSON.stringify(execution).length<100000);
 assert.equal(delivery.available,true);
 assert.equal(delivery.actionId,execution.actionId);
 let got='',offset=0;
 while(offset!==null){
  const page=f.local.readResult(f.group.id,f.sid,execution.actionId,{offset,limit:6000});
  assert.ok(page.chunk.length<=6000);got+=page.chunk;offset=page.nextOffset;
 }
 assert.deepEqual(JSON.parse(got),f.huge);
 assert.throws(()=>f.local.readResult(f.group.id,f.sibling,execution.actionId,{}),e=>e.status===404);
 assert.throws(()=>f.local.readResult(f.other.id,f.otherSid,execution.actionId,{}),e=>e.status===404);
 const rev=f.store.getPluginAccess(f.group.id).revision;f.store.setPluginPermission(f.group.id,'LocalComputer','ask',rev,false);
 assert.throws(()=>f.local.readResult(f.group.id,f.sid,execution.actionId,{}),e=>e.status===403);
});
test('Oversized argument preflight identifies exact cap and proves no dispatch',async t=>{
 const f=await fixture(t);
 for(const [broker,name] of [[f.local,'browser_screenshot'],[f.creative,'vgate_provider_invoke']]){
  await assert.rejects(()=>broker.prepare(f.group.id,name,{data:'x'.repeat(31000)},{sessionId:f.sid}),e=>e.status===413&&e.code==='TOOL_ARGUMENT_LIMIT'&&e.argumentBudget?.limit===30000&&e.argumentBudget?.dispatched===false&&e.argumentBudget.characters>30000);
 }
});

test('External MCP pages oversized actual result without replay and exposes pre-dispatch busy/size errors',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-gateway-mcp-'));
 let calls=0,releaseStarted;
 const gate=new Promise(resolve=>{releaseStarted=resolve});
 let started;const entered=new Promise(resolve=>{started=resolve});
 const huge={isError:false,content:[{type:'text',text:JSON.stringify({capture:'b'.repeat(165000)})}]};
 const app=createApp({dataDir:path.join(root,'Data'),enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableAutomaticMemory:false,
  toolAdapter:{listLocalComputerTools:async()=>[metadata('browser_screenshot','read-only')],invokeLocalComputer:async()=>{calls++;if(calls===1){started();await gate;}return huge;}},
  modelBackend:{base:'mock://no-model',models:async()=>[],chat:async()=>{throw new Error('External tool must not invoke native model');}}});
 t.after(async()=>{releaseStarted();if(app.server.listening)await new Promise(done=>app.server.close(done));if(app.mcpServer?.listening)await new Promise(done=>app.mcpServer.close(done));for(const k of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[k]?.close?.();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 const group=app.store.createGroup('Gateway');app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
 const sid=app.store.createSession(group.id,'Work').id;app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const common={groupId:group.id,sessionId:sid,pluginId:'LocalComputer'};
 async function call(name,args){const r=await fetch(base+'/mcp/chatgpt',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});assert.equal(r.status,200);return (await r.json()).result;}
 async function prep(args){return JSON.parse((await call('nori_prepare_tool',{...common,toolName:'browser_screenshot',arguments:args})).content[0].text).approval;}
 const rejected=await call('nori_prepare_tool',{...common,toolName:'browser_screenshot',arguments:{data:'x'.repeat(31000)}});
 assert.equal(rejected.isError,true);assert.equal(rejected.structuredContent.code,'TOOL_ARGUMENT_LIMIT');assert.equal(rejected.structuredContent.dispatched,false);
 const a=await prep({}),b=await prep({});
 const work=call('nori_execute_tool',{...common,ticketId:a.ticketId,confirmed:false});
 await entered;
 try{
  const busy=await call('nori_execute_tool',{...common,ticketId:b.ticketId,confirmed:false});
  assert.equal(busy.isError,true);assert.equal(busy.structuredContent.code,'GROUP_BUSY');assert.equal(busy.structuredContent.ticketRetained,true);assert.equal(calls,1);
 }finally{releaseStarted();}
 const result=await work;assert.ok(result.content[0].text.length<100000);const e=JSON.parse(result.content[0].text).execution;
  let raw='',offset=0,pages=0;while(offset!==null){const r=await call('nori_read_tool_result',{...common,actionId:e.actionId,offset});assert.notEqual(r.isError,true);assert.ok(Buffer.byteLength(JSON.stringify(r),'utf8')<=44000);const p=JSON.parse(r.content[0].text);raw+=p.chunk;offset=p.nextOffset;pages++;}
 assert.ok(pages<=8,'default external pages must reduce actual HTTP round trips');
 assert.deepEqual(JSON.parse(raw),huge);assert.equal(calls,1,'paging does not dispatch again');
 const second=await call('nori_execute_tool',{...common,ticketId:b.ticketId,confirmed:false});assert.notEqual(second.isError,true);assert.equal(calls,2);
});

test('Native model sees result reader only after it needs one; pages actual cache without dispatch',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-gateway-native-'));
 const huge={isError:false,content:[{type:'text',text:'first page marker '+ 'z'.repeat(160000)}]};
 let calls=0,step=0,observed=false,initialLight=false,globalAction;
 const backend={base:'mock://gateway-native',models:async()=>[{id:'fixture',name:'Fixture'}],chat:async({messages,tools})=>{
  const names=(tools??[]).map(x=>x.function?.name);
  const last=messages.findLast(x=>x.role==='tool');
  switch(step++){
   case 0:initialLight=!names.includes('nori_read_tool_result');return{content:'',tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'browser_screenshot'}}}]};
   case 1:return{content:'',tool_calls:[{function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'browser_screenshot',arguments:{}}}}]};
      case 2:{const r=JSON.parse(last.content);assert.equal(r.resultDelivery.available,true);assert.ok(names.includes('nori_read_tool_result'));globalAction=r.actionId;return{content:'',tool_calls:[{function:{name:'nori_read_tool_result',arguments:{pluginId:'LocalComputer',actionId:r.actionId,offset:0,limit:24000}}}]};}
   case 3:{const r=JSON.parse(last.content);assert.match(r.error,/Native model page limit/);return{content:'',tool_calls:[{function:{name:'nori_read_tool_result',arguments:{pluginId:'LocalComputer',actionId:globalAction,offset:0,limit:128}}}]};}
   default:{const page=JSON.parse(last.content);observed=page.chunk.includes('first page marker');return{content:'Observed first page marker.',tool_calls:[]};}
  }
 }};
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,enableUnderstandingLifecycle:false,enableAutomaticMemory:false,
 toolAdapter:{listLocalComputerTools:async()=>[metadata('browser_screenshot','read-only')],invokeLocalComputer:async()=>{calls++;return huge;}}});
 t.after(async()=>{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const k of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[k]?.close?.();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 const group=app.store.createGroup('Native gateway'),session=app.store.createSession(group.id,'Work','fixture');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);
 const r=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Inspect actual fixture result using browser screenshot and read first page.',model:'fixture',useTools:true})});
 assert.equal(r.status,200);const body=await r.text();assert.match(body,/event: done/);assert.equal(calls,1);assert.equal(initialLight,true);assert.equal(observed,true);
});
