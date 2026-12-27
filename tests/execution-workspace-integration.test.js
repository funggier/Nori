import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const headers={'content-type':'application/json',accept:'application/json, text/event-stream'};
test('ChatGPT-MCP and local HTTP use the same scoped Workspace broker and Core evidence',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-workspace-core-'));
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableScopedSessions:true,
 toolAdapter:{async listLocalComputerTools(){throw Error('fixture connector unavailable');},async closeLocalComputer(){}}});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1'),origin='http://127.0.0.1:'+port;
  const group=app.store.createGroup('Workspace external root'),gid=group.id,main=app.store.ensureRootSession(gid),child=app.store.createSession(gid,'Native child','mock');
  app.store.activateSessionExecution(gid);app.store.updateSession(gid,main.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  app.store.setPluginAccess(gid,'LocalComputer',true,0);app.store.setPluginPermission(gid,'LocalComputer','allow',1,true);
  const call=async(name,args)=>{
   const response=await fetch(origin+'/mcp/chatgpt',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
   const result=(await response.json()).result;assert.notEqual(result.isError,true,JSON.stringify(result));return JSON.parse(result.content[0].text);
  };
  const scope={groupId:gid,sessionId:child.id,pluginId:'LocalComputer'};
  const run=async(toolName,args)=>{
   const {approval}=await call('nori_prepare_tool',{...scope,toolName,arguments:args});
   const {execution}=await call('nori_execute_tool',{...scope,ticketId:approval.ticketId,confirmed:true});
   assert.equal(execution.success,true,JSON.stringify(execution));return execution;
  };
  const write=await run('workspace_write_script',{path:'Tests/actual.py',content:'print("MCP_CORE")'});
  assert.equal(write.result.structuredContent.ownerSessionId,child.id);
  const brief=await call('nori_read_continuity',{groupId:gid,sessionId:child.id});assert.equal(brief.sessionId,child.id);assert.equal(brief.unresolvedEffects.total,0);
  const life=(await call('nori_read_lifecycle',{groupId:gid,sessionId:child.id})).lifecycle;
  assert.ok(life.recent.some(x=>x.externalActionId===write.actionId));
  const prep=await fetch(origin+'/api/groups/'+gid+'/plugins/LocalComputer/prepare',{method:'POST',headers,body:JSON.stringify({sessionId:child.id,toolName:'workspace_read_file',arguments:{path:'Tests/actual.py'}})});
  assert.equal(prep.status,200);const {approval}=await prep.json();
  const read=await fetch(origin+'/api/groups/'+gid+'/plugins/LocalComputer/execute',{method:'POST',headers,body:JSON.stringify({ticketId:approval.ticketId,confirmed:true})});
  assert.equal(read.status,200);const {execution}=await read.json();assert.equal(execution.success,true,JSON.stringify(execution));assert.equal(execution.result.structuredContent.text,'print("MCP_CORE")');
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 }
});

test('Native Subagent uses the same Workspace path, actual Node run and durable Core evidence',{skip:process.platform!=='win32'||!fs.existsSync(path.resolve('Runtime/Execution/NoriJobRunner.exe'))},async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-workspace-native-'));
 const tool=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
 const find=query=>tool('nori_find_tools',{pluginId:'LocalComputer',query});
 const use=(name,args)=>tool('nori_use_tool',{pluginId:'LocalComputer',name,arguments:args});
 let step=-1,proc=null;
 const backend={base:'mock://workspace-native',models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>32768,chat:async command=>{
  if(command.format?.properties?.interpretation)return JSON.stringify({interpretation:'Execute the concrete script',goal:'Write and run verified script',context:'Workspace owned script',uncertainty:'None',approach:'Discover tools, create script, run, verify exit and output',continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new'});
  if(command.format)return JSON.stringify({summary:'Native script verified',nextSteps:[],userQuotes:[]});
  const n=step++;
  if(n===-1)return tool('nori_read_continuity',{});
  if(n===0){assert.match(JSON.stringify(command.messages.filter(m=>m.role==='tool').at(-1)),/latestUserMessage/);return find('workspace_write_script');}
  if(n===1)return use('workspace_write_script',{path:'Scripts/native.cjs',content:'require("node:fs").writeFileSync("output.txt","NATIVE_WORKSPACE_OK");console.log("NATIVE_RUN_OK")'});
  if(n===2)return find('workspace_run_script');
  if(n===3)return use('workspace_run_script',{runtime:'node',path:'Scripts/native.cjs'});
  if(n===4){proc=JSON.stringify(command.messages).match(/proc-\d+-9\d{11}/)?.[0];assert.ok(proc,'managed process is returned to model: '+JSON.stringify(command.messages.filter(m=>m.role==='tool').slice(-3)));return find('wait_session');}
  if(n===5)return use('wait_session',{session_id:proc,timeout_seconds:3});
  if(n===6)return find('workspace_read_file');
  if(n===7)return use('workspace_read_file',{path:'output.txt'});
  return {content:'NATIVE_WORKSPACE_REPORT',tool_calls:[]};
 }};
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableScopedSessions:true,modelBackend:backend,
 toolAdapter:{async listLocalComputerTools(){throw Error('fixture connector unavailable');},async closeLocalComputer(){}}});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1'),origin='http://127.0.0.1:'+port;
  const group=app.store.createGroup('Workspace external root'),gid=group.id,main=app.store.ensureRootSession(gid),child=app.store.createSession(gid,'Native child','mock');
  app.store.activateSessionExecution(gid);
  app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel'});
  app.store.updateSession(gid,main.id,{externalIntelligenceProvider:'chatgpt-mcp'});app.store.updateSession(gid,child.id,{useTools:true});
  app.store.setPluginAccess(gid,'LocalComputer',true,0);app.store.setPluginPermission(gid,'LocalComputer','allow',1,true);
  const call=async(name,args)=>{
   const response=await fetch(origin+'/mcp/chatgpt',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
   const result=(await response.json()).result;assert.notEqual(result.isError,true,JSON.stringify(result));return JSON.parse(result.content[0].text);
  };
  const launched=await call('nori_start_subagent',{groupId:gid,sessionId:child.id,content:'Create and run a Node script in your own workspace, verify actual result.'});
  const report=await call('nori_wait_subagent',{groupId:gid,sessionId:child.id,requestId:launched.requestId});
  assert.equal(report.ticket.status,'completed',JSON.stringify({step,ticket:report.ticket,messages:report.messages}));
  assert.ok(report.messages.some(m=>m.content==='NATIVE_WORKSPACE_REPORT'),JSON.stringify(report.messages));
  const result=await app.executionWorkspace.invoke(gid,child.id,'workspace_read_file',{path:'output.txt'});assert.equal(result.text,'NATIVE_WORKSPACE_OK');
  assert.equal((await app.executionWorkspace.invoke(gid,child.id,'session_status',{session_id:proc})).exit_code,0);
  const lifecycle=(await call('nori_read_lifecycle',{groupId:gid,sessionId:child.id})).lifecycle;
  assert.ok(lifecycle.recent.some(e=>e.toolName==='workspace_run_script'||e.tool_name==='workspace_run_script'),JSON.stringify(lifecycle));
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 }
});
