import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('NoriCortex projects legacy disabled memory services as Core-owned, and refuses manual changes without altering stored data',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-cortex-migration-'));
 try{
  const old=createStore(dir,{coreManagedMemory:false});
  const g=old.createGroup('Legacy memory');
  old.setPluginAccess(g.id,'EpiWeave',false,0);
  old.setPluginAccess(g.id,'OngoingUnderstanding',false,1);
  old.updatePluginDefaults('EpiWeave',{enabled:false,expectedRevision:0});
  const cortex=createStore(dir,{coreManagedMemory:true});
  const current=cortex.getPluginAccess(g.id);
  assert.equal(current.enabled.EpiWeave,true);
  assert.equal(current.enabled.OngoingUnderstanding,true);
  assert.equal(cortex.getPluginDefaults().enabled.EpiWeave,true);
  assert.throws(()=>cortex.setPluginMode(g.id,'EpiWeave','off',current.revision),/NoriCortex|core/i);
  assert.throws(()=>cortex.updatePluginDefaults('OngoingUnderstanding',{enabled:false,expectedRevision:1}),/NoriCortex|core/i);
  assert.equal(old.getPluginAccess(g.id).enabled.EpiWeave,false,'Migration never rewrites old policy history');
  assert.equal(cortex.getPluginAccess(g.id).revision,current.revision);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75});}
});
test('NoriCortex status and normal Memory endpoints are inspectable; operator edits/settings rejected in default Core',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-cortex-http-'));
 const app=createApp({dataDir:dir,enableAutomaticMemory:false});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1'),base='http://127.0.0.1:'+port;
  const g=app.store.createGroup('Cortex'),gid=g.id;
  const status=await fetch(base+'/api/groups/'+gid+'/cortex');
  assert.equal(status.status,200);
  const {cortex}=await status.json();
  assert.equal(cortex.name,'NoriCortex');assert.equal(cortex.owner,'core');
  assert.equal(cortex.services.find(s=>s.id==='EpiWeave').enabled,true);
  assert.equal(cortex.services.find(s=>s.id==='OngoingUnderstanding').enabled,true);
  const profile=await fetch(base+'/api/groups/'+gid+'/memory');
  assert.equal(profile.status,200);
  const before=(await profile.json()).memory;
  for(const [url,body] of [['/api/memory/auto',{enabled:false,expectedRevision:0}],['/api/groups/'+gid+'/memory',{expectedRevision:before.revision,notes:'manual write'}]]){
   const result=await fetch(base+url,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   assert.equal(result.status,403);
  }
  const after=await (await fetch(base+'/api/groups/'+gid+'/memory')).json();
  assert.equal(after.memory.revision,before.revision);
  const registry=await (await fetch(base+'/api/plugins')).json();
  assert.ok(!registry.modePlugins.includes('EpiWeave'));
  assert.ok(!registry.modePlugins.includes('OngoingUnderstanding'));
 }finally{if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75});}
});
