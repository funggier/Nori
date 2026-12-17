import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createWorkspaceKnowledge} from '../src/core/workspace-knowledge.js';
import {createGroupContinuityRefiner} from '../src/core/group-continuity.js';
const source={userId:'u1',sessionId:'s1',userExcerpt:'Portable relocation requires a successful test.'};
const candidate={source:0,role:'user',category:'procedure',title:'Portable relocation test',insight:'Test portable relocation before release.',conditions:'Same target platform',quote:'Portable relocation requires a successful test.'};
test('Evidence assessments bind exact independent terminal observations, preserve conflict and never mark hypotheses verified',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-knowledge-assess-')),store=createStore(root),gid=store.createGroup('A').id,other=store.createGroup('B').id,sid=store.createSession(gid).id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const repo=path.join(root,'private-repo'),started='2026-12-17T01:00:00.000Z',finished='2026-12-17T01:01:00.000Z';
 const action=(tool,data,args={},actionId=crypto.randomUUID())=>knowledge.observe(gid,{sessionId:sid,pluginId:'LocalComputer',args,execution:{toolName:tool,success:true,actionId,result:{content:[{type:'text',text:JSON.stringify(data)}]}}});
 function run(n,exitCode){
  const proc='proc-123-'+n;
  assert.equal(action('run_tests',{started:true,operation:'test',project_path:repo,session:{session_id:proc,cwd:repo,started_at:started}},{project_path:repo}),true);
  assert.equal(action('read_process_events',{session:{session_id:proc,started_at:started,completed_at:finished,running:false,streams_closed:true,exit_code:exitCode}},{session_id:proc}),true);
 }
 try{
  assert.equal(knowledge.learn(gid,[candidate],[source]).added,1);
  const pool=knowledge.related(gid,[{userExcerpt:'Portable relocation test'}]);
  assert.equal(pool.length,1);
  assert.equal(knowledge.canAssess(gid,pool,[]),false);
  run(1,0);run(2,1);
  const sources=knowledge.pendingOutcomes(gid);
  const support={candidate:0,source:0,relation:'supports',quote:'"exitCode":0',reason:'Process exited zero; actual assertions not inspected.'};
  const refute={candidate:0,source:1,relation:'refutes',quote:'"exitCode":1',reason:'Another process failed; scope may differ.'};
  assert.equal(knowledge.canAssess(gid,pool,sources),true);
  assert.deepEqual(knowledge.assess(other,[support],pool,sources),{added:0,rejected:1});
  assert.deepEqual(knowledge.assess(gid,[{...support,quote:'not observed'}],pool,sources),{added:0,rejected:1});
  assert.deepEqual(knowledge.assess(gid,[support],pool,[{...sources[0],excerpt:'invented'}]),{added:0,rejected:1});
  assert.deepEqual(knowledge.assess(gid,[support,refute],pool,sources),{added:2,rejected:0});
  assert.deepEqual(knowledge.assess(gid,[support,refute],pool,sources),{added:0,rejected:0});
  const record=knowledge.search(gid,'Portable relocation')[0];
  assert.equal(record.status,'hypothesis');assert.equal(record.assessment.state,'potential_conflict');
  assert.deepEqual(record.assessment.distinctRootsByRelation,{refutes:1,supports:1});
  const sourceCandidate={...candidate,source:0,role:'tool',title:'Observed portable test process',insight:'A process exited zero',quote:'"exitCode":0'};
  assert.equal(knowledge.learn(gid,[sourceCandidate],[],sources).added,1);
  const self=knowledge.search(gid,'Observed portable test process');
  assert.equal(knowledge.assess(gid,[support],self,sources).rejected,1,'Original receipt is not independent');
  knowledge.close();knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  assert.equal(knowledge.search(gid,'Portable relocation')[0].assessment.state,'potential_conflict');
  assert.equal(knowledge.search(other,'Portable relocation').length,0);
  assert.doesNotMatch(JSON.stringify(record.assessment),/private-repo/);
 }finally{knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});
test('Eligible evidence assessment uses existing consolidation call, ordinary unrelated turns have no extra schema',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-assess-hook-')),store=createStore(root),gid=store.createGroup('A').id,sid=store.createSession(gid).id;
 const memory=createUnderstandingManager({store}),knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 let calls=0;
 knowledge.learn(gid,[candidate],[source]);
 const repo=path.join(root,'project');
 const actionId=crypto.randomUUID();
 knowledge.observe(gid,{sessionId:sid,pluginId:'LocalComputer',args:{},execution:{toolName:'git_status',success:true,actionId,result:{content:[{type:'text',text:JSON.stringify({repo_root:repo,head:'a'.repeat(40),clean:true})}]}}});
 const refiner=createGroupContinuityRefiner({store,memory,workspaceKnowledge:knowledge,modelBackend:{chat:async options=>{
  calls++;const input=JSON.parse(options.messages[1].content);
  assert.ok(options.format.properties.assessments);
  assert.equal(input.knowledgeContext.length,1);
  const i=input.toolEvidence.findIndex(x=>x.observedReceipt.includes('"kind":"git"'));
  return JSON.stringify({summary:'Reviewed relevant history',nextSteps:[],userQuotes:[],knowledge:[],synthesis:[],assessments:[{candidate:0,source:i,relation:'limits',quote:'"clean":true',reason:'Git cleanliness alone does not establish relocation success.'}]});
 }}});
 try{
  const turn={sessionId:sid,userId:'current',userExcerpt:'Portable relocation test',outcome:'success',toolActivity:true};
  assert.equal(await refiner.refine(gid,'mock',{turn,pending:[turn]}),true);
  assert.equal(calls,1);assert.equal(knowledge.search(gid,'Portable relocation')[0].assessment.state,'scope_limited');
  assert.equal((await memory.read(gid)).revision,1);
 }finally{await refiner.close();await memory.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});
