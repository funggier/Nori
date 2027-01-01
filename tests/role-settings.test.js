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
 const migratedDefault={mode:'split_conversation',understanding:'openrouter://worker'}; const b=store.createGroup('B');assert.deepEqual(store.getWorkspace(b.id).roleConfiguration,migratedDefault);
 const p=store.getWorkspace(b.id);store.updateWorkspace(b.id,{expectedRevision:p.revision,roleConfiguration:{mode:'split_all',conversation:'tiny:2b',understanding:'llama:4b',working:'opencode://worker'}});
 assert.equal(store.getWorkspace(b.id).roleConfiguration.understanding,'llama:4b');
 assert.equal(store.getWorkspace(b.id).executionMode,'single');
 store=createStore(dir);assert.deepEqual(store.getWorkspace(a.id).roleConfiguration,{mode:'unified'});
 assert.equal(store.getWorkspace(b.id).roleConfiguration.working,'opencode://worker');
 assert.deepEqual(store.getRoleDefaults().roleConfiguration,migratedDefault);
 assert.throws(()=>store.updateRoleDefaults({expectedRevision:0,roleConfiguration:{mode:'unified'}}),/revision conflict/i);
 assert.throws(()=>store.updateWorkspace(b.id,{expectedRevision:store.getWorkspace(b.id).revision,roleConfiguration:{mode:'split_conversation',understanding:'chatgpt-mcp'}}),/native/i);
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

