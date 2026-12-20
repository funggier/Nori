import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});

test('New read-only evidence resets the exact blocked-mutation fence without replaying an uncertain effect', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-loop-progress-'));
 const phases=[];
 let actionRounds=0,commits=0,reads=0,identicalProposals=0;
 const analysis={interpretation:'Understand the request',goal:'Commit the fixture safely',context:'Use current repository state',uncertainty:'The first mutation may have taken effect',approach:'Inspect independently before deciding',continuation:false};
 const backend={
  base:'mock://agent-loop-progress',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'Uncertain mutation retained; independent read evidence recorded',nextSteps:['Reconcile the original effect'],userQuotes:[]});
   }
   phases.push('action');
   actionRounds++;
   const count=options.messages.filter(message=>message.role==='tool').length;
   if(count===0)return tool('nori_find_plugins',{query:'LocalComputer'});
   if(count===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
   if(count===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:''});
   if(count===3||count===4||count===6){
    identicalProposals++;
    return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:root,message:'Same exact mutation'}});
   }
   if(count===5)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'list_directory',arguments:{path:root}});
   return {content:'The independent observation was recorded; the unresolved mutation was not replayed.',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){return [
   {name:'git_commit',description:'Commit fixture changes',inputSchema:{type:'object',properties:{repo_path:{type:'string'},message:{type:'string'}},required:['repo_path','message']},metadata:{family:'git',safety:'git-mutation'}},
   {name:'list_directory',description:'List a directory',inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},metadata:{family:'filesystem',safety:'read'}}
  ];},
  async invokeLocalComputer(name){
   if(name==='git_commit'){commits++;return {isError:true,content:[{type:'text',text:'Fixture mutation outcome unknown'}]};}
   if(name==='list_directory'){reads++;return {isError:false,content:[{type:'text',text:'Independent directory observation'}]};}
   throw new Error('Unexpected tool '+name);
  }
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Agent progress fixture');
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
  body:JSON.stringify({requestId,content:'Commit the fixture, inspect the outcome, and do not duplicate uncertain effects',model:'mock',useTools:true})
 });
 assert.equal(response.status,200);
 const output=await response.text();
 const results=[...output.matchAll(/event: tool_result\s+data: (.+)/g)].map(match=>JSON.parse(match[1]));
 assert.equal(commits,1,'The uncertain mutation must never be dispatched twice');
 assert.equal(reads,1,'The agent may obtain independent read-only evidence');
 assert.equal(identicalProposals,3);
 assert.equal(actionRounds,8,'New read-only evidence permits reconsideration of the same proposal, but the journal still blocks its dispatch');
 assert.equal(results.filter(item=>item.status==='tool_error').length,1);
 assert.equal(results.filter(item=>item.status==='blocked').length,2);
 assert.doesNotMatch(output,/same mutating Tool proposal was blocked again without new independent evidence/i);
 assert.equal((await app.memory.lifecycleView(group.id)).unresolved.length,1);
 assert.deepEqual(phases,['analysis','action','action','action','action','action','action','action','action','consolidation']);
});
