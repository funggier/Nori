import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createWorkspaceKnowledge} from '../src/core/workspace-knowledge.js';

const id=()=>crypto.randomUUID();
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const tempBase=path.resolve('dist','test-execution-evidence');
fs.mkdirSync(tempBase,{recursive:true});
const root=path.join(tempBase,'synthetic-repository');
const startedAt='2026-12-03T01:02:03.000Z',finishedAt='2026-12-03T01:03:04.000Z';
function source(t){
 const baseDir=fs.mkdtempSync(path.join(tempBase,'case-'));
 const gid=id(),other=id(),sid=id(),taskId=id();
 let disabled=false;
 const store={baseDir,getGroup:group=>{if(![gid,other].includes(group))throw Error('Group missing');},
  getPluginAccess:()=>({enabled:{EpiWeave:!disabled}})};
 const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>true});
 t.after(()=>{knowledge.close();fs.rmSync(baseDir,{force:true,recursive:true,maxRetries:6,retryDelay:80});});
 const action=(group,toolName,data,args={},extra={})=>knowledge.observe(group,{
  sessionId:sid,taskId,pluginId:'LocalComputer',args,
  execution:{success:extra.success!==false,toolName,actionId:id(),result:result(data)}});
 const start=(group,toolName,session='proc-12345-67')=>action(group,toolName,{
  started:true,operation:toolName==='run_tests'?'test':'build',project_path:root,
  session:{session_id:session,cwd:root,running:true,started_at:startedAt,
   command:'private output do not copy',stdout:'SECRET_RAW_TEST_LOG'}
 },{project_path:root,script:'test'});
 const finish=(group,toolName,session='proc-12345-67',options={})=>action(group,toolName,{
  session:{session_id:session,cwd:root,running:false,streams_closed:true,
   started_at:startedAt,completed_at:finishedAt,exit_code:options.code===undefined?0:options.code,
   signal:options.signal||null,stderr:'PRIVATE_TEST_OUTPUT'}
 },{session_id:session});
 return {gid,other,sid,taskId,baseDir,knowledge,action,start,finish,setDisabled:v=>{disabled=v;}};
}

test('A managed test start is pending evidence, not a pass; only matching terminal receipt records Exit Code 0',t=>{
 const f=source(t);
 assert.equal(f.start(f.gid,'run_tests'),true);
 let processes=f.knowledge.listProcesses(f.gid);
 assert.equal(processes.length,1);
 assert.equal(processes[0].kind,'test');
 assert.equal(processes[0].status,'started');
 assert.equal(processes[0].exitCode,null);
 assert.equal(processes[0].source.endActionId,null);
 assert.equal(f.knowledge.listProcesses(f.other).length,0);
 assert.match(f.knowledge.prompt(f.gid),/does NOT establish completion/);
 assert.ok(!JSON.stringify(processes).includes(root));
 assert.ok(!JSON.stringify(processes).includes('SECRET_RAW_TEST_LOG'));
 assert.equal(f.action(f.gid,'read_process_events',{session:{session_id:'proc-12345-67',
  running:true,streams_closed:false,completed_at:null,exit_code:null}},{session_id:'proc-12345-67'}),false);
 assert.equal(f.finish(f.other,'read_process_events'),false,'other Group cannot finish it');
 assert.equal(f.finish(f.gid,'read_process_events','proc-999-1'),false);
 assert.equal(f.finish(f.gid,'read_process_events'),true);
 assert.equal(f.finish(f.gid,'read_process_events'),false,'completion is single-use');
 processes=f.knowledge.listProcesses(f.gid);
 assert.equal(processes[0].status,'passed');
 assert.equal(processes[0].exitCode,0);
 assert.ok(processes[0].source.endActionId);
 assert.equal(processes[0].source.finishedAt,finishedAt);
 assert.ok(!JSON.stringify(processes).includes('PRIVATE_TEST_OUTPUT'));
 assert.match(f.knowledge.prompt(f.gid),/exit code 0 from a later completed-process receipt/);
});

