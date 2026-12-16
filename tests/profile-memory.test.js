import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createApp} from '../src/server.js';

const plugins=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');
const makeTemp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-profile-history-'));

test('Global and SessionGroup Memory prune only oldest revisions; current always survives',()=>{
 const dir=makeTemp();
 try{
  const store=createStore(path.join(dir,'Data'));
  const a=store.createGroup('A'),b=store.createGroup('B');
  assert.equal(store.getGlobal().revision,0);
  assert.equal(store.getGlobal().retention,5);
  assert.equal(store.getGroupMemory(a.id).retention,5);
  for(let r=1;r<=10;r++){
   assert.equal(store.updateGlobal({expectedRevision:r-1,preferences:'Preference '+r}).revision,r);
   assert.equal(store.updateGroupMemory(a.id,{expectedRevision:r-1,notes:'Context '+r}).revision,r);
  }
  const g=store.globalMemoryHistory(),ga=store.groupMemoryHistory(a.id);
  assert.deepEqual(g.revisions.map(v=>v.revision),[10,9,8,7,6,5]);
  assert.deepEqual(ga.revisions.map(v=>v.revision),[10,9,8,7,6,5]);
  assert.equal(g.previousCount,5);
  assert.equal(store.getGlobal().preferences,'Preference 10');
  assert.equal(store.getGroupMemory(a.id).notes,'Context 10');
  assert.equal(store.getGroupMemory(b.id).notes,'');
  assert.equal(store.getGroupMemory(b.id).revision,0);
  assert.throws(()=>store.globalMemoryRevision(4),e=>e.status===404);
  assert.equal(store.globalMemoryRevision(5).preferences,'Preference 5');
  assert.equal(store.verifyGlobalMemory().valid,true);
  assert.equal(store.verifyGroupMemory(a.id).valid,true);
  assert.equal(store.getGlobal().revision,10,'Group writes cannot increment Global revision');
  const changed=store.updateGlobal({expectedRevision:10,retention:2});
  assert.equal(changed.retention,2);
  assert.deepEqual(store.globalMemoryHistory().revisions.map(v=>v.revision),[11,10,9]);
  assert.equal(store.updateGroupMemory(a.id,{expectedRevision:10,retention:0}).revision,11);
  assert.deepEqual(store.groupMemoryHistory(a.id).revisions.map(v=>v.revision),[11]);
  assert.equal(store.getGroupMemory(a.id).notes,'Context 10');
  store.updateGroupMemory(a.id,{expectedRevision:11,notes:'New Group Observation'});
  assert.deepEqual(store.groupMemoryHistory(a.id).revisions.map(v=>v.revision),[12]);
  const pristine=createStore(path.join(dir,'Data'));
  assert.equal(pristine.getGlobal().retention,2);
  assert.deepEqual(pristine.globalMemoryHistory().revisions.map(v=>v.revision),[11,10,9]);
  assert.deepEqual(pristine.groupMemoryHistory(a.id).revisions.map(v=>v.revision),[12]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Legacy Global Memory preserves values/revision and gains bounded history non-destructively',()=>{
 const dir=makeTemp();
 try{
  const data=path.join(dir,'Data');fs.mkdirSync(path.join(data,'Global'),{recursive:true});
  const file=path.join(data,'Global','memory.json');
  const before={revision:9,preferences:'Thai and portable',notes:'Prefers robust tests',updatedAt:'2026-11-30T09:30:00.000Z'};
  fs.writeFileSync(file,JSON.stringify(before),'utf8');
  const s=createStore(data);
  assert.equal(s.getGlobal().revision,9);
  assert.equal(s.getGlobal().notes,before.notes);
  assert.equal(s.getGlobal().retention,5);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),before,'read does not migrate or overwrite legacy file');
  const applied=s.updateGlobal({expectedRevision:9,observations:'Often requests source checks',retention:3});
  assert.equal(applied.revision,10);
  assert.equal(applied.preferences,before.preferences);
  assert.equal(applied.notes,before.notes);
  assert.equal(applied.observations,'Often requests source checks');
  assert.equal(s.globalMemoryRevision(9).notes,before.notes);
  assert.equal(s.verifyGlobalMemory().valid,true);
  assert.throws(()=>s.updateGlobal({expectedRevision:9,notes:'stale'}),e=>e.status===409);
  assert.equal(s.updateGlobal({expectedRevision:10,notes:before.notes}).unchanged,true);
  assert.deepEqual(s.globalMemoryHistory().revisions.map(v=>v.revision),[10,9]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Changes to Memory do NOT prune or rewrite any OngoingUnderstanding revisions',async()=>{
 const dir=makeTemp();
 let ou;
 try{
  const data=path.join(dir,'Data'),store=createStore(data),g=store.createGroup('Research', 'Long-term Goal');
  ou=createUnderstandingManager({store,pluginDir:plugins});
  for(let i=0;i<9;i++){
   const prev=await ou.read(g.id);
   await ou.note(g.id,{expectedRevision:prev.revision,kind:'fact',text:'Independent evidence '+i});
  }
  const before=await ou.listRevisions(g.id,{limit:30});
  assert.equal(before.total,9);
  const original=await ou.readRevision(g.id,1);
  for(let i=1;i<=9;i++){
   store.updateGroupMemory(g.id,{expectedRevision:i-1,preferences:'Profile '+i,retention:1});
   store.updateGlobal({expectedRevision:i-1,notes:'Global '+i,retention:1});
  }
  assert.deepEqual(store.groupMemoryHistory(g.id).revisions.map(x=>x.revision),[9,8]);
  assert.deepEqual(store.globalMemoryHistory().revisions.map(x=>x.revision),[9,8]);
  const after=await ou.listRevisions(g.id,{limit:30});
  assert.equal(after.total,9,'OngoingUnderstanding must never be pruned by Memory retention');
  assert.equal((await ou.readRevision(g.id,1)).understanding.evidence[0].claim,
    original.understanding.evidence[0].claim);
  assert.equal((await ou.verify(g.id)).valid,true);
  const database=path.join(data,'SessionGroups',g.id,'OngoingUnderstanding','understanding.sqlite');
  assert.ok(fs.existsSync(database));
 }finally{await ou?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test('Memory checksum detects data tampering and prevents overwrite',()=>{
 const dir=makeTemp();
 try{
  const store=createStore(path.join(dir,'Data')),a=store.createGroup('A');
  store.updateGroupMemory(a.id,{expectedRevision:0,notes:'Recorded'});
  const file=path.join(dir,'Data','SessionGroups',a.id,'profile-memory.json');
  const raw=JSON.parse(fs.readFileSync(file,'utf8'));
  raw.notes='tampered';
  fs.writeFileSync(file,JSON.stringify(raw));
  assert.throws(()=>store.verifyGroupMemory(a.id),e=>e.status===409);
  assert.throws(()=>store.getGroupMemory(a.id),e=>e.status===409);
  assert.throws(()=>store.updateGroupMemory(a.id,{expectedRevision:1,notes:'something'}),e=>e.status===409);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('HTTP Global/Group Memory revision API enforces scope and conflicts',async()=>{
 const dir=makeTemp();
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:plugins,modelBackend:{base:'mock',models:async()=>[],chat:async()=>''}});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 async function request(route,method='GET',body){
  const res=await fetch(base+route,{method,headers:body?{'Content-Type':'application/json'}:{},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,data:await res.json()};
 }
 try{
  const a=app.store.createGroup('A'),b=app.store.createGroup('B');
  const root='/api/groups/'+a.id+'/memory';
  const gl='/api/memory/global';
  assert.equal((await request(root)).data.memory.retention,5);
  assert.equal((await request(gl+'/revisions')).data.history.previousCount,0);
  assert.equal((await request(root,'PUT',{expectedRevision:0,preferences:'Quiet research',retention:1})).status,200);
  assert.equal((await request(root,'PUT',{expectedRevision:0,preferences:'stale'})).status,409);
  assert.equal((await request(root+'/revisions')).data.history.currentRevision,1);
  assert.equal((await request(root+'/verify')).data.verification.valid,true);
  assert.equal((await request(root+'/revisions/1')).data.memory.preferences,'Quiet research');
  assert.equal((await request('/api/groups/'+b.id+'/memory')).data.memory.revision,0);
  assert.equal((await request(gl)).data.memory.revision,0);
  assert.equal((await request(gl,'PUT',{expectedRevision:0,preferences:'Common style',retention:0})).status,200);
  assert.deepEqual((await request(gl+'/revisions')).data.history.revisions.map(v=>v.revision),[1]);
  assert.equal((await request(gl+'/verify')).data.verification.valid,true);
  assert.equal((await request(root+'/revisions/0')).status,404,'nonexistent baseline is not persisted');
  assert.equal((await request(root,'PUT',{expectedRevision:1,retention:-1})).status,400);
  assert.equal((await request(root,'PUT',{expectedRevision:1,retention:51})).status,400);
  assert.equal((await request('/api/groups/00000000-0000-4000-8000-000000000000/memory')).status,404);
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.epiweaveBroker.close();await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});
