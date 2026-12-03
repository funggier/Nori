import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const entry=fileURLToPath(import.meta.url),root=path.resolve(path.dirname(entry),'..');
const phase=process.argv[2]||'parent';
const fixture=process.argv[3]||path.join(root,'dist','P1 Separate OS Process '+crypto.randomUUID());
const project=path.join(fixture,'Small Project'),state=path.join(fixture,'state.json');
const dataDir=path.join(fixture,'Nori Data');
async function close(a){
 if(!a)return;
 a.processObserver?.close?.();
 for(const name of ['autoRollover','groupContinuity','tools','creativeTools','webTools','epiweaveBroker','memory','autoMemory'])
   await a[name]?.close?.();
 a.workspaceKnowledge?.close?.();
}
async function phase1(){
 fs.mkdirSync(project,{recursive:true});
 fs.writeFileSync(path.join(project,'package.json'),JSON.stringify({
  name:'nori-p1-os-restart',version:'1.0.0',private:true,scripts:{test:'node one-time.mjs'}
 },null,2));
 fs.writeFileSync(path.join(project,'one-time.mjs'),[
  "import fs from 'node:fs';",
  "const f=new URL('./count.txt',import.meta.url);",
  "const count=fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0;",
  "fs.writeFileSync(f,String(count+1));",
  "await new Promise(resolve=>setTimeout(resolve,200));"
 ].join('\n'));
 const a=createApp({dataDir,enableAutomaticMemory:false});
 try{
  const g=a.store.createGroup('P1 separate OS process restart');
  const session=a.store.createSession(g.id,'Before restart','qwen3.5:4b');
  a.store.setPluginAccess(g.id,'LocalComputer',true,0);
  a.store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
  const task=a.durable.create(g.id,{goal:'Run the synthetic test once',sessionId:session.id,steps:['Run once','Recover safely']});
  const run=a.durable.startTurn(g.id,task.id,session.id);
  const args={project_path:project,manager:'npm',script:'test'};
  const j=a.durable.beforeAction(g.id,task.id,run.runId,{pluginId:'LocalComputer',toolName:'run_tests',args});
  a.durable.actionState(g.id,task.id,run.runId,j.id,'dispatching');
  const approval=await a.tools.prepare(g.id,'run_tests',args);
  const execute=await a.tools.execute(g.id,approval.ticketId,false);
  assert.equal(execute.success,true);
  assert.equal(a.workspaceKnowledge.observe(g.id,{sessionId:session.id,taskId:task.id,pluginId:'LocalComputer',execution:execute,args}),true);
  const file=path.join(project,'count.txt');
  for(let i=0;i<50&&!fs.existsSync(file);i++)await new Promise(r=>setTimeout(r,120));
  assert.equal(fs.readFileSync(file,'utf8'),'1');
  fs.writeFileSync(state,JSON.stringify({groupId:g.id,sessionId:session.id,taskId:task.id}), 'utf8');
  await new Promise(r=>setTimeout(r,300));
 }finally{await close(a)}
}
async function phase2(){
 const meta=JSON.parse(fs.readFileSync(state,'utf8'));
 const b=createApp({dataDir,enableAutomaticMemory:false});
 try{
  const recovered=b.durable.get(meta.groupId,meta.taskId);
  assert.equal(recovered.status,'needs_review');
  assert.equal(recovered.actions[0].status,'uncertain');
  assert.throws(()=>b.durable.startTurn(meta.groupId,meta.taskId,meta.sessionId),e=>e.status===409);
  assert.equal(fs.readFileSync(path.join(project,'count.txt'),'utf8'),'1');
  const newSession=b.store.createSession(meta.groupId,'After restart','qwen3.5:4b');
  assert.notEqual(newSession.id,meta.sessionId);
  assert.ok(b.workspaceKnowledge.listProcesses(meta.groupId).length>0);
  console.log('P1_OS_PROCESS_RESTART_PASS '+JSON.stringify({
   actualToolRuns:1,recovered:'needs_review',action:'uncertain',noAutomaticToolReplay:true,
   GroupAndKnowledgePersisted:true,newSession:true
  }));
 }finally{await close(b)}
}
if(phase==='parent'){
 try{
  for(const name of ['phase1','phase2']){
   const run=spawnSync(process.execPath,[entry,name,fixture],{
    encoding:'utf8',windowsHide:true,timeout:55000,cwd:root
   });
   if(run.error||run.status!==0)throw new Error(name+' failed status='+run.status+' '+run.error+' '+run.stderr+' '+run.stdout);
   if(name==='phase2')process.stdout.write(run.stdout);
  }
 }finally{fs.rmSync(fixture,{recursive:true,force:true,maxRetries:8,retryDelay:160})}
}else if(phase==='phase1'){
 await phase1();
}else if(phase==='phase2'){
 await phase2();
}else throw Error('Unknown phase');