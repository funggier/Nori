import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
import {inspectToolOutcome,storedToolOutcome} from '../src/core/tool-outcome.js';

test('Krita bridge jobs use exact group/session scope, admission, cancellation, no overwrite and honest outcomes',{skip:process.platform!=='win32'},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-krita-service-')),store=createStore(path.join(dir,'Data')),group=store.createGroup('Krita'),sid=store.createSession(group.id,'One').id,sibling=store.createSession(group.id,'Two').id;
 const root=path.join(dir,'FakeKrita');fs.mkdirSync(path.join(root,'bin'),{recursive:true});fs.mkdirSync(path.join(root,'share','krita','pykrita'),{recursive:true});
 for(const executable of ['krita.exe','kritarunner.exe'])fs.writeFileSync(path.join(root,'bin',executable),'fixture');
 // The service resolves the real Nori-owned helper but the injected process
 // runner does not launch either fake Krita executable.
 fs.mkdirSync(path.join(dir,'Runtime','Execution'),{recursive:true});fs.writeFileSync(path.join(dir,'Runtime','Execution','NoriJobRunner.exe'),'fixture');
 const pluginDir=path.join(dir,'Plugins');fs.mkdirSync(path.join(pluginDir,'CreativeApps'),{recursive:true});fs.writeFileSync(path.join(pluginDir,'CreativeApps','plugin.json'),'{}');
 store.setPluginAccess(group.id,'CreativeApps',true,0);store.setPluginPermission(group.id,'CreativeApps','allow',1,true);
 let release,entered=0;const hold=new Promise(r=>release=r);
 const broker=createCreativeToolBroker({pluginDir,store,kritaProcessRunner:async()=>{entered++;await hold;},adapter:{listCreativeAppsTools:async()=>{throw Error('VGate must not be used for native Krita');}}});
 t.after(async()=>{release();await broker.close();fs.rmSync(dir,{recursive:true,force:true});});
 const call=async(n,args,session=sid)=>{const ticket=await broker.prepare(group.id,'creative_krita_'+n,args,{sessionId:session});return broker.execute(group.id,ticket.ticketId,true);};
 const status=await call('status',{kritaPath:root});assert.equal(status.result.structuredContent.status,'not_installed');
 const installed=await call('install_bridge',{kritaPath:root});assert.equal(installed.result.structuredContent.status,'installed');
 const args={kritaPath:root,outputDirectory:dir,baseName:'New Art',width:32,height:32,layers:[{name:'Test',svg:'<svg xmlns="http://www.w3.org/2000/svg"><rect width="32" height="32"/></svg>'}]};
 const drawn=await call('draw_document',args);assert.equal(drawn.success,true);const value=drawn.result.structuredContent;assert.equal(value.status,'requested');assert.equal(value.canUse,false);assert.equal(entered,1);
 const outcome=inspectToolOutcome({pluginId:'CreativeApps',toolName:'creative_krita_draw_document',execution:drawn}).outcome;
 assert.equal(outcome.executionState,'running');assert.equal(storedToolOutcome(outcome).kritaJobId,value.jobId);assert.equal(outcome.observeWith,'creative_krita_job_status');
 assert.equal(broker.activeCount(group.id,sid),1);
 assert.equal((await call('job_status',{jobId:value.jobId},sibling)).success,false);
 const concurrent=await call('draw_document',args);assert.equal(concurrent.success,false);assert.equal(concurrent.result.structuredContent.code,'OUTPUT_BUSY');
 const cancel=await call('cancel_job',{jobId:value.jobId});assert.equal(cancel.result.structuredContent.cancellationRequested,true);
 release();let state;for(let i=0;i<30;i++){state=(await call('job_status',{jobId:value.jobId})).result.structuredContent;if(state.status==='interrupted')break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(state.status,'interrupted');assert.equal(state.canUse,false);assert.equal(broker.activeCount(group.id),0);assert.equal(fs.existsSync(path.join(dir,'New Art')),false);
 const bridge=path.join(root,'share','krita','pykrita','nori_krita_bridge_v1.py');fs.writeFileSync(bridge,'user modified');
 assert.equal((await call('install_bridge',{kritaPath:root})).success,false);assert.equal(fs.readFileSync(bridge,'utf8'),'user modified');
});
import {createKritaService} from '../src/core/krita-tools.js';
test('Krita publication recovery verifies exact prior outputs and does not replay rendering',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-krita-recovery-')),store=createStore(path.join(dir,'Data')),group=store.createGroup('Recovery'),sid=store.createSession(group.id,'Work').id;
 let runs=0;
 const service=createKritaService({store,projectDir:dir,processRunner:async()=>{runs++;throw Error('never replay')}});
 t.after(async()=>{await service.close();fs.rmSync(dir,{recursive:true,force:true});});
 const output=path.join(dir,'Existing');fs.mkdirSync(output);const file=path.join(output,'test.png');fs.writeFileSync(file,'verified native output fixture');
 const sha=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const make=(name,digest)=>{const jobId=crypto.randomUUID();const folder=path.join(store.baseDir,'SessionGroups',group.id,'Tools','KritaJobs',jobId);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'job.json'),JSON.stringify({jobId,groupId:group.id,sessionId:sid,status:'publishing',outputTarget:output,width:32,height:32,formats:['png'],expectedFiles:[{name,bytes:fs.statSync(file).size,sha256:digest}]}));return jobId};
 const good=make('test.png',sha),bad=make('test.png','0'.repeat(64));
 const call=async jobId=>(await service.invoke('creative_krita_job_status',{jobId},{gid:group.id,sessionId:sid})).structuredContent;
 assert.equal((await call(good)).status,'completed');assert.equal((await call(good)).canUse,true);
 assert.equal((await call(bad)).status,'interrupted');assert.equal((await call(bad)).canUse,false);assert.equal(runs,0);
});