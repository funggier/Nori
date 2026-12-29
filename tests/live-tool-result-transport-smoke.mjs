import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-result-transport-'));
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const fixture=path.join(root,'capture-source.txt');
const source='// bounded representative file, no private data\n'+('const item = "content"; // test\n'.repeat(1873));
fs.writeFileSync(fixture,source,'utf8');
process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS='1';
const app=createApp({dataDir:path.join(root,'Data'),enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableAutomaticMemory:false,
 modelBackend:{base:'mock://external-only',models:async()=>[],chat:async()=>{throw new Error('External test must not invoke model');}}});
let id=0;
try{
 const group=app.store.createGroup('Result transport qualification');
 app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
 const sid=app.store.createSession(group.id,'Main').id;
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);const url='http://127.0.0.1:'+app.server.address().port+'/mcp/chatgpt';
 const common={groupId:group.id,sessionId:sid,pluginId:'LocalComputer'};
 async function rpc(method,params){const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});assert.equal(r.status,200);const result=(await r.json()).result;assert.notEqual(result.isError,true,JSON.stringify(result).slice(0,1000));return result;}
 async function call(name,args={}){return rpc('tools/call',{name,arguments:args});}
 async function execute(toolName,args){const prep=JSON.parse((await call('nori_prepare_tool',{...common,toolName,arguments:args})).content[0].text).approval;const res=JSON.parse((await call('nori_execute_tool',{...common,ticketId:prep.ticketId,confirmed:true})).content[0].text).execution;assert.equal(res.success,true);return res;}
 async function pages(execution,limit){
  let n=0,offset=0,raw='',maxWire=0;const start=performance.now();
  while(offset!==null){const args={...common,actionId:execution.actionId,offset,...(limit===undefined?{}:{limit})};const r=await call('nori_read_tool_result',args);maxWire=Math.max(maxWire,Buffer.byteLength(JSON.stringify(r),'utf8'));assert.ok(maxWire<=44000);const p=JSON.parse(r.content[0].text);assert.equal(p.offset,offset);raw+=p.chunk;offset=p.nextOffset;n++;assert.ok(n<100);}
  assert.equal(sha(raw),execution.result.delivery.sha256);
  return {raw,parsed:JSON.parse(raw),pages:n,maxWire,milliseconds:Math.round(performance.now()-start)};
 }
 const catalog=await rpc('tools/list',{});
 assert.equal(catalog.tools.find(t=>t.name==='nori_read_tool_result').inputSchema.properties.limit.maximum,24000);
 const file=await execute('read_text_file',{path:fixture,max_chars:100000});assert.equal(file.result.delivery.available,true);
 const small=await pages(file,6000),wide=await pages(file,undefined);
 assert.equal(wide.raw,small.raw);assert.ok(wide.pages<small.pages);assert.equal(wide.parsed.content[0].text,source);
 const shell=await execute('command_run',{program:process.execPath,args:['-e','process.stdout.write("BEGIN"+"Z".repeat(150000)+"TAIL")'],cwd:root});
 assert.equal(shell.result.delivery.sourceOutputTruncated,true);assert.equal(shell.result.delivery.sourceOutputComplete,false);
 const tail=await pages(shell,undefined);
 assert.equal(tail.parsed.structuredContent.contract,'nori.shell-output.v1');assert.equal(tail.parsed.structuredContent.exitCode,0);assert.equal(tail.parsed.structuredContent.stdout.observedCodeUnits,150009);
 assert.equal(tail.parsed.structuredContent.stdout.truncated,true);assert.equal(tail.parsed.structuredContent.stdout.retainedCodeUnits,120000);
 assert.ok(tail.parsed.content[0].text.includes('TAIL'));
 console.log(JSON.stringify({status:'PASS',fileBytes:Buffer.byteLength(source),serializedChars:wide.raw.length,sha256:file.result.delivery.sha256,old6000:{pages:small.pages,ms:small.milliseconds,maxWire:small.maxWire},newDefault:{pages:wide.pages,ms:wide.milliseconds,maxWire:wide.maxWire},actualShell:{pages:tail.pages,observed:tail.parsed.structuredContent.stdout.observedCodeUnits,retained:tail.parsed.structuredContent.stdout.retainedCodeUnits,omitted:tail.parsed.structuredContent.stdout.omittedCodeUnits,exitCode:0,sourceOutputComplete:false}}));
 console.log('NORI_REAL_RESULT_TRANSPORT_PASS');
}finally{
 for(const k of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[k]?.close?.();
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 if(app.mcpServer?.listening)await new Promise(resolve=>app.mcpServer.close(resolve));
 fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
