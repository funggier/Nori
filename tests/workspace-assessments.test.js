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

test('Scoped assessed hypotheses transfer through real EpiWeave broker with approval, dedupe and conflict revision',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-transfer-')),store=createStore(root),gid=store.createGroup('Origin').id,other=store.createGroup('Other').id,sid=store.createSession(gid).id;
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const {createEpiWeaveToolBroker}=await import('../src/core/epiweave-tools.js');
 const broker=createEpiWeaveToolBroker({pluginDir:path.resolve('Plugins'),store,workspaceKnowledge:knowledge});
 const name='epiweave_transfer_workspace_hypothesis';
 const args=v=>({candidateId:v.candidateId,revision:v.revision});
 const call=async(g,n,a)=>{const t=await broker.prepare(g,n,a);return broker.execute(g,t.ticketId,true);};
 try{
  store.setPluginAccess(gid,'EpiWeave',true,0);
  store.setPluginPermission(gid,'EpiWeave','ask',store.getPluginAccess(gid).revision);
  store.setPluginAccess(other,'EpiWeave',true,0);
  knowledge.learn(gid,[candidate],[source]);
  const pool=knowledge.related(gid,[{userExcerpt:'Portable relocation test'}]);
  assert.equal(knowledge.transfer(gid,pool[0].id),null);
  const repo=path.join(root,'private-repo');
  const observe=head=>knowledge.observe(gid,{sessionId:sid,pluginId:'LocalComputer',args:{},execution:{toolName:'git_status',success:true,actionId:crypto.randomUUID(),result:{content:[{type:'text',text:JSON.stringify({repo_root:repo,head:head.repeat(40),clean:true})}]}}});
  observe('a');
  let sources=knowledge.pendingOutcomes(gid);
  assert.equal(knowledge.assess(gid,[{candidate:0,source:0,relation:'supports',quote:'"clean":true',reason:'Provisional interpretation only.'}],pool,sources).added,1);
  const v=knowledge.search(gid,'Portable relocation')[0].transfer;
  assert.ok(v?.revision);
  assert.equal(knowledge.transfer(other,v.candidateId),null);
  assert.ok((await broker.tools(gid,'transfer')).some(t=>t.name===name));
  await assert.rejects(()=>broker.prepare(other,name,args(v)),e=>e.status===409);
  await assert.rejects(()=>broker.prepare(gid,name,{...args(v),insight:'forged'}),e=>e.status===400);
  const t=await broker.prepare(gid,name,args(v),{sessionId:sid});
  assert.equal(t.requiresConfirmation,true);
  assert.equal(t.arguments.insight,candidate.insight);
  await assert.rejects(()=>broker.execute(gid,t.ticketId,false),e=>e.status===403);
  const first=await broker.execute(gid,t.ticketId,true);
  assert.equal(first.success,true);
  const claim=first.result.structuredContent.result[0];
  assert.equal(claim.verification,'hypothesis');
  const duplicate=await call(gid,name,args(v));
  assert.equal(duplicate.result.structuredContent.result[0].duplicate,true);
  const stale=await broker.prepare(gid,name,args(v));
  observe('b');sources=knowledge.pendingOutcomes(gid);
  assert.equal(knowledge.assess(gid,[{candidate:0,source:1,relation:'refutes',quote:'"clean":true',reason:'Possible conflict in scope.'}],pool,sources).added,1);
  await assert.rejects(()=>broker.execute(gid,stale.ticketId,true),e=>e.status===409);
  const newer=knowledge.search(gid,'Portable relocation')[0].transfer;
  assert.notEqual(newer.revision,v.revision);
  // Read-side review must not silently reuse a globally shared stale hypothesis.
  const staleClaim=await call(other,'epiweave_claim',{id:claim.id});
  assert.equal(staleClaim.result.structuredContent.result.workspaceReview.state,'review_required');
  assert.equal(staleClaim.result.structuredContent.result.verification,'hypothesis','The historical global claim is not rewritten without a transfer');
  assert.doesNotMatch(JSON.stringify(staleClaim.result.structuredContent.result.workspaceReview),/private-repo|Possible conflict in scope/);
  const found=await call(other,'epiweave_search',{query:'workspace-hypothesis:'+v.candidateId});
  assert.equal(found.result.structuredContent.result.find(c=>c.id===claim.id).workspaceReview.state,'review_required');
  const second=await call(gid,name,args(newer));
  assert.equal(second.success,true);
  assert.equal(second.result.structuredContent.result[0].verification,'disputed');
  const history=await call(other,'epiweave_history',{entity:{name:'workspace-hypothesis:'+v.candidateId,kind:'workspace-hypothesis'}});
  const claims=history.result.structuredContent.result.claims;
  assert.equal(claims.length,2);
  assert.equal(claims.find(c=>c.id===claim.id).superseded,true);
  assert.equal(claims.find(c=>!c.superseded).verification,'disputed');
  assert.equal(claims.find(c=>!c.superseded).workspaceReview.state,'current');
  assert.doesNotMatch(JSON.stringify(claims),/private-repo|Provisional interpretation only/);
  assert.equal(knowledge.search(gid,'Portable relocation')[0].status,'hypothesis');
  const statsBefore=await call(other,'epiweave_stats',{});
  store.deleteGroup(gid);
  const unavailable=await call(other,'epiweave_claim',{id:claims.find(c=>!c.superseded).id});
  assert.equal(unavailable.result.structuredContent.result.workspaceReview.state,'source_unavailable');
  const statsAfter=await call(other,'epiweave_stats',{});
  assert.deepEqual(statsAfter.result.structuredContent.result.counts,statsBefore.result.structuredContent.result.counts);
 }finally{await broker.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});
