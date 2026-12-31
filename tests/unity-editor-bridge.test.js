import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
test('Unity editor bridge is explicit, project-specific, nonblocking and never invents readiness',async()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'nori-unity-editor-'));
 const root=path.join(d,'Unity Project');fs.mkdirSync(path.join(root,'Assets'),{recursive:true});fs.mkdirSync(path.join(root,'ProjectSettings'),{recursive:true});fs.writeFileSync(path.join(root,'ProjectSettings','ProjectVersion.txt'),'m_EditorVersion: 6000.6.7f1');
 const store=createStore(path.join(d,'Data')),g=store.createGroup('Unity fixture');store.setPluginAccess(g.id,'CreativeApps',true,0);store.setPluginPermission(g.id,'CreativeApps','allow',1,true);
 const broker=createCreativeToolBroker({pluginDir:path.resolve('Plugins'),store,adapter:{async listCreativeAppsTools(){return []},async invokeCreativeApps(){throw Error('No VGate needed')},async closeCreativeApps(){}}});
 try{
 const call=async(name,args)=>{const t=await broker.prepare(g.id,name,{projectPath:root,...args});return broker.execute(g.id,t.ticketId,true);};
 const status=async(args={})=>(await call('creative_unity_editor_status',args)).result.structuredContent;
 assert.ok((await broker.tools(g.id,'unity')).some(t=>t.name==='creative_unity_editor_refresh'));
 assert.equal((await status()).status,'not_installed');
 const install=await call('creative_unity_editor_install_bridge',{});
 assert.equal(install.success,true);assert.equal(install.result.structuredContent.status,'installed_waiting_for_editor');
 assert.ok(fs.existsSync(path.join(root,'Assets','Editor','NoriUnityEditorBridge.cs')));
 assert.equal((await status()).status,'waiting_for_editor');
 const lib=path.join(root,'Library','NoriEditorBridge');fs.mkdirSync(lib,{recursive:true});
 const instance=crypto.randomUUID();const heartbeat=()=>fs.writeFileSync(path.join(lib,'heartbeat.json'),JSON.stringify({protocol:1,instanceId:instance,pid:process.pid,utc:new Date().toISOString(),isCompiling:false,isUpdating:false,isPlaying:false}));
 heartbeat();assert.equal((await status()).status,'ready');
 const job=await call('creative_unity_editor_refresh',{forceCompile:true});assert.equal(job.success,true);
 const value=job.result.structuredContent;assert.equal(value.status,'requested');assert.ok(value.requestId);
 const req=JSON.parse(fs.readFileSync(path.join(lib,'request.json')));assert.equal(req.requestId,value.requestId);assert.equal(req.instanceId,instance);assert.equal(req.forceCompile,true);
 assert.equal((await status({requestId:value.requestId})).status,'requested');
 assert.equal((await call('creative_unity_editor_refresh',{})).success,false);
 fs.mkdirSync(path.join(lib,'Receipts'));fs.writeFileSync(path.join(lib,'Receipts',value.requestId+'.json'),JSON.stringify({protocol:1,requestId:value.requestId,instanceId:instance,status:'compile_error',errors:['Example.cs(1): CS1002'],updatedUtc:new Date().toISOString()}));
 fs.unlinkSync(path.join(lib,'request.json'));
 const result=await status({requestId:value.requestId});assert.equal(result.status,'compile_error');assert.equal(result.errors.length,1);
 fs.writeFileSync(path.join(lib,'heartbeat.json'),JSON.stringify({protocol:1,instanceId:instance,pid:process.pid,utc:'2000-01-01T00:00:00Z'}));
 assert.equal((await status()).status,'editor_offline');
 assert.equal((await call('creative_unity_editor_refresh',{})).success,false);
 const file=path.join(root,'Assets','Editor','NoriUnityEditorBridge.cs');fs.writeFileSync(file,'// user-owned replacement');assert.equal((await call('creative_unity_editor_install_bridge',{})).success,false);assert.equal(fs.readFileSync(file,'utf8'),'// user-owned replacement');
 }finally{await broker.close();fs.rmSync(d,{recursive:true,force:true});}
});