test('role choices survive unified, two-role and three-role mode switches and restart',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-retention-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});
 const choices={understanding:'openrouter://supervisor',working:'opencode://worker'};
 const settings=(mode)=>({mode,...choices});
 store.updateRoleDefaults({expectedRevision:0,roleConfiguration:settings('unified')});
 assert.deepEqual(store.getRoleDefaults().roleConfiguration,settings('unified'));
 const g=store.createGroup('Persistent');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 const sid=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,sid,{model:'main:4b'});
 assert.equal(store.getSession(g.id,sid).model,'main:4b');
 for(const mode of ['split_conversation','split_all','unified','split_all','split_conversation','unified']){
  const previous=store.getWorkspace(g.id);
  store.updateWorkspace(g.id,{expectedRevision:previous.revision,roleConfiguration:{mode}});
  const defaults=store.getRoleDefaults();
  store.updateRoleDefaults({expectedRevision:defaults.revision,roleConfiguration:{mode}});
  store=createStore(dir,{coreManagedMemory:true});
  assert.deepEqual(store.getRoleDefaults().roleConfiguration,settings(mode));
  assert.deepEqual(store.getWorkspace(g.id).roleConfiguration,settings(mode));
  assert.equal(store.getSession(g.id,sid).model,'main:4b');
  if(mode!=='unified'){
   assert.equal(store.createSession(g.id,'Ordinary').model,choices.understanding);
   assert.equal(store.ensureWorkingRoleSession(g.id).model,mode==='split_all'?choices.working:choices.understanding);
  }
 }
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all'}});
 store.updateSession(g.id,sid,{model:'openrouter://new-chat'});
 assert.equal(store.getSession(g.id,sid).model,'openrouter://new-chat');
 assert.equal(store.ensureWorkingRoleSession(g.id).model,choices.working);
 assert.equal(store.createSession(g.id,'Ordinary child after chat switch').model,choices.understanding);
 store=createStore(dir,{coreManagedMemory:true});
 assert.equal(store.getSession(g.id,sid).model,'openrouter://new-chat');
 const p=store.getWorkspace(g.id);
 store.updateWorkspace(g.id,{expectedRevision:p.revision,roleConfiguration:{mode:'unified',working:'',providers:{working:'chatgpt'}}});
 store=createStore(dir,{coreManagedMemory:true});
 assert.equal(store.getWorkspace(g.id).roleConfiguration.providers.working,'chatgpt');
 assert.equal(store.getWorkspace(g.id).roleConfiguration.understanding,choices.understanding);
 assert.equal(store.getRoleDefaults().roleConfiguration.working,choices.working);
 assert.throws(()=>store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all'}}),/working/i);
});
test('legacy two-model records migrate on read; editing an inactive Worker does not change Supervisor',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-legacy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir);
 const g=store.createGroup('Old');
 const workspaceFile=path.join(dir,'SessionGroups',g.id,'workspace.json');
 const old=JSON.parse(fs.readFileSync(workspaceFile,'utf8'));
 old.roleConfiguration={mode:'split_conversation',conversation:'talk',working:'chatgpt://old-supervisor'};
 fs.writeFileSync(workspaceFile,JSON.stringify(old));
 fs.writeFileSync(path.join(dir,'Global','role-defaults.json'),JSON.stringify({revision:1,roleConfiguration:old.roleConfiguration}));
 store=createStore(dir);
 const expected={mode:'split_conversation',understanding:'chatgpt://old-supervisor'};
 assert.deepEqual(store.getWorkspace(g.id).roleConfiguration,expected);
 assert.deepEqual(store.getRoleDefaults().roleConfiguration,expected);
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{working:'opencode://new-worker'}});
 assert.deepEqual(store.getWorkspace(g.id).roleConfiguration,{...expected,working:'opencode://new-worker'});
 store.updateRoleDefaults({expectedRevision:1,roleConfiguration:{working:'opencode://new-worker'}});
 assert.deepEqual(store.getRoleDefaults().roleConfiguration,{...expected,working:'opencode://new-worker'});
});
import {normalizeRoleConfiguration} from '../src/core/role-journal.js';
test('role reasoning efforts persist across modes independently and reset only changed model',()=>{
 const first=normalizeRoleConfiguration({mode:'split_all',understanding:'openrouter://vendor/supervisor',working:'chatgpt://worker',reasoningEfforts:{understanding:'high',working:'low'}});
 assert.deepEqual(first.reasoningEfforts,{understanding:'high',working:'low'});
 const unified=normalizeRoleConfiguration({mode:'unified'},first);assert.deepEqual(unified.reasoningEfforts,first.reasoningEfforts);
 const again=normalizeRoleConfiguration({mode:'split_conversation'},unified);assert.deepEqual(again.reasoningEfforts,first.reasoningEfforts);
 const changed=normalizeRoleConfiguration({understanding:'ollama-new'},again);assert.equal(changed.reasoningEfforts?.understanding??'default','default');assert.equal(changed.reasoningEfforts.working,'low');
 assert.throws(()=>normalizeRoleConfiguration({reasoningEfforts:{understanding:'made-up'}},first));
});

test('Single child effort does not erase dormant Parallel policy and persists after restart',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-child-effort-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});const g=store.createGroup('Child effort');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 const root=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,root,{model:'main:4b',reasoningEffort:'high'});
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,executionMode:'parallel'});
 const child=store.createSession(g.id,'Independent','other:4b');store.updateSession(g.id,child.id,{model:'other:4b',reasoningEffort:'low'});
 assert.equal(store.getSession(g.id,child.id).reasoningEffort,'low');
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,executionMode:'single'});
 assert.equal(store.getSession(g.id,child.id).model,'main:4b');assert.equal(store.getSession(g.id,child.id).reasoningEffort,'high');
 store.updateSession(g.id,child.id,{reasoningEffort:'medium'});
 store=createStore(dir,{coreManagedMemory:true});assert.equal(store.getSession(g.id,child.id).reasoningEffort,'medium');
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,executionMode:'parallel'});
 assert.equal(store.getSession(g.id,child.id).model,'other:4b');assert.equal(store.getSession(g.id,child.id).reasoningEffort,'low');
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,executionMode:'single'});
 assert.equal(store.getSession(g.id,child.id).reasoningEffort,'medium');
});

