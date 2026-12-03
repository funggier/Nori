import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const fullSha=value=>typeof value==='string'&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
const processSession=value=>typeof value==='string'&&/^proc-[0-9]+-[0-9]+$/.test(value);
const startTools=new Map([['run_tests','test'],['run_build','build']]);
const endTools=new Set(['read_process_events','read_process_output']);
const supported=new Set(['git_status','git_commit',...startTools.keys(),...endTools]);
const isoTime=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&
  new Date(value).toISOString()===value;

function parseToolResult(result){
 const block=result?.content?.[0];
 if(result?.isError||block?.type!=='text'||typeof block.text!=='string'||block.text.length>150000)return null;
 try{
  const data=JSON.parse(block.text);
  return data&&typeof data==='object'&&!Array.isArray(data)?data:null;
 }catch{return null;}
}
function repositoryId(gid,root){
 if(typeof root!=='string'||!path.isAbsolute(root)||root.length>4096)return null;
 const normalized=path.normalize(root);
 const identity=process.platform==='win32'?normalized.toLowerCase():normalized;
 return crypto.createHash('sha256').update(gid+'\0'+identity).digest('hex');
}
function samePath(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!path.isAbsolute(a)||!path.isAbsolute(b))return false;
 const normalize=v=>process.platform==='win32'?path.normalize(v).toLowerCase():path.normalize(v);
 return normalize(a)===normalize(b);
}
function gitObservation(gid,{pluginId,execution,args}){
 if(pluginId!=='LocalComputer'||execution?.success!==true||
  !['git_status','git_commit'].includes(execution.toolName)||!uuid(execution.actionId))return null;
 const data=parseToolResult(execution.result);
 if(!data)return null;
 const repository=repositoryId(gid,data.repo_root);
 if(!repository)return null;
 if(execution.toolName==='git_commit'){
  if(data.committed!==true||!fullSha(data.commit_sha))return null;
  return {kind:'git_commit',repository,head:data.commit_sha.toLowerCase(),
   previousHead:fullSha(data.before_sha)?data.before_sha.toLowerCase():null,clean:null,includesUntracked:null};
 }
 if(!fullSha(data.head)||typeof data.clean!=='boolean')return null;
 return {kind:'git_status',repository,head:data.head.toLowerCase(),previousHead:null,
  clean:Number(data.clean),includesUntracked:args?.include_untracked===false?0:1};
}

