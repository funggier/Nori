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
test('Native root cannot select MCP child; MCP root Parallel may choose native Child model; Single inherits external channel',()=>{
 const f=fixture();try{
  const {store:s,gid,root}=f;
  workspace(s,gid,{executionMode:'parallel',model:'qwen3.5:2b'});
  const child=s.createSession(gid,'Child');
  assert.throws(()=>s.updateSession(gid,child.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external/i);
  assert.throws(()=>workspace(s,gid,{externalIntelligenceProvider:'chatgpt-mcp'}),/root|external/i);
  s.updateSession(gid,root,{externalIntelligenceProvider:'chatgpt-mcp'});
  assert.equal(s.getSession(gid,child.id).externalIntelligenceProvider,'none');
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:2b');
  workspace(s,gid,{executionMode:'single'});
  assert.equal(s.getSession(gid,child.id).externalIntelligenceProvider,'chatgpt-mcp');
  assert.equal(s.getSession(gid,child.id).model,'qwen3.5:4b');
 }finally{f.cleanup();}
});
