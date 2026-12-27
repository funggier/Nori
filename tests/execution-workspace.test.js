import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createExecutionWorkspace} from '../src/core/execution-workspace.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {inspectToolOutcome} from '../src/core/tool-outcome.js';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const runtimeRoot=process.env.NORI_EXECUTION_RUNTIME||path.join(repo,'Runtime','Execution');
const runtimeAvailable=process.platform==='win32'&&fs.existsSync(path.join(runtimeRoot,'NoriJobRunner.exe'));
const waitFor=async(fn,ms=10000)=>{const end=Date.now()+ms;while(Date.now()<end){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,40));}throw Error('Timed out waiting for Workspace status');};
const fixture=t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-execution-workspace-'));
 const store=createStore(path.join(dir,'Data'),{coreManagedMemory:true});
 const group=store.createGroup('Agent work'),gid=group.id,root=store.ensureRootSession(gid).id;store.activateSessionExecution(gid);
 const child=store.createSession(gid,'Child','mock').id,other=store.createGroup('Other'),otherRoot=store.ensureRootSession(other.id).id;store.activateSessionExecution(other.id);
 const attachments={outputFolder(g,s,id){const out=path.join(dir,'Output',g,s,id);fs.mkdirSync(out,{recursive:true});return out;}};
 const options={store,projectDir:repo,runtimeRoot,attachments};const workspace=createExecutionWorkspace(options);
 t.after(async()=>{await workspace.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 return {dir,store,gid,root,child,other:other.id,otherRoot,workspace,options};
};
test('Workspace relative paths default to Session scratch and durable shared files retain exact provenance',async t=>{
 const f=fixture(t),w=f.workspace,call=(s,n,a={})=>w.invoke(f.gid,s,n,a);
 const rootInfo=await call(f.root,'workspace_info'),childInfo=await call(f.child,'workspace_info');
 assert.notEqual(rootInfo.scratch.root,childInfo.scratch.root);assert.equal(rootInfo.group.root,childInfo.group.root);
 const created=await call(f.child,'workspace_write_script',{path:'Scripts/demo.py',content:'print("one")'});
 assert.equal(created.scope,'scratch');assert.equal(created.ownerSessionId,f.child);
 assert.equal(fs.readFileSync(path.join(childInfo.scratch.root,'Scripts','demo.py'),'utf8'),'print("one")');
 await assert.rejects(call(f.root,'workspace_read_file',{path:'Scripts/demo.py'}),/not found/i);
 await assert.rejects(call(f.child,'workspace_write_script',{path:'Scripts/demo.py',content:'print("two")'}),/sha|exists/i);
 const changed=await call(f.child,'workspace_write_script',{path:'Scripts/demo.py',content:'\nprint("two")',mode:'append',expected_sha256:created.sha256});
 assert.notEqual(changed.sha256,created.sha256);
 const read=await call(f.child,'workspace_read_file',{path:'Scripts/demo.py'});
 assert.equal(read.sha256,changed.sha256);assert.match(read.text,/print\("two"\)/);
 const shared=await call(f.root,'workspace_write_script',{scope:'group',path:'Scripts/shared.js',content:'console.log("shared")'});
 assert.equal((await call(f.child,'workspace_read_file',{scope:'group',path:'Scripts/shared.js'})).sha256,shared.sha256);
 assert.equal((await call(f.child,'workspace_list_files',{scope:'group',path:'Scripts'})).entries[0].createdBySessionId,f.root);
 for(const bad of ['../outside.py','C:/outside.py','//remote/share/x','Scripts/CON.py','Scripts/a.py:evil','Scripts/foo. '])
  await assert.rejects(call(f.child,'workspace_write_script',{path:bad,content:'bad'}),/path|relative|invalid/i);
 const outside=path.join(f.dir,'Outside');fs.mkdirSync(outside);
 fs.symlinkSync(outside,path.join(childInfo.scratch.root,'junction'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(call(f.child,'workspace_write_script',{path:'junction/escape.py',content:'bad'}),/link|boundary|scope/i);
 assert.equal(fs.existsSync(path.join(outside,'escape.py')),false);
});
test('Actual portable Python and Node run scripts, preserve exit/output, and publish exact artifact', {skip:!runtimeAvailable},async t=>{
 const f=fixture(t),w=f.workspace,call=(n,a={})=>w.invoke(f.gid,f.child,n,a);
 const info=await call('workspace_info');
 assert.ok(info.runtimes.some(x=>x.id==='python'&&x.available));assert.ok(info.runtimes.some(x=>x.id==='node'&&x.available));
 const script=await call('workspace_write_script',{path:'Scripts/hello.py',content:'from pathlib import Path\nimport sys\nPath("result.txt").write_text(sys.argv[1],encoding="utf-8")\nprint("PYTHON_OK")\n'});
 const start=await call('workspace_run_script',{runtime:'python',path:script.path,args:['ไทย test']});
 assert.match(start.session_id,/^proc-/);assert.ok(w.hasProcess(f.gid,start.session_id));
 await assert.rejects(w.invoke(f.other,f.otherRoot,'session_status',{session_id:start.session_id}),/not found|scope/i);
 const done=await waitFor(async()=>{const x=await call('session_status',{session_id:start.session_id});return x.completed?x:null;});
 assert.equal(done.exit_code,0);assert.equal(done.job_status,'completed');assert.equal(done.active_processes,0);
 const events=await call('read_process_events',{session_id:start.session_id,after_seq:0,max_events:100});assert.match(JSON.stringify(events),/PYTHON_OK/);
 const result=await call('workspace_read_file',{path:'result.txt'});assert.equal(result.text,'ไทย test');
 const published=await call('workspace_publish_file',{path:'result.txt',expected_sha256:result.sha256});
 assert.equal(published.sha256,result.sha256);assert.equal(fs.readFileSync(published.absolutePath,'utf8'),'ไทย test');
 await call('workspace_write_script',{path:'Scripts/fail.cjs',content:'console.error("NODE_FAIL");process.exit(7)'});
 const launch=await call('workspace_run_script',{runtime:'node',path:'Scripts/fail.cjs'});
 const nonzero=await waitFor(async()=>{const x=await call('session_status',{session_id:launch.session_id});return x.completed?x:null;});
 assert.equal(nonzero.exit_code,7);assert.equal(nonzero.job_status,'completed');assert.equal(nonzero.status,'failed');
 const reopened=createExecutionWorkspace(f.options);t.after(()=>reopened.close());
 assert.equal((await reopened.invoke(f.gid,f.child,'session_status',{session_id:launch.session_id})).exit_code,7);
 assert.equal((await reopened.invoke(f.gid,f.child,'workspace_list_runs',{})).runs.length,2);
});
test('Workspace stop owns all active script jobs and cannot mistake interrupted run for success', {skip:!runtimeAvailable},async t=>{
 const f=fixture(t),w=f.workspace,call=(n,a={})=>w.invoke(f.gid,f.child,n,a);
 await call('workspace_write_script',{path:'Scripts/hold.cjs',content:'console.log("READY");setInterval(()=>{},1000);'});
 const a=await call('workspace_run_script',{runtime:'node',path:'Scripts/hold.cjs'});
 await waitFor(async()=>JSON.stringify(await call('read_process_events',{session_id:a.session_id})).includes('READY'));
 assert.equal(w.activeCount(f.gid,f.child),1);
 await w.close();
 const stop=await call('session_status',{session_id:a.session_id});
 assert.equal(stop.completed,true);assert.equal(stop.status,'interrupted');assert.notEqual(stop.exit_code,0);
 assert.equal(w.activeCount(f.gid,f.child),0);
});
test('Interactive owned script can consume stdin through the existing process tool', {skip:!runtimeAvailable},async t=>{
 const f=fixture(t),w=f.workspace,call=(n,a={})=>w.invoke(f.gid,f.child,n,a);
 await call('workspace_write_script',{path:'Scripts/stdin.cjs',content:'let s="";process.stdin.on("data",d=>{s+=d;if(s.includes("\\n")){console.log("INPUT="+s.trim());process.exit(0);}});'});
 const run=await call('workspace_run_script',{runtime:'node',path:'Scripts/stdin.cjs',interactive:true});
 await call('write_process_input',{session_id:run.session_id,input:'hello'});
 const done=await waitFor(async()=>{const x=await call('session_status',{session_id:run.session_id,include_output_tail:true});return x.completed?x:null;});
 assert.equal(done.exit_code,0);assert.match(done.output_tail.stdout,/INPUT=hello/);
});

test('Core LocalComputer broker discovers and calls Workspace even if connector unavailable, under the exact scope and permission',async t=>{
 const f=fixture(t),w=f.workspace;
 const broker=createToolBroker({pluginDir:path.join(repo,'Plugins'),store:f.store,workspace:w,adapter:{async listLocalComputerTools(){throw Error('fixture connector unavailable');},async closeLocalComputer(){}}});
 t.after(()=>broker.close());
 const old=f.store.getPluginAccess(f.gid);f.store.setPluginAccess(f.gid,'LocalComputer',true,old.revision);
 const enabled=f.store.getPluginAccess(f.gid);f.store.setPluginPermission(f.gid,'LocalComputer','ask',enabled.revision,true);
 const found=await broker.tools(f.gid,'workspace_write_script');assert.equal(found[0].name,'workspace_write_script');
 const args={path:'Scripts/owned.cjs',content:'console.log("BROKER_WORKSPACE")'};
 await assert.rejects(broker.prepare(f.gid,'workspace_write_script',args),/Session scope/i);
 const ticket=await broker.prepare(f.gid,'workspace_write_script',args,{sessionId:f.child});
 assert.equal(ticket.requiresConfirmation,true);
 await assert.rejects(broker.execute(f.gid,ticket.ticketId,false),e=>e.status===403);
 const execution=await broker.execute(f.gid,ticket.ticketId,true);
 assert.equal(execution.success,true);assert.equal(execution.result.structuredContent.ownerSessionId,f.child);
 await assert.rejects(broker.execute(f.gid,ticket.ticketId,true),/expired|not found/i);
 const view=await w.invoke(f.gid,f.child,'workspace_read_file',{path:args.path});assert.match(view.text,/BROKER_WORKSPACE/);
 if(runtimeAvailable){
  const run=await broker.prepare(f.gid,'workspace_run_script',{path:args.path,runtime:'node'},{sessionId:f.child});
  const exec=await broker.execute(f.gid,run.ticketId,true);
  const receipt=inspectToolOutcome({pluginId:'LocalComputer',toolName:'workspace_run_script',execution:exec});
  assert.ok(receipt.outcome.sessionId);const id=receipt.outcome.sessionId;
  const result=await waitFor(async()=>{
   const p=await broker.prepare(f.gid,'session_status',{session_id:id,include_output_tail:true},{sessionId:f.child});
   const e=await broker.execute(f.gid,p.ticketId,true);const x=e.result.structuredContent;return x.completed?x:null;
  });assert.equal(result.exit_code,0);assert.match(result.output_tail.stdout,/BROKER_WORKSPACE/);
 }
});