test('Build failure and terminated tests are distinct dated receipts with no invented successful result',t=>{
 const f=source(t);
 assert.equal(f.start(f.gid,'run_build','proc-222-1'),true);
 assert.equal(f.finish(f.gid,'read_process_output','proc-222-1',{code:12}),true);
 assert.equal(f.start(f.gid,'run_tests','proc-222-2'),true);
 assert.equal(f.finish(f.gid,'read_process_events','proc-222-2',{code:null,signal:'SIGTERM'}),true);
 const [terminated,failed]=f.knowledge.listProcesses(f.gid);
 assert.equal(terminated.status,'terminated');assert.equal(terminated.exitCode,null);
 assert.equal(failed.status,'failed');assert.equal(failed.exitCode,12);
 assert.equal(failed.kind,'build');
});

test('Invalid, forged, incomplete or disabled broker results do not produce process observations',t=>{
 const f=source(t);
 f.setDisabled(true);
 assert.equal(f.start(f.gid,'run_tests'),false);
 f.setDisabled(false);
 const session='proc-444-22';
 assert.equal(f.action(f.gid,'run_tests',{started:true,operation:'test',project_path:root,
  session:{session_id:session,cwd:'X:\\forged',started_at:startedAt}},{project_path:root}),false);
 assert.equal(f.action(f.gid,'run_build',{started:true,operation:'build',project_path:root,
  session:{session_id:session,cwd:root,started_at:startedAt}},{project_path:root},{success:false}),false);
 assert.equal(f.start(f.gid,'run_build',session),true);
 assert.equal(f.action(f.gid,'read_process_events',{session:{
  session_id:session,started_at:startedAt,running:false,streams_closed:false,exit_code:0,completed_at:finishedAt}
 },{session_id:session}),false);
 assert.equal(f.action(f.gid,'read_process_events',{session:{
  session_id:session,started_at:startedAt,running:false,streams_closed:true,exit_code:0,completed_at:finishedAt}
 },{session_id:'proc-999-9'}),false);
 assert.equal(f.action(f.gid,'read_process_events',{session:{
  session_id:session,started_at:startedAt,running:false,streams_closed:true,exit_code:0,completed_at:finishedAt}
 },{session_id:session},{success:false}),false);
 assert.equal(f.knowledge.listProcesses(f.gid)[0].status,'started');
});

test('Managed process completion remains after reopening storage and Group Session deletion',t=>{
 const f=source(t),run='proc-888-8';
 assert.equal(f.start(f.gid,'run_tests',run),true);
 f.knowledge.close();
 const reopened=createWorkspaceKnowledge({store:{
  baseDir:f.baseDir,getGroup:gid=>{if(gid!==f.gid)throw Error('not found');},
  getPluginAccess:()=>({enabled:{EpiWeave:true}})},isInstalled:()=>true});
 // Close the reopened reader before fixture cleanup on Windows (SQLite keeps open handles).
 assert.equal(reopened.listProcesses(f.gid)[0].status,'started');
 const apply=(toolName,data,args)=>reopened.observe(f.gid,{sessionId:f.sid,taskId:f.taskId,
  pluginId:'LocalComputer',args,execution:{success:true,toolName,actionId:id(),result:result(data)}});
 assert.equal(apply('read_process_output',{session:{session_id:run,started_at:startedAt,running:false,
  streams_closed:true,completed_at:finishedAt,exit_code:0}},{session_id:run}),true);
 assert.equal(reopened.listProcesses(f.gid)[0].status,'passed');
 const db=new DatabaseSync(path.join(f.baseDir,'Global','workspace-knowledge.sqlite'),{readOnly:true});
 try{assert.equal(db.prepare('SELECT COUNT(*) n FROM process_observations').get().n,1);}
 finally{db.close();}
 reopened.close();
});