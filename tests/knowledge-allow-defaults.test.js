import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createEpiWeaveToolBroker} from '../src/core/epiweave-tools.js';

const PLUGINS=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');

test('OngoingUnderstanding and shared EpiWeave default to enabled Allow All; explicit Group Ask/Disable override and survive restart',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-knowledge-allow-default-'));
 let memory,broker;
 try{
  const store=createStore(path.join(dir,'Data'));
  const a=store.createGroup('Default memory and knowledge');
  const b=store.createGroup('Other Group');
  const groupA=store.getPluginAccess(a.id);
  assert.equal(groupA.revision,0);
  for(const id of ['OngoingUnderstanding','EpiWeave']){
   assert.equal(groupA.enabled[id],true);
   assert.equal(groupA.permissions[id],'allow');
  }
  assert.equal(groupA.enabled.LocalComputer,undefined,'External filesystem tools remain opt-in');
  assert.equal(groupA.permissions.LocalComputer,undefined,'Other Plugin permissions remain Ask by default');
  memory=createUnderstandingManager({store,pluginDir:PLUGINS});
  assert.equal(memory.permission(a.id),'allow');
  broker=createEpiWeaveToolBroker({store,pluginDir:PLUGINS});
  const writable=await broker.prepare(a.id,'epiweave_record',{
   subject:'SyntheticStudy',predicate:'hasTag',object:'global-knowledge-smoke',
   source:{kind:'manual',ref:'synthetic-fixture'}});
  assert.equal(writable.permission,'allow');
  assert.equal(writable.requiresConfirmation,false);
  assert.equal((await broker.execute(a.id,writable.ticketId,false)).success,true);
  const reader=await broker.prepare(b.id,'epiweave_search',{query:'SyntheticStudy'});
  assert.equal(reader.requiresConfirmation,false);
  const found=await broker.execute(b.id,reader.ticketId,false);
  assert.equal(found.result.structuredContent.result.length,1);
  assert.equal(found.result.structuredContent.result[0].sourceGroup,a.id,
   'Global Knowledge sharing has provenance linking to its source Group');

  const policy=store.setPluginPermission(b.id,'EpiWeave','ask',0);
  assert.equal(policy.permissions.EpiWeave,'ask');
  const ask=await broker.prepare(b.id,'epiweave_search',{query:'SyntheticStudy'});
  assert.equal(ask.requiresConfirmation,true);
  await assert.rejects(()=>broker.execute(b.id,ask.ticketId,false),e=>e.status===403);
  assert.equal((await broker.execute(b.id,ask.ticketId,true)).success,true);
  store.setPluginPermission(b.id,'OngoingUnderstanding','ask',1);
  assert.equal(memory.permission(b.id),'ask');
  store.setPluginAccess(a.id,'EpiWeave',false,0);
  await assert.rejects(()=>broker.prepare(a.id,'epiweave_search',{query:'SyntheticStudy'}),e=>e.status===403);
  assert.equal(store.getPluginAccess(a.id).enabled.OngoingUnderstanding,true);

  // Legacy Group files without explicit keys inherit defaults without rewriting data.
  const file=path.join(store.baseDir,'SessionGroups',b.id,'plugins.json');
  const legacy=JSON.parse(fs.readFileSync(file,'utf8'));
  delete legacy.templateRevision; // A true pre-template Group has no inherited template marker.
  delete legacy.permissions.OngoingUnderstanding;
  delete legacy.enabled.EpiWeave;
  fs.writeFileSync(file,JSON.stringify(legacy,null,2)+'\n','utf8');
  const legacyRead=store.getPluginAccess(b.id);
  assert.equal(legacyRead.permissions.OngoingUnderstanding,'allow');
  assert.equal(legacyRead.permissions.EpiWeave,'ask','Explicit Ask remains respected');
  assert.equal(legacyRead.enabled.EpiWeave,true);

  await broker.close();broker=null;
  await memory.close();memory=null;
  const restarted=createStore(store.baseDir);
  assert.equal(restarted.getPluginAccess(a.id).enabled.EpiWeave,false);
  assert.equal(restarted.getPluginAccess(b.id).permissions.EpiWeave,'ask');
  assert.equal(restarted.getPluginAccess(b.id).permissions.OngoingUnderstanding,'allow');
 }finally{
  await broker?.close();
  await memory?.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 }
});