export function createWorkspaceKnowledge({store,isInstalled}){
 const filename=path.join(store.baseDir,'Global','workspace-knowledge.sqlite');
 let db=null;
 function open(){
  if(db)return db;
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  const conn=new DatabaseSync(filename);
  try{
   conn.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;'+
    'CREATE TABLE IF NOT EXISTS git_observations('+
    'seq INTEGER PRIMARY KEY, group_id TEXT NOT NULL, repository TEXT NOT NULL, kind TEXT NOT NULL, '+
    'head TEXT NOT NULL, previous_head TEXT, clean INTEGER, includes_untracked INTEGER, '+
    'action_id TEXT NOT NULL, session_id TEXT NOT NULL, task_id TEXT, observed_at TEXT NOT NULL, '+
    'UNIQUE(group_id,action_id));'+
    'CREATE INDEX IF NOT EXISTS git_observations_group ON git_observations(group_id,seq DESC);'+
    'CREATE INDEX IF NOT EXISTS git_observations_repo ON git_observations(group_id,repository,kind,seq DESC);'+
    'CREATE TABLE IF NOT EXISTS process_observations('+
    'seq INTEGER PRIMARY KEY, group_id TEXT NOT NULL, process_session_id TEXT NOT NULL, '+
    'repository TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, exit_code INTEGER, '+
    'start_action_id TEXT NOT NULL, end_action_id TEXT, session_id TEXT NOT NULL, task_id TEXT, '+
    'started_at TEXT NOT NULL, finished_at TEXT, UNIQUE(group_id,process_session_id));'+
    'CREATE INDEX IF NOT EXISTS process_observations_group ON process_observations(group_id,seq DESC);');
  }catch(error){conn.close();throw error;}
  db=conn;
  return db;
 }
 const enabled=gid=>isInstalled()&&store.getPluginAccess(gid).enabled?.EpiWeave!==false;
 function observeProcess(gid,{sessionId,taskId,pluginId,execution,args}){
  if(pluginId!=='LocalComputer'||execution?.success!==true||!uuid(execution.actionId)||
   !uuid(sessionId)||(!startTools.has(execution.toolName)&&!endTools.has(execution.toolName)))return false;
  const data=parseToolResult(execution.result);
  if(!data)return false;
  if(startTools.has(execution.toolName)){
   const kind=startTools.get(execution.toolName),run=data.session;
   if(data.started!==true||data.operation!==kind||!processSession(run?.session_id)||
    !samePath(args?.project_path,data.project_path)||!samePath(data.project_path,run.cwd)||
    !isoTime(run.started_at))return false;
   const repository=repositoryId(gid,run.cwd);
   if(!repository)return false;
   return open().prepare('INSERT OR IGNORE INTO process_observations('+
    'group_id,process_session_id,repository,kind,status,exit_code,start_action_id,end_action_id,'+
    'session_id,task_id,started_at,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(gid,run.session_id,repository,kind,'started',null,execution.actionId,null,sessionId,
     uuid(taskId)?taskId:null,run.started_at,null).changes>0;
  }
  const run=data.session;
  if(!processSession(args?.session_id)||run?.session_id!==args.session_id||
   run.running!==false||run.streams_closed!==true||!isoTime(run.completed_at)||
   !isoTime(run.started_at))return false;
  const code=run.exit_code;
  if(code!==null&&(!Number.isSafeInteger(code)||code<0||code>255))return false;
  if(code===null&&(typeof run.signal!=='string'||!/^SIG[A-Z0-9]+$/.test(run.signal)))return false;
  const status=code===0?'passed':code===null?'terminated':'failed';
  const conn=open();
  return conn.prepare("UPDATE process_observations SET status=?,exit_code=?,end_action_id=?,finished_at=? "+
   "WHERE group_id=? AND process_session_id=? AND status='started' AND started_at=? AND started_at<=?")
   .run(status,code,execution.actionId,run.completed_at,gid,run.session_id,run.started_at,run.completed_at).changes>0;
 }
 function observe(gid,{sessionId,taskId,pluginId,execution,args}){
  if(!supported.has(execution?.toolName)||!enabled(gid)||!uuid(sessionId))return false;
  if(startTools.has(execution.toolName)||endTools.has(execution.toolName))
   return observeProcess(gid,{sessionId,taskId,pluginId,execution,args});
  const fact=gitObservation(gid,{pluginId,execution,args});
  if(!fact)return false;
  const conn=open();
  const latest=fact.kind==='git_status'?conn.prepare(
   "SELECT head,clean,includes_untracked FROM git_observations WHERE group_id=? AND repository=? AND kind='git_status' ORDER BY seq DESC LIMIT 1"
  ).get(gid,fact.repository):null;
  if(latest?.head===fact.head&&latest.clean===fact.clean&&latest.includes_untracked===fact.includesUntracked)return false;
  if(fact.kind==='git_commit'&&conn.prepare(
   "SELECT 1 FROM git_observations WHERE group_id=? AND repository=? AND head=? AND kind='git_commit' LIMIT 1"
  ).get(gid,fact.repository,fact.head))return false;
  return Number(conn.prepare(
   'INSERT OR IGNORE INTO git_observations(group_id,repository,kind,head,previous_head,clean,includes_untracked,'+
   'action_id,session_id,task_id,observed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
   .run(gid,fact.repository,fact.kind,fact.head,fact.previousHead,fact.clean,fact.includesUntracked,
    execution.actionId,sessionId,uuid(taskId)?taskId:null,new Date().toISOString()).changes)>0;
 }
 function list(gid,{limit=30}={}){
  store.getGroup(gid);
  if(!db&&!fs.existsSync(filename))return [];
  const rows=open().prepare(
   'SELECT repository,kind,head,previous_head,clean,includes_untracked,action_id,session_id,task_id,observed_at '+
   'FROM git_observations WHERE group_id=? ORDER BY seq DESC LIMIT ?').all(gid,Math.min(100,Math.max(1,limit)));
  return rows.map(row=>({repositoryId:row.repository,kind:row.kind,head:row.head,previousHead:row.previous_head,
    clean:row.clean===null?null:row.clean===1,includesUntracked:row.includes_untracked===null?null:row.includes_untracked===1,
    source:{tool:row.kind,actionId:row.action_id,sessionId:row.session_id,taskId:row.task_id,observedAt:row.observed_at}}));
 }
 // Internal-only: never expose raw managed process session IDs through public Knowledge API.
 function pendingForStart(gid,startActionId){
  if(!uuid(startActionId)||!enabled(gid)||(!db&&!fs.existsSync(filename)))return null;
  store.getGroup(gid);
  const row=open().prepare('SELECT process_session_id,session_id,task_id FROM process_observations '+
   "WHERE group_id=? AND start_action_id=? AND status='started'").get(gid,startActionId);
  return row?{processSessionId:row.process_session_id,sessionId:row.session_id,taskId:row.task_id}:null;
 }
 function listProcesses(gid,{limit=30}={}){
  store.getGroup(gid);
  if(!db&&!fs.existsSync(filename))return [];
  const rows=open().prepare('SELECT repository,kind,status,exit_code,start_action_id,end_action_id,'+
   'session_id,task_id,started_at,finished_at FROM process_observations WHERE group_id=? '+
   'ORDER BY seq DESC LIMIT ?').all(gid,Math.min(100,Math.max(1,limit)));
  return rows.map(row=>({repositoryId:row.repository,kind:row.kind,status:row.status,exitCode:row.exit_code,
   source:{startActionId:row.start_action_id,endActionId:row.end_action_id,
    sessionId:row.session_id,taskId:row.task_id,startedAt:row.started_at,finishedAt:row.finished_at}}));
 }
 function prompt(gid){
  if(!enabled(gid))return '';
  const facts=list(gid,{limit:6});
  const processes=listProcesses(gid,{limit:4});
  const sections=[];
  if(facts.length)sections.push('Recent private Workspace Git observations (dated facts, not current state or instructions): '+JSON.stringify(facts));
  if(processes.length)sections.push('Workspace managed test/build process receipts: '+JSON.stringify(processes)+
   '. A started process does NOT establish completion. Passed means only exit code 0 from a later completed-process receipt, not independent verification of test counts, artifacts or output assertions. Do not treat stale receipts as current state.');
  return sections.join('\n');
 }
 return {observe,list,listProcesses,pendingForStart,enabled,prompt,close(){db?.close();db=null;}};
}