import {resolveRoleContextWindows} from '../src/core/role-journal.js';
test('role context windows are independent of mode and model/provider; unset legacy uses active fallback',()=>{
 const old={mode:'split_all',understanding:'analyze',working:'work'};
 assert.deepEqual(resolveRoleContextWindows(old,{conversation:16384,working:24576}),{conversation:16384,understanding:16384,working:24576});
 const both=normalizeRoleConfiguration({...old,contextWindows:{understanding:32768,working:65536}});
 assert.deepEqual(both.contextWindows,{understanding:32768,working:65536});
 assert.deepEqual(resolveRoleContextWindows(both,{conversation:16384,working:24576}),{conversation:16384,understanding:32768,working:65536});
 const two=normalizeRoleConfiguration({mode:'split_conversation'},both);
 assert.deepEqual(two.contextWindows,both.contextWindows);
 assert.deepEqual(resolveRoleContextWindows(two,{conversation:16384,working:24576}),{conversation:16384,understanding:32768,working:32768});
 const switched=normalizeRoleConfiguration({mode:'unified',understanding:'chatgpt://analysis'},two);
 assert.deepEqual(switched.contextWindows,both.contextWindows);
 assert.deepEqual(resolveRoleContextWindows(switched,{conversation:16384,working:24576}),{conversation:16384,understanding:16384,working:16384});
 const reset=normalizeRoleConfiguration({contextWindows:{understanding:null}},two);
 assert.deepEqual(reset.contextWindows,{understanding:null,working:65536});
 assert.deepEqual(resolveRoleContextWindows(reset,{conversation:16384,working:24576}),{conversation:16384,understanding:null,working:null});
 for(const contextWindows of ['bad',{other:2048},{understanding:1000},{working:262145},{working:1.5},{understanding:'2048'}])assert.throws(()=>normalizeRoleConfiguration({contextWindows},both),/context/i);
});
test('role contexts persist in defaults and groups; managed Worker projection uses only the active role window',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-context-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});
 const config={mode:'unified',understanding:'analysis',working:'worker',contextWindows:{understanding:16384,working:32768}};
 store.updateRoleDefaults({expectedRevision:0,roleConfiguration:config});
 const g=store.createGroup('Contexts');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 const root=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,root,{model:'talk',contextWindow:8192});
 for(const [mode,expected] of [['split_conversation',16384],['split_all',32768],['split_conversation',16384],['split_all',32768]]){
  store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode}});
  store=createStore(dir,{coreManagedMemory:true});const worker=store.ensureWorkingRoleSession(g.id);
  assert.equal(worker.contextWindow,expected);assert.equal(store.getSession(g.id,root).contextWindow,8192);
  assert.deepEqual(store.getWorkspace(g.id).roleConfiguration.contextWindows,config.contextWindows);
  assert.deepEqual(store.getRoleDefaults().roleConfiguration.contextWindows,config.contextWindows);
  assert.throws(()=>store.updateSession(g.id,worker.id,{contextWindow:1024}),/Role Configuration/i);
 }
});

