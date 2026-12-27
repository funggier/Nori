import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';

const fixture=()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-cortex-policy-'));
 const store=createStore(path.join(dir,'Data'));
 const {id:gid}=store.createGroup('Cortex managed scope');
 const root=store.ensureRootSession(gid);
 store.activateSessionExecution(gid);
 store.updateSession(gid,root.id,{model:'qwen3.5:4b'});
 return {dir,store,gid,root:root.id,cleanup:()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75})};
};
const workspace=(s,gid,patch)=>s.updateWorkspace(gid,{expectedRevision:s.getWorkspace(gid).revision,...patch});
test('Single inherits root model on every idle Child, preserves parallel settings when returning to Parallel',()=>{
 const f=fixture();try{
  const {store:s,gid,root}=f;
  workspace(s,gid,{executionMode:'parallel',model:'qwen3.5:2b'});
  const child=s.createSession(gid,'Child','qwen3.5:2b');
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:2b');
  workspace(s,gid,{executionMode:'single'});
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:4b');
  assert.throws(()=>s.updateSession(gid,child.id,{model:'qwen3.5:2b'}),/inherit|single/i);
  s.updateSession(gid,root,{model:'qwen3.5:9b'});
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:9b');
  workspace(s,gid,{executionMode:'parallel'});
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:2b');
 }finally{f.cleanup();}
});
test('ChatGPT-MCP is Main-only, even with MCP Main; native single pool is shared',()=>{
 const f=fixture();try{
  const {store:s,gid,root}=f;
  workspace(s,gid,{executionMode:'parallel',model:'qwen3.5:2b'});
  const child=s.createSession(gid,'Child');
  assert.throws(()=>s.updateSession(gid,child.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external|main/i);
  assert.throws(()=>workspace(s,gid,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external|main/i);
  s.updateSession(gid,root,{externalIntelligenceProvider:'chatgpt-mcp'});
  assert.throws(()=>s.updateSession(gid,child.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external|main/i);
  assert.throws(()=>workspace(s,gid,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external|main/i);
  assert.throws(()=>s.createSession(gid,'Invalid MCP child','qwen3.5:2b',{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external|main/i);
  assert.equal(s.getSession(gid,child.id).externalIntelligenceProvider,'none');
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:2b');
  workspace(s,gid,{executionMode:'single'});
  assert.equal(s.getSession(gid,child.id).externalIntelligenceProvider,'none');
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:2b');
  const sibling=s.createSession(gid,'Native worker','qwen3.5:4b');
  assert.equal(sibling.model,'qwen3.5:2b');
  assert.equal(sibling.externalIntelligenceProvider,'none');
  assert.throws(()=>s.updateSession(gid,sibling.id,{model:'qwen3.5:4b'}),/inherit|single/i);
  s.updateSession(gid,sibling.id,{status:'running'});
  assert.throws(()=>workspace(s,gid,{model:'qwen3.5:4b'}),/active|idle|wait|running/i);
  s.updateSession(gid,sibling.id,{status:'idle'});
  workspace(s,gid,{model:'qwen3.5:4b'});
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:4b');
  // Legacy v0.47.0 external child setting remains on disk but cannot grant a live provider.
  const rawPath=path.join(s.baseDir,'SessionGroups',gid,'Sessions',child.id,'session.json');
  const raw=JSON.parse(fs.readFileSync(rawPath,'utf8'));raw.sessionPolicy.externalIntelligenceProvider='chatgpt-mcp';raw.externalIntelligenceProvider='chatgpt-mcp';fs.writeFileSync(rawPath,JSON.stringify(raw));
  assert.equal(s.getSession(gid,child.id).externalIntelligenceProvider,'none');
  const reopen=createStore(s.baseDir);assert.equal(reopen.getSession(gid,child.id).externalIntelligenceProvider,'none');
  assert.equal(reopen.getSession(gid,root).externalIntelligenceProvider,'chatgpt-mcp');
 }finally{f.cleanup();}
});

test('Core-owned automatic continuation remains enabled after legacy opt-out and cannot be toggled',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-core-continuation-'));
 try{
   const data=path.join(dir,'Data'),legacy=createStore(data);
   const {id:gid}=legacy.createGroup('Old opt-out'),session=legacy.createSession(gid,'Legacy','mock');
   legacy.setAutoRolloverSettings(gid,session.id,{expectedRevision:0,enabled:false});
   assert.equal(legacy.autoRolloverSettings(gid,session.id).enabled,false);
   const core=createStore(data,{coreManagedMemory:true,coreManagedContinuation:true});
   assert.equal(core.getWorkspace(gid).autoRollover.enabled,true);
   assert.equal(core.autoRolloverSettings(gid,session.id).enabled,true);
   assert.throws(()=>core.setAutoRolloverSettings(gid,session.id,{expectedRevision:1,enabled:false}),e=>e.status===403);
   assert.throws(()=>workspace(core,gid,{autoRolloverEnabled:false}),e=>e.status===403);
   assert.equal(core.getWorkspace(gid).autoRollover.enabled,true);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75});}
});
