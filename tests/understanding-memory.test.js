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
import {runAgentTurn} from '../src/core/agent.js';
import {createPluginRegistry} from '../src/core/plugins.js';

const projectRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const plugins=path.join(projectRoot,'Plugins');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-ou-per-group-'));
const call=(name,argumentsObject)=>({function:{name,arguments:argumentsObject}});
const response=calls=>({role:'assistant',content:'',tool_calls:calls});

test('Original OngoingUnderstanding SQLite revisions isolate SessionGroups, migrate legacy safely and survive relocation',async()=>{
 const dir=temp();
 let manager,again,relocatedManager;
 const moved=dir+'-relocated';
 try{
   const store=createStore(path.join(dir,'Data'));
   const first=store.createGroup('Project Alpha','Build a portable app');
   const second=store.createGroup('Project Beta','Develop another project');
   store.updateUnderstanding(first.id,{expectedRevision:0,summary:'Previous Nori summary',decisions:['Keep portable'],facts:['User uses Windows 10'],nextSteps:['Add modular plugins'],source:'manual'});
   manager=createUnderstandingManager({store,pluginDir:plugins});
   assert(manager.available());
   const record=await manager.read(first.id);
   assert.equal(record.revision,1,'legacy understanding seeds exactly one historical revision');
   assert.equal(record.understanding.current_state,'Previous Nori summary');
   assert.deepEqual(record.understanding.decisions,['Keep portable']);
   assert.equal(record.understanding.evidence[0].status,'reported');
   assert.equal(store.getUnderstanding(first.id).summary,'Previous Nori summary','legacy JSON must not be modified');
   assert.equal((await manager.read(second.id)).exists,false,'independent group must start empty');
   const saved=await manager.note(first.id,{kind:'decision',text:'Use versioned memory',expectedRevision:1});
   assert.equal(saved.revision,2);
   const secondGroup=await manager.note(second.id,{kind:'fact',text:'Project Beta is separate',expectedRevision:0});
   assert.equal(secondGroup.revision,1);
   assert.match(await manager.bootstrap(first.id),/Use versioned memory/);
   assert.doesNotMatch(await manager.bootstrap(second.id),/Use versioned memory|Windows 10/);
   assert.equal((await manager.listRevisions(first.id)).total,2);
   assert.equal((await manager.verify(first.id)).valid,true);
   await assert.rejects(()=>manager.note(first.id,{kind:'decision',text:'Stale change',expectedRevision:1}),e=>e.status===409);
   const repeat=await manager.note(first.id,{kind:'decision',text:'Use versioned memory',expectedRevision:2});
   assert.equal(repeat.unchanged,true,'upstream semantic no-op dedup should apply');
   assert.equal((await manager.read(first.id)).revision,2);
   const globalBefore=store.getGlobal();
   assert.equal(globalBefore.revision,0,'group memory cannot silently update global preferences');
   const sqliteFile=path.join(dir,'Data','SessionGroups',first.id,'OngoingUnderstanding','understanding.sqlite');
   assert(fs.existsSync(sqliteFile));
   await manager.close(); manager=null;
   again=createUnderstandingManager({store,pluginDir:plugins});
   assert.equal((await again.read(first.id)).revision,2,'cold reopen must not seed migration twice');
   assert.equal((await again.verify(first.id)).valid,true);
   const rev1=await again.readRevision(first.id,1);
   assert.equal(rev1.understanding.current_state,'Previous Nori summary');
   store.setPluginAccess(first.id,'OngoingUnderstanding',false,0);
   assert.equal(await again.bootstrap(first.id),'','disabled group cannot inject memory into model context');
   await assert.rejects(()=>again.note(first.id,{kind:'fact',text:'Must be blocked',expectedRevision:2}),e=>e.status===403);
   assert.equal((await again.read(first.id)).revision,2,'read remains available when disabled');
   await again.close();again=null;
   fs.renameSync(dir,moved);
   const relocatedStore=createStore(path.join(moved,'Data'));
   relocatedManager=createUnderstandingManager({store:relocatedStore,pluginDir:plugins});
   assert.equal((await relocatedManager.read(first.id)).revision,2,'move entire Data folder to a new absolute root must preserve SQLite revisions');
   assert.equal((await relocatedManager.verify(first.id)).valid,true);
 }finally{
   await manager?.close();await again?.close();await relocatedManager?.close();
   fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(moved,{recursive:true,force:true});
 }
});