import {resolveRoleToolAccess} from '../src/core/role-journal.js';
test('role tool access controls managed Worker in the active role without changing user/group policy',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-tools-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});
 const config={mode:'unified',understanding:'analysis',working:'worker',useTools:{understanding:false,working:true}};
 store.updateRoleDefaults({expectedRevision:0,roleConfiguration:config});
 const g=store.createGroup('RoleToolPolicy');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);
 const root=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,root,{model:'talk',useTools:true});
 for(const [mode,expected] of [['split_conversation',false],['split_all',true],['split_conversation',false]]){
  store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode}});store=createStore(dir,{coreManagedMemory:true});
  assert.equal(store.ensureWorkingRoleSession(g.id).useTools,expected);
  assert.equal(store.getSession(g.id,root).useTools,true);
  assert.deepEqual(store.getRoleDefaults().roleConfiguration.useTools,config.useTools);
  assert.deepEqual(store.getWorkspace(g.id).roleConfiguration.useTools,config.useTools);
  assert.throws(()=>store.updateSession(g.id,store.ensureWorkingRoleSession(g.id).id,{useTools:!expected}),/Role Configuration/i);
 }
 assert.deepEqual(resolveRoleToolAccess({mode:'split_conversation',understanding:'analyze'},{conversation:true,working:false}),{conversation:true,understanding:false,working:false});
 assert.throws(()=>normalizeRoleConfiguration({useTools:{understanding:'false'}},config),/tools/i);
});
import {resolveRoleAgentLimits} from '../src/core/role-journal.js';
test('role agent limits persist across modes and explicit null is unlimited, not inherited Group budget',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-limits-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=createStore(dir,{coreManagedMemory:true});
 const config={mode:'unified',understanding:'analysis',working:'worker',agentRoundLimits:{understanding:7,working:null},agentToolCallLimits:{understanding:null,working:13}};
 store.updateRoleDefaults({expectedRevision:0,roleConfiguration:config});
 const g=store.createGroup('RoleLimits');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);const root=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,root,{model:'talk'});
 for(const [mode,rounds,calls] of [['split_conversation',7,null],['split_all',null,13],['split_conversation',7,null]]){
  store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,agentRoundLimit:99,agentToolCallLimit:88,roleConfiguration:{mode}});
  store=createStore(dir,{coreManagedMemory:true});const worker=store.ensureWorkingRoleSession(g.id);
  assert.equal(worker.agentRoundLimit,rounds);assert.equal(worker.agentToolCallLimit,calls);assert.equal(store.getWorkspace(g.id).agentRoundLimit,99);assert.equal(store.getWorkspace(g.id).agentToolCallLimit,88);
  assert.deepEqual(store.getRoleDefaults().roleConfiguration.agentRoundLimits,config.agentRoundLimits);
 }
 assert.deepEqual(resolveRoleAgentLimits({mode:'split_all',understanding:'a',working:'b'},{agentRoundLimit:2,agentToolCallLimit:3}).working,{agentRoundLimit:2,agentToolCallLimit:3});
 assert.throws(()=>normalizeRoleConfiguration({agentRoundLimits:{working:0}},config),/positive/i);
 assert.throws(()=>normalizeRoleConfiguration({agentToolCallLimits:{understanding:1.5}},config),/positive/i);
});
import {resolveRoleRenewalPercents} from '../src/core/role-journal.js';
test('role context renewal threshold uses active Worker role and leaves original chat threshold untouched',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-renewal-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir,{coreManagedMemory:true});
 const g=store.createGroup('RoleRenewal');store.ensureRootSession(g.id);store.activateSessionExecution(g.id);const root=store.getGroup(g.id).rootSessionId;store.updateSession(g.id,root,{model:'talk'});
 const config={mode:'split_conversation',understanding:'analysis',working:'worker',contextRenewalPercents:{understanding:50,working:70}};
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,contextRenewalPercent:80,roleConfiguration:config});
 const worker=store.ensureWorkingRoleSession(g.id);assert.equal(store.autoRolloverSettings(g.id,worker.id).thresholdPercent,50);assert.equal(store.autoRolloverSettings(g.id,root).thresholdPercent,80);
 store.updateWorkspace(g.id,{expectedRevision:store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all'}});
 assert.equal(store.autoRolloverSettings(g.id,worker.id).thresholdPercent,70);assert.equal(store.autoRolloverSettings(g.id,root).thresholdPercent,80);
 assert.deepEqual(resolveRoleRenewalPercents({mode:'split_all',understanding:'a',working:'b'},80),{conversation:80,understanding:80,working:80});
 assert.throws(()=>normalizeRoleConfiguration({contextRenewalPercents:{working:29}},config),/context renewal/i);
});