import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createStore} from '../src/core/storage.js';
import * as runtime from '../Plugins/LocalComputer/vendor/nori-client.mjs';
test('Unified permission reaches real Windows LocalComputer without separate path grant; explicit host restriction wins',async t=>{
 if(process.platform!=='win32'){t.skip('Windows runtime');return}
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'nori-unified-scope-'));
 const previous=process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS,previousTrusted=process.env.NORI_TRUSTED_AGENT;
 const store=createStore(path.join(temp,'Data')),g=store.createGroup('Allow'),other=store.createGroup('Ask');
 for(const x of [g,other])store.setPluginAccess(x.id,'LocalComputer',true,0);
 store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 store.setPluginPermission(other.id,'LocalComputer','ask',1,true);
 const broker=createToolBroker({pluginDir:path.resolve('Plugins'),store,unifiedPermission:true});
 const file=path.join(temp,'outside.txt');
 try{
  delete process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS;process.env.NORI_TRUSTED_AGENT='0';
  await fs.writeFile(file,'unified fixture');
  assert.equal(runtime.hostFullAccess(),false);
  assert.equal(runtime.hostFullAccess({authorized:true}),true);
  const read=await broker.prepare(g.id,'read_text_file',{path:file});
  assert.equal(read.requiresConfirmation,false);
  assert.match(JSON.stringify(await broker.execute(g.id,read.ticketId,false)),/unified fixture/);
  const write=await broker.prepare(g.id,'write_file',{path:file,content:'updated fixture'});
  assert.equal((await broker.execute(g.id,write.ticketId,false)).success,true);
  assert.equal(await fs.readFile(file,'utf8'),'updated fixture');
  const ask=await broker.prepare(other.id,'read_text_file',{path:file});
  await assert.rejects(broker.execute(other.id,ask.ticketId,false),e=>e.blocker?.kind==='approval_required');
  assert.equal((await broker.execute(other.id,ask.ticketId,true)).success,true);
  const stale=await broker.prepare(g.id,'write_file',{path:file,content:'stale'});
  store.setPluginPermission(g.id,'LocalComputer','ask',2,true);
  await assert.rejects(broker.execute(g.id,stale.ticketId,true),/permission changed/i);
  assert.equal(await fs.readFile(file,'utf8'),'updated fixture');
  process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS='0';
  const restricted=await broker.prepare(other.id,'read_text_file',{path:file});
  assert.equal((await broker.execute(other.id,restricted.ticketId,true)).blocker.kind,'path_scope');
  assert.equal(runtime.hostFullAccess({authorized:true}),false);
 }finally{
  await broker.close();
  if(previous===undefined)delete process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS;else process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS=previous;
  if(previousTrusted===undefined)delete process.env.NORI_TRUSTED_AGENT;else process.env.NORI_TRUSTED_AGENT=previousTrusted;
  await fs.rm(temp,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 }
});
