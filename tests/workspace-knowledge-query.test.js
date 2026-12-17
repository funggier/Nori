import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';

const uuid=()=>crypto.randomUUID();
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
test('Workspace Knowledge query exposes scoped latest-observed versus history, type, repository and pagination',async t=>{
 const base=path.resolve('dist','knowledge-query-tests',uuid());
 fs.mkdirSync(base,{recursive:true});
 const model={models:async()=>[],activeContextWindow:async()=>8192};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:base,modelBackend:model,enableAutomaticMemory:false});
 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(base,{force:true,recursive:true,maxRetries:8,retryDelay:120});
 });
 const g=app.store.createGroup('Scoped'),other=app.store.createGroup('Other');
 const session=app.store.createSession(g.id,'Original','mock');
 const repoA=path.resolve(base,'repository-A'),repoB=path.resolve(base,'repository-B');
 const observe=(tool,data,args={})=>app.workspaceKnowledge.observe(g.id,{
  sessionId:session.id,pluginId:'LocalComputer',args,
  execution:{actionId:uuid(),toolName:tool,success:true,result:result(data)}
 });
 for(const [repo,head,clean] of [
  [repoA,'a'.repeat(40),true],[repoA,'b'.repeat(40),false],
  [repoA,'c'.repeat(40),true],[repoB,'d'.repeat(40),true]
 ])assert.equal(observe('git_status',{repo_root:repo,head,clean}),true);
 const repoIdA=app.workspaceKnowledge.list(g.id).find(x=>x.head==='c'.repeat(40)).repositoryId;
 const repoIdB=app.workspaceKnowledge.list(g.id).find(x=>x.head==='d'.repeat(40)).repositoryId;
 assert.notEqual(repoIdA,repoIdB);
 const when='2026-12-03T08:00:00.000Z',done='2026-12-03T08:00:10.000Z';
 const sessionId='proc-888-999';
 assert.equal(observe('run_tests',{started:true,operation:'test',project_path:repoA,
  session:{session_id:sessionId,started_at:when,cwd:repoA}},{project_path:repoA}),true);
 assert.equal(observe('read_process_events',{session:{session_id:sessionId,
  started_at:when,completed_at:done,running:false,streams_closed:true,exit_code:0}},
  {session_id:sessionId}),true);
 await listenFetchSafe(app.server);
 const baseUrl='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/knowledge/observations';
 const fetchJSON=async suffix=>{
  const response=await fetch(baseUrl+suffix);
  return {status:response.status,data:await response.json()};
 };
 const all=await fetchJSON('');
 assert.equal(all.status,200);assert.equal(all.data.observations.length,4);
 assert.equal(all.data.processes.length,1);
 assert.deepEqual(all.data.observations.map(x=>x.head),['d'.repeat(40),'c'.repeat(40),'b'.repeat(40),'a'.repeat(40)]);
 const latest=await fetchJSON('?view=latest');
 assert.equal(latest.status,200);assert.equal(latest.data.observations.length,2);
 assert.deepEqual(latest.data.observations.map(x=>x.head),['d'.repeat(40),'c'.repeat(40)]);
 assert.equal(latest.data.processes[0].status,'passed');
 assert.equal(latest.data.view,'latest');
 const filtered=await fetchJSON('?view=history&kind=git_status&repo='+repoIdA.slice(0,8));
 assert.equal(filtered.data.observations.length,3);assert.equal(filtered.data.processes.length,0);
 assert.equal(filtered.data.observations.every(x=>x.repositoryId===repoIdA),true);
 const testOnly=await fetchJSON('?kind=test&status=passed');
 assert.equal(testOnly.data.processes.length,1);assert.equal(testOnly.data.observations.length,0);
 const first=await fetchJSON('?kind=git_status&limit=1');
 assert.equal(first.data.observations.length,1);
 assert.equal(typeof first.data.next.git,'string');
 assert.ok(!JSON.stringify(first.data).includes('sequence'), 'Global row sequence must not leak across Groups');
 const older=await fetchJSON('?kind=git_status&limit=1&beforeGit='+first.data.next.git);
 assert.equal(older.data.observations[0].head,'c'.repeat(40));
 assert.equal((await fetchJSON('?repo=../../../secret')).status,400);
 assert.equal((await fetchJSON('?kind=made-up')).status,400);
 assert.equal((await fetchJSON('?view=latest&beforeGit=1')).status,400);
 assert.equal((await fetchJSON('?beforeGit=tampered-token')).status,400);
 const otherTokenUse=await fetch('http://127.0.0.1:'+app.server.address().port+
  '/api/groups/'+other.id+'/knowledge/observations?beforeGit='+first.data.next.git);
 assert.equal(otherTokenUse.status,400,'Cursor is scoped to originating Workspace');
 assert.equal((await fetchJSON('?limit=-30')).status,400);
 assert.equal((await fetch('http://127.0.0.1:'+app.server.address().port+
  '/api/groups/'+other.id+'/knowledge/observations').then(r=>r.json())).observations.length,0);
 assert.ok(!JSON.stringify(all.data).includes(repoA));
 assert.ok(!JSON.stringify(all.data).includes(repoB));
 const hypothesis={source:0,role:'user',category:'procedure',title:'Relocation fixture',insight:'Use portable path tests',conditions:'Test environment',quote:'Test relocation'};
 assert.equal(app.workspaceKnowledge.learn(g.id,[hypothesis],[{userId:'fixture',sessionId:session.id,userExcerpt:'Test relocation'}]).added,1);
 const learning=async(group,suffix)=>{const r=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group+'/knowledge/learning'+suffix);return {status:r.status,data:await r.json()};};
 const local=await learning(g.id,'?query=Relocation');
 assert.equal(local.status,200);assert.equal(local.data.candidates[0].status,'hypothesis');
 assert.equal(local.data.candidates[0].transfer,null);
 assert.equal((await learning(other.id,'?query=Relocation')).data.candidates.length,0);
 assert.equal((await learning(g.id,'?query=Relocation&limit=999')).status,400);
 assert.equal((await learning(g.id,'')).status,400);
 app.store.setPluginAccess(g.id,'EpiWeave',false,app.store.getPluginAccess(g.id).revision);
 assert.deepEqual((await learning(g.id,'?query=Relocation')).data,{enabled:false,candidates:[]});
 app.store.setPluginAccess(g.id,'EpiWeave',true,app.store.getPluginAccess(g.id).revision);
 app.store.deleteSession(g.id,session.id);
 assert.equal((await fetchJSON('?view=latest')).data.observations.length,2);
});