import {inspectToolOutcome,storedToolOutcome} from '../src/core/tool-outcome.js';
test('typed Unity refresh admissions and precondition rejections retain honest runtime outcomes',()=>{
 const id=crypto.randomUUID();const make=(toolName,success,data,readOnly=false)=>inspectToolOutcome({pluginId:'CreativeApps',toolName,readOnly,execution:{success,result:{structuredContent:{contract:'nori.unity-editor.v1',...data},isError:!success}}}).outcome;
 const started=make('creative_unity_editor_refresh',true,{status:'requested',requestId:id});assert.equal(started.executionState,'running');assert.equal(started.observeWith,'creative_unity_editor_status');assert.equal(storedToolOutcome(started).unityRequestId,id);
 const blocked=make('creative_unity_editor_refresh',false,{status:'editor_offline',dispatched:false});assert.equal(blocked.journalState,'blocked');assert.equal(blocked.effectState,'none');assert.equal(blocked.reasonCode,'UNITY_EDITOR_EDITOR_OFFLINE');
 const error=make('creative_unity_editor_status',true,{status:'compile_error',requestId:id},true);assert.equal(error.executionState,'failed');assert.equal(error.success,true);assert.equal(error.effectState,'none');
 const untyped=inspectToolOutcome({pluginId:'CreativeApps',toolName:'creative_unity_editor_refresh',execution:{success:false,result:{structuredContent:{status:'editor_offline',dispatched:false}}}}).outcome;assert.equal(untyped.journalState,'uncertain');
});
test('bridge installation refuses a linked Editor directory outside the exact project',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-unity-link-'));
 try{
  const project=path.join(dir,'Project'),outside=path.join(dir,'Outside');fs.mkdirSync(path.join(project,'Assets'),{recursive:true});fs.mkdirSync(path.join(project,'ProjectSettings'));fs.mkdirSync(outside);
  fs.writeFileSync(path.join(project,'ProjectSettings','ProjectVersion.txt'),'m_EditorVersion: 6000.6.7f1');
  fs.symlinkSync(outside,path.join(project,'Assets','Editor'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>invokeUnityEditorTool('creative_unity_editor_install_bridge',{projectPath:project}),/regular project directory/);
  assert.deepEqual(fs.readdirSync(outside),[]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
import {invokeUnityEditorTool} from '../src/core/unity-editor-tools.js';

test('Unity startup Safe Mode is discovered before the bridge and recovered only from a fresh matching observation',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-mode-'));
 const project=path.join(root,'Unity Project');fs.mkdirSync(path.join(project,'Assets'),{recursive:true});fs.mkdirSync(path.join(project,'ProjectSettings'));fs.writeFileSync(path.join(project,'ProjectSettings','ProjectVersion.txt'),'m_EditorVersion: 6000.6.7f1');
 const snapshot={status:'safe_mode_dialog',pid:4321,processStartUtc:'2026-12-31T11:00:00Z',windowHandle:'12345',buttonHandle:'67890',errors:['Assets/Bad.cs(1,1): error CS1525: Invalid expression term']};
 let live={...snapshot},actions=0,inspections=0,gatewayQueries=0;
 const startupProbe=async({projectPath,action,expected})=>{
  assert.equal(projectPath,fs.realpathSync(project));
  if(action==='inspect'){inspections++;return live;}
  assert.equal(action,'enter_safe_mode');assert.equal(expected.pid,snapshot.pid);assert.equal(expected.windowHandle,snapshot.windowHandle);
  actions++;return {status:'safe_mode_enter_requested',dispatched:true,pid:snapshot.pid};
 };
 const store=createStore(path.join(root,'Data')),group=store.createGroup('Startup');
 store.setPluginAccess(group.id,'CreativeApps',true,0);store.setPluginPermission(group.id,'CreativeApps','ask',1,true);
 const broker=createCreativeToolBroker({pluginDir:path.resolve('Plugins'),store,unityStartupProbe:startupProbe,adapter:{listCreativeAppsTools:async()=>{gatewayQueries++;throw Error("Gateway unavailable");},closeCreativeApps:async()=>{}}});
 t.after(async()=>{await broker.close();fs.rmSync(root,{recursive:true,force:true});});
 const call=async(name,args={},confirmed=true)=>{const ticket=await broker.prepare(group.id,name,{projectPath:project,...args});return broker.execute(group.id,ticket.ticketId,confirmed);};
 assert.equal((await broker.tools(group.id,'creative_unity_editor_status'))[0].name,'creative_unity_editor_status');
 const found=await call('creative_unity_editor_status');
 assert.equal(found.success,true);assert.equal(found.result.structuredContent.status,'safe_mode_dialog');assert.equal(found.result.structuredContent.canBuild,false);
 const observationId=found.result.structuredContent.startup.observationId;assert.match(observationId,/^[a-f0-9]{64}$/);assert.equal(found.result.structuredContent.startup.errors.length,1);
 assert.equal(actions,0,'status is inspection only');
 const ticket=await broker.prepare(group.id,'creative_unity_editor_recover_startup',{projectPath:project,observationId});
 assert.equal(ticket.requiresConfirmation,true);await assert.rejects(()=>broker.execute(group.id,ticket.ticketId,false),/confirmation/i);assert.equal(actions,0);
 const old={...live};live={...live,windowHandle:'99999'};
 const stale=await broker.execute(group.id,ticket.ticketId,true);assert.equal(stale.success,false);assert.equal(stale.result.structuredContent.dispatched,false);assert.equal(actions,0);
 live=old;
 const ready=await call('creative_unity_editor_status');const next=ready.result.structuredContent.startup.observationId;
 const accepted=await call('creative_unity_editor_recover_startup',{observationId:next});
 assert.equal(accepted.success,true);assert.equal(accepted.result.structuredContent.status,'safe_mode_enter_requested');assert.equal(accepted.result.structuredContent.canBuild,false);assert.equal(actions,1);
 live={status:'unknown_dialog',pid:4321,processStartUtc:snapshot.processStartUtc,dialogs:[{title:'Administrator Privileges Detected',text:['Restart as a standard user'],buttons:[{label:'Restart as Standard User',enabled:true},{label:'Ignore Warning',enabled:true}]}]};const notice=await call('creative_unity_editor_status');
 assert.equal(notice.result.structuredContent.startup.dialogs[0].title,'Administrator Privileges Detected');assert.equal(notice.result.structuredContent.startup.dialogs[0].buttons[0].label,'Restart as Standard User');assert.equal(notice.result.structuredContent.startup.observationId,undefined);
 const blocked=await call('creative_unity_editor_recover_startup',{observationId:next});
 assert.equal(blocked.success,false);assert.equal(blocked.result.structuredContent.dispatched,false);assert.equal(actions,1);
 assert.ok(inspections>=4);assert.equal(gatewayQueries,0,"Exact Core tool discovery and execution do not start the VGate catalog");
 const outcome=inspectToolOutcome({pluginId:'CreativeApps',toolName:'creative_unity_editor_recover_startup',execution:accepted}).outcome;assert.equal(outcome.executionState,'running');assert.equal(storedToolOutcome(outcome).observeWith,'creative_unity_editor_status');
});