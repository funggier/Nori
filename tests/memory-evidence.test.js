import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createApp} from '../src/server.js';
import {promptEvidence} from '../src/core/profile-evidence.js';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-evidence-'));
const explicit={kind:'explicit',text:'Preferred reply language is Thai',sourceRef:'operator-supplied user report, 2026-12-03'};
const inferred={kind:'inferred',text:'Might favor modular tools',sourceRef:'operator note based on repeated requests',confidence:0.4};
const throwsStatus=(action,status)=>assert.throws(action,e=>e.status===status);

test('Evidence is pending by default, requires operator review, and retains provenance through revisions',()=>{
 const dir=temp();
 try{
  const store=createStore(path.join(dir,'Data')),group=store.createGroup('A');
  assert.equal(store.getGlobal().entries,undefined,'old profiles are not rewritten on read');
  const pending=store.addGroupMemoryEvidence(group.id,{expectedRevision:0,...explicit});
  const e=pending.entries[0];
  assert.equal(e.status,'pending');
  assert.equal(e.sourceType,'operator_input');
  assert.equal(promptEvidence(pending).length,0,'pending evidence must never enter prompt');
  throwsStatus(()=>store.addGroupMemoryEvidence(group.id,{expectedRevision:0,...explicit}),409);
  throwsStatus(()=>store.addGroupMemoryEvidence(group.id,{expectedRevision:1,...explicit,confidence:1}),400);
  throwsStatus(()=>store.addGroupMemoryEvidence(group.id,{expectedRevision:1,...inferred,confidence:5}),400);
  const reviewed=store.reviewGroupMemoryEvidence(group.id,{expectedRevision:1,id:e.id,status:'active'});
  assert.equal(reviewed.revision,2);
  assert.equal(reviewed.entries[0].reviewedAt!==null,true);
  assert.match(promptEvidence(reviewed).join(' '),/Preferred reply language/);
  const disputed=store.reviewGroupMemoryEvidence(group.id,{expectedRevision:2,id:e.id,status:'disputed'});
  assert.equal(promptEvidence(disputed).length,0);
  const prior=store.groupMemoryRevision(group.id,2);
  assert.equal(prior.entries[0].status,'active','revisions must preserve earlier reviews');
  const noChange=store.reviewGroupMemoryEvidence(group.id,{expectedRevision:3,id:e.id,status:'disputed'});
  assert.equal(noChange.unchanged,true);
  assert.equal(noChange.revision,3);
  assert.equal(store.verifyGroupMemory(group.id).valid,true);
  assert.equal(store.getGlobal().revision,0,'Group-only review must not change Global');
  const file=path.join(dir,'Data','SessionGroups',group.id,'profile-memory.json');
  const changed=JSON.parse(fs.readFileSync(file,'utf8'));
  changed.entries[0].sourceRef='forged-reference';
  fs.writeFileSync(file,JSON.stringify(changed),'utf8');
  throwsStatus(()=>store.getGroupMemory(group.id),409);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Cross-group promotion requires two revision guards + global consent, and independent global review',()=>{
 const dir=temp();
 try{
  const store=createStore(path.join(dir,'Data')),g=store.createGroup('Source'),other=store.createGroup('Other');
  const added=store.addGroupMemoryEvidence(g.id,{expectedRevision:0,...inferred});
  const entryId=added.entries[0].id;
  const expected={id:entryId,expectedGroupRevision:1,expectedGlobalRevision:0};
  throwsStatus(()=>store.promoteGroupMemoryEvidence(g.id,{...expected}),403);
  throwsStatus(()=>store.promoteGroupMemoryEvidence(g.id,{...expected,acknowledgeGlobalSharing:true}),409);
  store.reviewGroupMemoryEvidence(g.id,{expectedRevision:1,id:entryId,status:'active'});
  throwsStatus(()=>store.promoteGroupMemoryEvidence(g.id,{...expected,acknowledgeGlobalSharing:true}),409);
  const after=store.promoteGroupMemoryEvidence(g.id,{...expected,expectedGroupRevision:2,acknowledgeGlobalSharing:true});
  assert.equal(after.revision,1);
  const copied=after.entries[0];
  assert.equal(copied.status,'pending','Group approval does not approve Global usage');
  assert.equal(copied.kind,'inferred');
  assert.equal(copied.confidence,0.4);
  assert.equal(copied.originGroupId,g.id);
  assert.equal(copied.originEntryId,entryId);
  assert.notEqual(copied.id,entryId);
  assert.equal(promptEvidence(after).length,0,'Global prompt excludes promoted pending items');
  assert.equal(store.getGroupMemory(other.id).entries,undefined);
  throwsStatus(()=>store.promoteGroupMemoryEvidence(g.id,{...expected,expectedGroupRevision:2,expectedGlobalRevision:1,acknowledgeGlobalSharing:true}),409);
  const approved=store.reviewGlobalMemoryEvidence({expectedRevision:1,id:copied.id,status:'active'});
  assert.equal(promptEvidence(approved).length,1);
  store.deleteGroup(g.id);
  assert.equal(store.getGlobal().entries[0].originGroupId,g.id,'globally shared copy survives group deletion');
  assert.equal(store.verifyGlobalMemory().valid,true);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Global/Group evidence HTTP endpoints enforce consent and scopes',async()=>{
 const dir=temp(),app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:{base:'mock',models:async()=>[],chat:async()=>''}});
 await listenFetchSafe(app.server);
 const url='http://127.0.0.1:'+app.server.address().port;
 const req=async(route,body)=>{const r=await fetch(url+route,{
  method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},
  body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  const group=app.store.createGroup('HTTP'),groupPath='/api/groups/'+group.id+'/memory';
  assert.equal((await req(groupPath+'/evidence',{expectedRevision:0,...explicit})).status,201);
  const evidence=(await req(groupPath)).data.memory.entries[0];
  const before=(await req(groupPath+'/evidence/promote',{
   id:evidence.id,expectedGroupRevision:1,expectedGlobalRevision:0,acknowledgeGlobalSharing:true})).status;
  assert.equal(before,409);
  assert.equal((await req(groupPath+'/evidence/review',{id:evidence.id,status:'active',expectedRevision:1})).status,200);
  assert.equal((await req(groupPath+'/evidence/promote',{
   id:evidence.id,expectedGroupRevision:2,expectedGlobalRevision:0,acknowledgeGlobalSharing:false})).status,403);
  assert.equal((await req(groupPath+'/evidence/promote',{
   id:evidence.id,expectedGroupRevision:2,expectedGlobalRevision:0,acknowledgeGlobalSharing:true})).status,201);
  assert.equal((await req('/api/memory/global')).data.memory.entries[0].status,'pending');
  assert.equal((await req('/api/groups/'+group.id+'/memory/verify')).data.verification.valid,true);
  assert.equal((await req('/api/memory/global/verify')).data.verification.valid,true);
 }finally{
  await new Promise(done=>app.server.close(done));
  await app.epiweaveBroker.close();await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});