test('A later parent conflict reaches descendants and expires a prepared global transfer',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-lineage-conflict-'));
 const store=createStore(root),gid=store.createGroup('Origin').id,other=store.createGroup('Other').id,sid=store.createSession(gid).id;
 let knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 const {createEpiWeaveToolBroker}=await import('../src/core/epiweave-tools.js');
 const broker=createEpiWeaveToolBroker({pluginDir:path.resolve('Plugins'),store,workspaceKnowledge:knowledge});
 const transferTool='epiweave_transfer_workspace_hypothesis';
 function derive(parent,title,insight){
  assert.equal(knowledge.synthesize(gid,[{method:'deduction',parents:[0],category:'procedure',title,insight,
   conditions:'Portable Windows package',test:'Verify the manifest after relocating the package'}],[parent]).added,1);
  return knowledge.search(gid,title).find(x=>x.title===title);
 }
 const observe=(head,clean)=>knowledge.observe(gid,{sessionId:sid,pluginId:'LocalComputer',args:{},
  execution:{toolName:'git_status',success:true,actionId:crypto.randomUUID(),result:{content:[
   {type:'text',text:JSON.stringify({repo_root:path.join(root,'repo'),head:head.repeat(40),clean})}
  ]}}});
 async function transfer(preview){
  const approval=await broker.prepare(gid,transferTool,{candidateId:preview.candidateId,revision:preview.revision});
  return broker.execute(gid,approval.ticketId,true);
 }
 try{
  store.setPluginAccess(gid,'EpiWeave',true,0);
  store.setPluginAccess(other,'EpiWeave',true,0);
  knowledge.learn(gid,[candidate],[source]);
  const parent=knowledge.search(gid,'Portable relocation test')[0];
  const child=derive(parent,'Portable manifest check','Compare the manifest after moving a release package.');
  const grandchild=derive(child,'Portable runtime verification','Compare the runtime inventory with that manifest.');
  assert.equal(observe('a',true),true);
  const [support]=knowledge.pendingOutcomes(gid);
  assert.equal(knowledge.assess(gid,[{candidate:0,source:0,relation:'supports',quote:'"clean":true',
   reason:'Provisional manifest support.'}],[child],[support]).added,1);
  const original=knowledge.transfer(gid,child.id);
  assert.ok(original);
  const published=await transfer(original);
  assert.equal(published.result.structuredContent.result[0].verification,'hypothesis');
  const stale=await broker.prepare(gid,transferTool,{candidateId:child.id,revision:original.revision});
  assert.equal(observe('b',false),true);
  const refute=knowledge.pendingOutcomes(gid).find(x=>x.excerpt.includes('"clean":false'));
  assert.equal(knowledge.assess(gid,[{candidate:0,source:0,relation:'refutes',quote:'"clean":false',
   reason:'The new fixture questions the original scope.'}],[parent],[refute]).added,1);

  const updated=knowledge.search(gid,child.title).find(x=>x.id===child.id);
  assert.equal(updated.assessment.state,'potential_conflict');
  assert.deepEqual(updated.assessment.distinctRootsByRelation,{supports:1});
  assert.deepEqual(updated.assessment.inheritedConflicts.map(row=>({...row})),[{candidateId:parent.id,title:parent.title,refutingRoots:1}]);
  assert.notEqual(updated.transfer.revision,original.revision);
  await assert.rejects(()=>broker.execute(gid,stale.ticketId,true),e=>e.status===409);
  const replacement=await transfer(updated.transfer);
  assert.equal(replacement.result.structuredContent.result[0].verification,'disputed');
  const grand=knowledge.search(gid,grandchild.title).find(x=>x.id===grandchild.id);
  assert.equal(grand.assessment.state,'potential_conflict');
  assert.deepEqual(grand.assessment.distinctRootsByRelation,{});
  assert.equal(grand.transfer,null);
  assert.equal(knowledge.search(other,child.title).length,0);
  knowledge.close();knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
  assert.equal(knowledge.search(gid,grandchild.title).find(x=>x.id===grandchild.id).assessment.state,'potential_conflict');
 }finally{await broker.close();knowledge.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});
