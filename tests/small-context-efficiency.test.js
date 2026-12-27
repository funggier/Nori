import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {DISCOVERY_TOOLS} from '../src/core/agent.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const shortAnalysis={interpretation:'Create a file using Workspace tools',goal:'Discover and use Workspace tools',context:'Fresh scoped Session',uncertainty:'None',approach:'Inspect exact schema, use tool, inspect result',continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new'};
test('8K native Core keeps callable schemas and bounds initial prompt and exact tool lookup',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-context-budget-'));
 const captured=[];let step=0;
 const backend={base:'mock://compact-core',models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>8192,chat:async command=>{
  if(command.format?.properties?.interpretation)return JSON.stringify(shortAnalysis);
  if(command.format)return JSON.stringify({summary:'Discovery complete',nextSteps:[],userQuotes:[]});
  captured.push({messages:command.messages,tools:command.tools||[]});
  const i=step++;
  if(i===0)return {content:'',tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'workspace_write_script'}}}]};
  if(i===1)return {content:'',tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'workspace_read_file'}}}]};
  return {content:'Inspected actual schemas.',tool_calls:[]};
 }};
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableScopedSessions:true,enableChatGPTMcp:false,modelBackend:backend,toolAdapter:{async listLocalComputerTools(){throw Error('connector unavailable in fixture');},async closeLocalComputer(){}}});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const g=app.store.createGroup('8K Core'),gid=g.id,main=app.store.ensureRootSession(gid);
  app.store.activateSessionExecution(gid);
  app.store.updateSession(gid,main.id,{model:'mock',contextWindow:8192,useTools:true,thinkMode:'off'});
  app.store.setPluginAccess(gid,'LocalComputer',true,0);app.store.setPluginPermission(gid,'LocalComputer','allow',1,true);
  const response=await fetch('http://127.0.0.1:'+port+'/api/groups/'+gid+'/sessions/'+main.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Inspect the exact schema to create and read a workspace script. Do not write files.',model:'mock',useTools:true,thinkMode:'off',maxTokens:600})});
  assert.equal(response.status,200);await response.text();
  assert.ok(captured.length>=3,'tool discovery must execute');
  const first=captured[0];
  console.log('COMPACT_CORE_INPUT_BYTES',bytes(first.messages),bytes(first.tools));
  assert.ok(bytes(first.messages)+bytes(first.tools)<=20500,'8K initial payload should fit substantially below previous 39KB: actual '+(bytes(first.messages)+bytes(first.tools)));
  const names=first.tools.map(t=>t.function.name);
  for(const t of DISCOVERY_TOOLS.filter(t=>!['nori_plan_work','nori_checkpoint_work_stage','nori_reopen_work_stage'].includes(t.function.name))){
   const actual=first.tools.find(x=>x.function.name===t.function.name);
   assert.ok(actual,'missing '+t.function.name);
   const strip=x=>JSON.parse(JSON.stringify(x,(k,v)=>k==='description'?undefined:v));
   assert.deepEqual(strip(actual.function.parameters),strip(t.function.parameters),'schema semantics '+t.function.name);
  }
  for(const name of ['nori_create_subagent','nori_start_subagent','nori_wait_subagent','nori_continue_execution','nori_change_strategy','nori_publish_attachment'])assert.ok(names.includes(name),name);
  const firstResult=JSON.parse(captured[1].messages.findLast(m=>m.role==='tool').content);
  assert.ok(firstResult.tools.some(t=>t.name==='workspace_write_script'&&t.inputSchema.required.includes('content')));
  assert.ok(!firstResult.localCatalog?.groups,'exact lookup must not auto-embed full catalog on 8K');
  assert.ok(bytes(firstResult)<=5000,'exact tool lookup should be compact: '+bytes(firstResult));
  const secondResult=JSON.parse(captured[2].messages.findLast(m=>m.role==='tool').content);
  assert.ok(secondResult.tools.some(t=>t.name==='workspace_read_file'&&t.inputSchema.required.includes('path')));
 }finally{
  if(app.server.listening)await new Promise(r=>app.server.close(r));
  await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 }
});
