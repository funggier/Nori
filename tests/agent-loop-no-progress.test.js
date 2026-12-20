import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});

test('Repeated identical blocked mutation proposals consume model rounds without another dispatch', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-loop-repeat-'));
 const phases=[];
 let actionRounds=0,invocations=0,identicalProposals=0;
 const analysis={interpretation:'Understand the request',goal:'Commit the fixture',context:'Use the current repository',uncertainty:'The mutation may fail',approach:'Attempt once and inspect the result',continuation:false};
 const backend={
  base:'mock://agent-loop-repeat',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'Mutation outcome remains uncertain',nextSteps:['Inspect and reconcile the existing effect'],userQuotes:[]});
   }
   phases.push('action');
   actionRounds++;
   const count=options.messages.filter(message=>message.role==='tool').length;
   if(count===0)return tool('nori_find_plugins',{query:'LocalComputer'});
   if(count===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
   if(count===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_commit'});
   if(count>=3&&count<=5){
    identicalProposals++;
    return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:root,message:'Same exact mutation'}});
   }
   return {content:'The fixture model stopped after repeated proposals.',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){return [{name:'git_commit',description:'Commit fixture changes',inputSchema:{type:'object',properties:{repo_path:{type:'string'},message:{type:'string'}},required:['repo_path','message']},metadata:{family:'git',safety:'git-mutation'}}];},
  async invokeLocalComputer(){invocations++;return {isError:true,content:[{type:'text',text:'Fixture mutation outcome unknown'}]};}
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Agent loop fixture');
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
  body:JSON.stringify({requestId,content:'Commit the fixture once',model:'mock',useTools:true})
 });
 assert.equal(response.status,200);
 const output=await response.text();
 const results=[...output.matchAll(/event: tool_result\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 assert.equal(invocations,1,'The write-ahead journal must prevent a second external dispatch');
 assert.equal(identicalProposals,3,'The fixture model intentionally repeats the exact same proposal');
 assert.equal(actionRounds,6,'The exact duplicate is fenced before another model round can start');
 assert.equal(results.filter(item=>item.status==='tool_error').length,1);
 assert.equal(results.filter(item=>item.status==='blocked').length,2);
 assert.match(output,/same mutating Tool proposal was blocked again without new independent evidence/i);
 assert.match(output,/event: agent_step/);
 assert.equal((await app.memory.lifecycleView(group.id)).unresolved.length,1);
 assert.equal((await app.memory.read(group.id)).revision,1);
 assert.deepEqual(phases,['analysis','action','action','action','action','action','action','consolidation']);
});
