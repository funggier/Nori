import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});

test('The exact-mutation fence permits changed arguments for an independent resource', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-loop-changed-args-'));
 const first=path.join(root,'first.txt'),second=path.join(root,'second.txt');
 const phases=[],writes=[],actionInputs=[];
 const analysis={interpretation:'Understand the request',goal:'Write two independent fixture files',context:'Use exact requested paths',uncertainty:'The first write may have partially completed',approach:'Do not repeat the first resource; proceed only on an independent resource',continuation:false};
 const backend={
  base:'mock://agent-loop-changed-args',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'The first write remains uncertain; the independent second resource was written',nextSteps:['Reconcile the first file'],userQuotes:[]});
   }
   phases.push('action');
   actionInputs.push({messagesBytes:Buffer.byteLength(JSON.stringify(options.messages)),toolsBytes:Buffer.byteLength(JSON.stringify(options.tools)),messageCount:options.messages.length,toolCount:options.tools.length});
   const count=options.messages.filter(message=>message.role==='tool').length;
   if(count===0)return tool('nori_find_plugins',{query:'LocalComputer'});
   if(count===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
   if(count===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'write_file'});
   if(count===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:first,content:'first payload'}});
   if(count===4)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:second,content:'second payload'}});
   return {content:'The independent resource was handled without replaying the uncertain first write.',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){return [{name:'write_file',description:'Write a file',inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},metadata:{family:'filesystem',safety:'filesystem-write'}}];},
  async invokeLocalComputer(name,args){
   assert.equal(name,'write_file');
   writes.push(args.path);
   if(args.path===first)return {isError:true,content:[{type:'text',text:'First write outcome unknown'}]};
   return {isError:false,content:[{type:'text',text:'Second file written'}]};
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Agent changed args fixture');
 const session=app.store.createSession(group.id,'First','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await fetch(base+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({requestId,content:'Write both independent files; never repeat an uncertain write',model:'mock',useTools:true})
 });
 assert.equal(response.status,200);
 const output=await response.text();
 const results=[...output.matchAll(/event: tool_result\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 const roundTimings=[...output.matchAll(/event: model_round_timing\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 assert.ok(roundTimings.length>0,'Each Agent model generation should publish a measured round duration');
 assert.ok(roundTimings.every(item=>Number.isSafeInteger(item.round)&&item.round>0&&Number.isSafeInteger(item.durationMs)&&item.durationMs>=0));
 const assistant=app.store.messages(group.id,session.id).findLast(message=>message.role==='assistant');
 assert.ok(Number.isSafeInteger(assistant?.durationMs)&&assistant.durationMs>=0,'Assistant message should persist total turn duration');
 assert.ok(Array.isArray(assistant.modelRoundTimings)&&assistant.modelRoundTimings.length>0);
 const observed=assistant.modelRoundTimings.flatMap(round=>round.inputAttempts??[]);
 assert.equal(observed.length,actionInputs.length);
 for(const [i,input] of observed.entries()){
  assert.equal(input.measurement,'core_json_utf8');
  for(const key of ['messagesBytes','toolsBytes','messageCount','toolCount'])assert.equal(input[key],actionInputs[i][key],key);
  assert.equal(Object.values(input.byRole).reduce((sum,item)=>sum+item.count,0),input.messageCount);
  assert.equal(Object.values(input.byRole).reduce((sum,item)=>sum+item.bytes,0)+2+Math.max(0,input.messageCount-1),input.messagesBytes);
 }
 assert.equal(JSON.stringify(observed).includes('first payload'),false);
 assert.equal(JSON.stringify(observed).includes(first),false);
 assert.deepEqual(writes,[first,second]);
 assert.equal(results.filter(item=>item.status==='tool_error').length,1);
 assert.equal(results.filter(item=>item.status==='success').length,1);
 assert.equal(results.filter(item=>item.status==='blocked').length,0);
 assert.doesNotMatch(output,/repeated_blocked_effect/);
 assert.equal((await app.memory.lifecycleView(group.id)).unresolved.length,1,'The first uncertain file remains fenced');
 assert.deepEqual(phases,['analysis','action','action','action','action','action','action','action','consolidation']);
});
