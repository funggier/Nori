import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';

test('Profile Memory search keeps Group and Global scopes distinct and returns only active evidence',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-profile-search-'));
 try{
  const store=createStore(path.join(dir,'Data'));
  const a=store.createGroup('A'),b=store.createGroup('B');
  const global=store.addGlobalMemoryEvidence({expectedRevision:0,kind:'explicit',
   text:'User prefers concise Thai responses across all projects',sourceRef:'operator:global-preference'});
  store.reviewGlobalMemoryEvidence({expectedRevision:global.revision,id:global.entries[0].id,status:'active'});
  const local=store.addGroupMemoryEvidence(a.id,{expectedRevision:0,kind:'explicit',
   text:'User prefers detailed tool logs in this project',sourceRef:'operator:group-preference'});
  store.reviewGroupMemoryEvidence(a.id,{expectedRevision:local.revision,id:local.entries[0].id,status:'active'});
  const other=store.addGroupMemoryEvidence(b.id,{expectedRevision:0,kind:'explicit',
   text:'Other Group uses short reports',sourceRef:'operator:other-group'});
  store.reviewGroupMemoryEvidence(b.id,{expectedRevision:other.revision,id:other.entries[0].id,status:'active'});

  const group=store.searchProfileMemory(a.id,{query:'detailed tool logs',scope:'group'});
  assert.equal(group.results.length,1);
  assert.equal(group.results[0].scope,'group');
  assert.equal(group.results[0].sourceQuote,undefined);
  assert.match(group.results[0].text,/detailed tool logs/);
  assert.equal(store.searchProfileMemory(b.id,{query:'detailed tool logs',scope:'group'}).results.length,0,
   'another Group cannot read this Group profile');

  const shared=store.searchProfileMemory(a.id,{query:'concise Thai responses',scope:'global'});
  assert.equal(shared.results.length,1);
  assert.equal(shared.results[0].scope,'global');
  assert.equal(shared.results[0].sourceQuote,undefined);

  const both=store.searchProfileMemory(a.id,{query:'prefers',scope:'both',limit:6});
  assert.deepEqual(new Set(both.results.map(x=>x.scope)),new Set(['group','global']));
  assert.equal(both.groupRevision,2);
  assert.equal(both.globalRevision,2);

  store.reviewGroupMemoryEvidence(a.id,{expectedRevision:2,id:local.entries[0].id,status:'rejected'});
  assert.equal(store.searchProfileMemory(a.id,{query:'detailed tool logs',scope:'group'}).results.length,0,
   'rejected evidence must not be returned as active profile memory');

  const before=store.getGlobal();
  store.updateGlobal({expectedRevision:before.revision,notes:'x'.repeat(10000)+' concise response style'});
  const legacy=store.searchProfileMemory(a.id,{query:'concise response style',scope:'global'}).results;
  assert.equal(legacy.length,1);
  assert.ok(legacy[0].text.length<=900);
  assert.match(legacy[0].text,/concise response style/);
  assert.throws(()=>store.searchProfileMemory(a.id,{query:'',scope:'group'}),e=>e.status===400);
  assert.throws(()=>store.searchProfileMemory(a.id,{query:'x',scope:'other'}),e=>e.status===400);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