test('HTTP API provides versioned understanding, legacy UI compatibility, revision checks and per-group separation',async()=>{
 const dir=temp();
 const backend={base:'mock://ollama', async models(){return[{id:'mock:model',name:'mock:model'}]},async chat({messages,onToken,returnMessage}){
   if(returnMessage)return {content:'No tool required',tool_calls:[]};
   const text='Model knows '+messages[0].content;
   onToken?.(text);return text;
 }};
 const {server,store,tools,memory}=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:plugins,modelBackend:backend});
 let base='';
 const get=async(pathname)=>{const r=await fetch(base+pathname);return {status:r.status,body:await r.json()}};
 const put=async(pathname,body)=>{const r=await fetch(base+pathname,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return{status:r.status,body:await r.json()}};
 try{
   await listenFetchSafe(server);base='http://127.0.0.1:'+server.address().port;
   const a=store.createGroup('Alpha'),b=store.createGroup('Beta');
   assert.equal((await get('/api/groups/'+a.id+'/understanding/versioned')).body.record.revision,0);
   const old=await get('/api/groups/'+a.id+'/understanding');
   assert.equal(old.body.understanding.revision,0);
   const changed=await put('/api/groups/'+a.id+'/understanding',{expectedRevision:0,summary:'Alpha specific context',decisions:['Decision A'],facts:['Alpha fact'],nextSteps:['Next A']});
   assert.equal(changed.status,200);assert.equal(changed.body.understanding.revision,1);
   const history=await get('/api/groups/'+a.id+'/understanding/revisions');
   assert.equal(history.body.history.total,1);
   const verified=await get('/api/groups/'+a.id+'/understanding/verify');
   assert.equal(verified.body.verification.valid,true);
   assert.equal((await get('/api/groups/'+b.id+'/understanding/versioned')).body.record.revision,0);
   const conflict=await put('/api/groups/'+a.id+'/understanding',{expectedRevision:0,summary:'Stale'});
   assert.equal(conflict.status,409);
   const s=store.createSession(a.id,'Alpha session','mock:model');
   const apiChat=await fetch(base+'/api/groups/'+a.id+'/sessions/'+s.id+'/chat',{
     method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'Hello',model:'mock:model',useTools:false})
   });
   const response=await apiChat.text();
   assert.match(response,/Alpha specific context/,'core prompt must bootstrap group understanding across sessions');
   const settings=store.getPluginAccess(a.id);store.setPluginAccess(a.id,'OngoingUnderstanding',false,settings.revision);
   const disabledChat=await fetch(base+'/api/groups/'+a.id+'/sessions/'+s.id+'/chat',{
     method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'Hello again',model:'mock:model',useTools:false})
   });
   const off=await disabledChat.text();
   assert.doesNotMatch(off,/Alpha specific context/,'disabled memory must not be bootstrapped');
   const offWrite=await put('/api/groups/'+a.id+'/understanding',{expectedRevision:1,summary:'Should fail'});
   assert.equal(offWrite.status,403);
 }finally{
   await new Promise(resolve=>server.close(resolve));await tools.close();await memory.close();fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('AI Nori Memory tools discover per-group Plugin then read and save user-grounded note',async()=>{
 const dir=temp();
 const store=createStore(path.join(dir,'Data')),gid=store.createGroup('Memo').id;
 store.setPluginPermission(gid,'OngoingUnderstanding','ask',0);
 const memory=createUnderstandingManager({store,pluginDir:plugins});
 const registry=createPluginRegistry(plugins);
 const calls=[
   call('nori_find_plugins',{query:'OngoingUnderstanding'}),
   call('nori_read_skill',{pluginId:'OngoingUnderstanding'}),
   call('nori_read_understanding',{}),
   call('nori_record_understanding',{kind:'decision',text:'User decided to store per-group memory',expectedRevision:0})
 ];
 const outputs=[];
 const model={async chat({messages}){
   const done=messages.filter(m=>m.role==='tool');
   if(done.length)outputs.push(JSON.parse(done.at(-1).content));
   if(done.length<calls.length)return response([calls[done.length]]);
   return {role:'assistant',content:'Saved per-group memory.',tool_calls:[]};
 }};
 try{
   const denied=await runAgentTurn({modelBackend:model,model:'mock:model',messages:[{role:'user',content:'Remember that I decided to store per-group memory'}],
     registry,broker:{},groupId:gid,memory,isPluginEnabled:()=>true,requestApproval:async()=>false});
   assert.equal(outputs.at(-1).status,'denied');
   assert.equal((await memory.read(gid)).revision,0,'Ask mode must not save without user consent');
   const approvals=[];
   const result=await runAgentTurn({modelBackend:model,model:'mock:model',messages:[{role:'user',content:'Remember that I decided to store per-group memory'}],
     registry,broker:{},groupId:gid,memory,isPluginEnabled:()=>true,requestApproval:async approval=>{
       approvals.push(approval);return true;
     }});
   assert.equal(approvals.length,1);
   assert.equal(approvals[0].toolName,'nori_record_understanding');
   assert.equal(approvals[0].plugin,'Ongoing Understanding');
   assert.match(result.content,/Saved per-group/);
   assert.equal(outputs.at(-1).revision,1);
   assert.deepEqual((await memory.read(gid)).understanding.decisions,['User decided to store per-group memory']);
   store.setPluginAccess(gid,'OngoingUnderstanding',false,1);
   await runAgentTurn({modelBackend:model,model:'mock:model',messages:[{role:'user',content:'Remember new info'}],
     registry,broker:{},groupId:gid,memory,isPluginEnabled:p=>p.id!=='OngoingUnderstanding'});
   assert.equal((await memory.read(gid)).revision,1,'disabled memory must not save new revision');
   const allowed=store.createGroup('Allow All memory');
   store.setPluginPermission(allowed.id,'OngoingUnderstanding','allow',0,true);
   const useAll=await runAgentTurn({modelBackend:model,model:'mock:model',messages:[{role:'user',content:'Remember this new decision'}],
     registry,broker:{},groupId:allowed.id,memory,isPluginEnabled:()=>true});
   assert.equal((await memory.read(allowed.id)).revision,1,'Allow All must work without per-note confirmation');
   assert.equal(useAll.trace.at(-1).status,'success');

   const notes=['Use a portable folder','Store reports in the Workspace','Keep a decision history'];
   const batch=[
     ...calls.slice(0,2),
     ...notes.map((text,index)=>call('nori_record_understanding',{kind:'decision',text,expectedRevision:index+1}))
   ];
   const multipleNotes={async chat({messages}){
     const count=messages.filter(message=>message.role==='tool').length;
     return !count?response(batch):{content:'Saved all notes.',tool_calls:[]};
   }};
   const saved=await runAgentTurn({modelBackend:multipleNotes,model:'mock:model',
     messages:[{role:'user',content:'Remember these decisions: '+notes.join(', ')}],
     registry,broker:{},groupId:allowed.id,memory,isPluginEnabled:()=>true});
   assert.equal(saved.trace.filter(action=>action.toolName==='nori_record_understanding'&&action.status==='success').length,3);
   assert.equal((await memory.read(allowed.id)).revision,4);
 }finally{await memory.close();fs.rmSync(dir,{recursive:true,force:true})}
});
