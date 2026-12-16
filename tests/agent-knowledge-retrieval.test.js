import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const uuid=()=>crypto.randomUUID();
const tool=(name,args)=>({function:{name,arguments:args}});
const response=(calls,content='')=>({role:'assistant',content,tool_calls:calls});
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const readToolResult=value=>JSON.parse(value.content);

test('Cross-Session Chat can read older Group Knowledge and OU Work checkpoints, without replay or approval',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'nori-read-scoped-knowledge-'));
 const observed=[];
 const model={
  base:'mock://read-only',
  async models(){return[{id:'mock',name:'mock'}]},
  async chat({messages,returnMessage,tools}){
   assert.equal(returnMessage,true);
   const names=tools.map(t=>t.function.name);
   assert.ok(names.includes('nori_read_workspace_knowledge'));
   assert.ok(names.includes('nori_read_work_checkpoints'));
   const user=messages.filter(x=>x.role==='user').at(-1).content;
   const results=messages.filter(x=>x.role==='tool').map(readToolResult);
   observed.push({user,results});
   if(user.startsWith('workspace')){
    if(!results.length)return response([tool('nori_read_workspace_knowledge',
      {view:'history',kind:'git_status',limit:5})]);
    if(results.at(-1).next?.git)
      return response([tool('nori_read_workspace_knowledge',
        {view:'history',kind:'git_status',limit:5,beforeGit:results.at(-1).next.git})]);
    return response([],results.flatMap(r=>r.observations||[]).map(r=>r.head).join(','));
   }
   if(user.startsWith('other-group')){
    return results.length?response([],'Other Group observations '+results.at(-1).observations.length):
      response([tool('nori_read_workspace_knowledge',{view:'history',kind:'git_status'})]);
   }
   if(user.startsWith('disabled-knowledge')){
    return results.length?response([],results.at(-1).error||'unexpected records'):
      response([tool('nori_read_workspace_knowledge',{})]);
   }
   if(user.startsWith('invalid-filter')){
    return results.length?response([],results.at(-1).error||'unexpected data'):
      response([tool('nori_read_workspace_knowledge',{repo:'../../secrets',view:'history'})]);
   }
   if(user.startsWith('old-work')){
    const actions=[
     tool('nori_find_plugins',{query:'OngoingUnderstanding'}),
     tool('nori_read_skill',{pluginId:'OngoingUnderstanding'}),
     tool('nori_read_work_checkpoints',{})
    ];
    if(results.length<actions.length)return response([actions[results.length]]);
    return response([],results.at(-1).checkpoints.map(x=>x.claim).join('; '));
   }
   if(user.startsWith('disabled-work')){
    const actions=[
     tool('nori_find_plugins',{query:'OngoingUnderstanding'}),
     tool('nori_read_skill',{pluginId:'OngoingUnderstanding'}),
     tool('nori_read_work_checkpoints',{})
    ];
    if(results.length<actions.length)return response([actions[results.length]]);
    return response([],results.at(-1).error||'unexpected records');
   }
   throw Error('Unknown test conversation '+user);
  }
 };
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(directory,'Data'),pluginDir:path.join(root,'Plugins'),
  modelBackend:model,enableAutomaticMemory:false});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const chat=async(gid,sid,content)=>{
  const result=await fetch(base+'/api/groups/'+gid+'/sessions/'+sid+'/chat',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'mock',useTools:true,thinkMode:'off'})});
  assert.equal(result.status,200);
  const events=await result.text();
  assert.match(events,/event: done/);
  assert.doesNotMatch(events,/event: approval_required/,'Read-only Group Knowledge should need no new approval');
  return app.store.messages(gid,sid).filter(x=>x.role==='assistant').at(-1).content;
 };
 try{
  const a=app.store.createGroup('A'),b=app.store.createGroup('B');
  const older=app.store.createSession(a.id,'Original','mock');
  const newSession=app.store.createSession(a.id,'Next Session','mock');
  const sessionB=app.store.createSession(b.id,'Other Group','mock');
  const repo=path.join(directory,'secret-private-repository');
  const data=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
  for(let i=0;i<13;i++){
   const head=i.toString(16).repeat(40);
   assert.equal(app.workspaceKnowledge.observe(a.id,{sessionId:older.id,pluginId:'LocalComputer',
    execution:{actionId:uuid(),toolName:'git_status',success:true,
     result:data({repo_root:repo,head,clean:i%2===0})}}),true);
  }
  // Earlier receipt 0 is outside short bootstrap summary's last six records.
  assert.doesNotMatch(app.workspaceKnowledge.prompt(a.id),/0{40}/);
  for(let i=0;i<12;i++){
   await app.memory.saveWork(a.id,{key:'work:fixture-'+i,sequence:0,
    claim:'historic group checkpoint '+i,status:'observed',
    refs:['session:'+older.id,'fixture:'+i]});
  }
  const workBootstrap=await app.memory.bootstrap(a.id);
  assert.doesNotMatch(workBootstrap,/historic group checkpoint 0/);
  const work=await chat(a.id,newSession.id,'old-work: retrieve earlier work');
  assert.match(work,/historic group checkpoint 0/,'Older checkpoint can be queried on demand');
  assert.match(work,/historic group checkpoint 11/);
  assert.match(observed.find(x=>x.user.startsWith('old-work')&&x.results.length===3).results.at(-1).note,/Historical/);
  const history=await chat(a.id,newSession.id,'workspace: retrieve old Git entries');
  assert.match(history,/0{40}/,'Historical Git status excluded from prompt can be retrieved with cursors');
  assert.match(history,/c{40}/);
  assert.doesNotMatch(history,/secret-private-repository/,'Raw repository path should never appear in Knowledge results');
  assert.ok(observed.filter(x=>x.user.startsWith('workspace')).length>=4,'Read-only pagination is available');
  const bHistory=await chat(b.id,sessionB.id,'other-group: inspect workspace history');
  assert.match(bHistory,/Other Group observations 0/,'Other Group cannot read Group A receipts');
  assert.match(await chat(a.id,newSession.id,'invalid-filter: reject path traversal'),/Invalid Workspace Knowledge filter/);
  app.store.setPluginAccess(a.id,'EpiWeave',false,app.store.getPluginAccess(a.id).revision);
  assert.match(await chat(a.id,newSession.id,'disabled-knowledge: test permission'),/disabled or unavailable/);
  app.store.setPluginAccess(a.id,'OngoingUnderstanding',false,app.store.getPluginAccess(a.id).revision);
  assert.match(await chat(a.id,newSession.id,'disabled-work: test permission'),/disabled for this group/);
  assert.equal(app.store.listSessions(a.id).length,2,'Read tools do not create new Sessions or change group history');
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.tools.close();await app.creativeTools.close();await app.webTools.close();
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(directory,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 }
});
