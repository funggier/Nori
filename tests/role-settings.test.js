import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
test('role defaults apply to new groups only and independent groups can override',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-settings-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir);const a=store.createGroup('A');
 assert.deepEqual(store.getWorkspace(a.id).roleConfiguration,{mode:'unified'});
 const defaultConfig={mode:'split_conversation',conversation:'tiny:2b',working:'openrouter://worker'};
 const defaults=store.updateRoleDefaults({expectedRevision:0,roleConfiguration:defaultConfig});
 assert.equal(defaults.revision,1);assert.deepEqual(store.getWorkspace(a.id).roleConfiguration,{mode:'unified'});
 const b=store.createGroup('B');assert.deepEqual(store.getWorkspace(b.id).roleConfiguration,defaultConfig);
 const p=store.getWorkspace(b.id);store.updateWorkspace(b.id,{expectedRevision:p.revision,roleConfiguration:{mode:'split_all',conversation:'tiny:2b',understanding:'llama:4b',working:'opencode://worker'}});
 assert.equal(store.getWorkspace(b.id).roleConfiguration.understanding,'llama:4b');
 assert.equal(store.getWorkspace(b.id).executionMode,'single');
 store=createStore(dir);assert.deepEqual(store.getWorkspace(a.id).roleConfiguration,{mode:'unified'});
 assert.equal(store.getWorkspace(b.id).roleConfiguration.working,'opencode://worker');
 assert.deepEqual(store.getRoleDefaults().roleConfiguration,defaultConfig);
 assert.throws(()=>store.updateRoleDefaults({expectedRevision:0,roleConfiguration:{mode:'unified'}}),/revision conflict/i);
 assert.throws(()=>store.updateWorkspace(b.id,{expectedRevision:store.getWorkspace(b.id).revision,roleConfiguration:{mode:'split_conversation',conversation:'chatgpt-mcp',working:'x'}}),/native/i);
});

 test('Working is a stable Core role session independent of ordinary subagent inheritance',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});const g=store.createGroup('Roles');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 let root=store.getSession(g.id,store.getGroup(g.id).rootSessionId);store.updateSession(g.id,root.id,{model:'main:4b'});
 const p=store.getWorkspace(g.id);store.updateWorkspace(g.id,{expectedRevision:p.revision,roleConfiguration:{mode:'split_all',conversation:'tiny:2b',understanding:'analysis:4b',working:'work:9b'}});
 const working=store.ensureWorkingRoleSession(g.id);
 assert.equal(working.coreRole,'working');assert.equal(working.model,'work:9b');
 assert.equal(store.createSession(g.id,'Ordinary','other').model,'analysis:4b');
 assert.throws(()=>store.deleteSession(g.id,working.id),/Core role/i);
 store=createStore(dir,{coreManagedMemory:true});assert.equal(store.ensureWorkingRoleSession(g.id).id,working.id);
 assert.equal(store.getWorkspace(g.id).executionMode,'single');
 });
