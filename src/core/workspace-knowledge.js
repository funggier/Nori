import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {safeExcerpt} from './understanding/structured.js';
import {relatedWorkspaceCandidates,persistWorkspaceSynthesis,workspaceSourceRoots} from './workspace-synthesis.js';
import {initWorkspaceAssessments,eligibleWorkspaceAssessment,persistWorkspaceAssessments,workspaceAssessmentSummary} from './workspace-assessments.js';
import {initWorkspaceLearning,persistWorkspaceCandidates,searchWorkspaceCandidates,queueWorkspaceOutcome,pendingWorkspaceOutcomes,queueWorkspaceDialogue,pendingWorkspaceDialogue,backfillWorkspaceDialogue,queueWorkspaceObservation} from './workspace-learning.js';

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
 const cursorKey=crypto.randomBytes(32);
 function encodeCursor(gid,type,seq){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',cursorKey,iv);
  const bytes=Buffer.concat([cipher.update(JSON.stringify([gid,type,seq])),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64url');
 }
 function decodeCursor(gid,type,token){
  if(typeof token!=='string'||token.length<35||token.length>200)throw Object.assign(new Error('Invalid Knowledge cursor'),{status:400});
  try{
   const data=Buffer.from(token,'base64url');
   if(data.length<29)throw Error('short cursor');
   const decipher=crypto.createDecipheriv('aes-256-gcm',cursorKey,data.subarray(0,12));
   decipher.setAuthTag(data.subarray(12,28));
   const value=JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8'));
   if(!Array.isArray(value)||value.length!==3||value[0]!==gid||value[1]!==type||
    !Number.isSafeInteger(value[2])||value[2]<1)throw Error('wrong cursor scope');
   return value[2];
  }catch{throw Object.assign(new Error('Invalid Knowledge cursor'),{status:400});}
 }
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
  try{initWorkspaceLearning(conn);initWorkspaceAssessments(conn);}catch(error){conn.close();throw error;}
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
  conn.exec('BEGIN IMMEDIATE');
  try{
  const changed=conn.prepare("UPDATE process_observations SET status=?,exit_code=?,end_action_id=?,finished_at=? "+
   "WHERE group_id=? AND process_session_id=? AND status='started' AND started_at=? AND started_at<=?")
   .run(status,code,execution.actionId,run.completed_at,gid,run.session_id,run.started_at,run.completed_at).changes>0;
  if(changed){
   const row=conn.prepare('SELECT repository,kind,status,exit_code,start_action_id,end_action_id,session_id,started_at,finished_at FROM process_observations WHERE group_id=? AND process_session_id=?').get(gid,run.session_id);
   queueWorkspaceObservation(conn,gid,{sessionId:row.session_id,actionId:row.end_action_id,receipt:{kind:'process',operation:row.kind,status:row.status,exitCode:row.exit_code,repositoryId:row.repository,startActionId:row.start_action_id,endActionId:row.end_action_id,startedAt:row.started_at,finishedAt:row.finished_at,meaning:'Terminal process receipt, not proof of test assertions or task success'}});
  }
  conn.exec('COMMIT');return changed;
  }catch(error){conn.exec('ROLLBACK');throw error;}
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
  conn.exec('BEGIN IMMEDIATE');
  try{
  const changed=Number(conn.prepare(
   'INSERT OR IGNORE INTO git_observations(group_id,repository,kind,head,previous_head,clean,includes_untracked,'+
   'action_id,session_id,task_id,observed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
   .run(gid,fact.repository,fact.kind,fact.head,fact.previousHead,fact.clean,fact.includesUntracked,
    execution.actionId,sessionId,uuid(taskId)?taskId:null,new Date().toISOString()).changes)>0;
  if(changed)queueWorkspaceObservation(conn,gid,{sessionId,actionId:execution.actionId,receipt:{kind:'git',operation:fact.kind,repositoryId:fact.repository,head:fact.head,previousHead:fact.previousHead,clean:fact.clean===null?null:!!fact.clean,actionId:execution.actionId,meaning:'Historical observation, not live repository state'}});
  conn.exec('COMMIT');return changed;
  }catch(error){conn.exec('ROLLBACK');throw error;}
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
 // Read-only, Group-scoped search; latest means latest RECORDED evidence, never live state.
 function query(gid,{view='history',kind='all',repo='',status='all',limit=30,beforeGit=null,beforeProcess=null}={}){
  store.getGroup(gid);
  const invalid=()=>Object.assign(new Error('Invalid Workspace Knowledge filter'),{status:400});
  if(!['history','latest'].includes(view)||!['all','git_status','git_commit','test','build'].includes(kind)||
   !['all','started','passed','failed','terminated'].includes(status)||
   (repo&&!/^[0-9a-f]{8,64}$/i.test(repo))||
   !Number.isSafeInteger(limit)||limit<1||limit>100||
   [beforeGit,beforeProcess].some(v=>v!==null&&(typeof v!=='string'||v.length>200))||
   (view==='latest'&&(beforeGit!==null||beforeProcess!==null)))throw invalid();
  const options={view,kind,repo:repo.toLowerCase(),status,limit};
  if(!db&&!fs.existsSync(filename))return {...options,observations:[],processes:[],
   next:{git:null,process:null}};
  const conn=open();
  function get(table,type,before){
   if(type==='git'&&(!['all','git_status','git_commit'].includes(kind)||status!=='all'))return {rows:[],next:null};
   if(type==='process'&&!['all','test','build'].includes(kind))return {rows:[],next:null};
   const conditions=['group_id=?'],params=[gid];
   if(repo){conditions.push('repository LIKE ?');params.push(repo+'%');}
   if(kind!=='all'){conditions.push('kind=?');params.push(kind);}
   if(type==='process'&&status!=='all'){conditions.push('status=?');params.push(status);}
   if(before!==null){conditions.push('seq<?');params.push(before);}
   const where=' WHERE '+conditions.join(' AND ');
   const fields=type==='git'
    ?'seq,repository,kind,head,previous_head,clean,includes_untracked,action_id,session_id,task_id,observed_at'
    :'seq,repository,kind,status,exit_code,start_action_id,end_action_id,session_id,task_id,started_at,finished_at';
   const sql=view==='latest'
    ?'SELECT '+fields+' FROM (SELECT '+fields+', ROW_NUMBER() OVER(PARTITION BY repository,kind ORDER BY seq DESC) AS rank FROM '+table+where+') WHERE rank=1 ORDER BY seq DESC LIMIT ?'
    :'SELECT '+fields+' FROM '+table+where+' ORDER BY seq DESC LIMIT ?';
   const results=conn.prepare(sql).all(...params,limit+1);
   return {rows:results.slice(0,limit),next:results.length>limit?results[limit-1].seq:null};
  }
  const git=get('git_observations','git',beforeGit===null?null:decodeCursor(gid,'git',beforeGit));
  const process=get('process_observations','process',beforeProcess===null?null:decodeCursor(gid,'process',beforeProcess));
  return {...options,observations:git.rows.map(row=>({
   repositoryId:row.repository,kind:row.kind,head:row.head,previousHead:row.previous_head,
   clean:row.clean===null?null:row.clean===1,
   includesUntracked:row.includes_untracked===null?null:row.includes_untracked===1,
   source:{tool:row.kind,actionId:row.action_id,sessionId:row.session_id,
    taskId:row.task_id,observedAt:row.observed_at}
  })),processes:process.rows.map(row=>({
   repositoryId:row.repository,kind:row.kind,status:row.status,exitCode:row.exit_code,
   source:{startActionId:row.start_action_id,endActionId:row.end_action_id,
    sessionId:row.session_id,taskId:row.task_id,startedAt:row.started_at,
    finishedAt:row.finished_at}
  })),next:{git:git.next===null?null:encodeCursor(gid,'git',git.next),
   process:process.next===null?null:encodeCursor(gid,'process',process.next)}};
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
 function learn(gid,proposals,recent,toolSources=[],historySources=[]){
  store.getGroup(gid);
  if(!enabled(gid)||!Array.isArray(proposals)||(!proposals.length&&!toolSources.length&&!historySources.length&&!recent.length))return {accepted:0,added:0,linked:0};
  return persistWorkspaceCandidates(open(),gid,proposals,recent,toolSources,historySources);
 }
 // Only a scoped, assessed reusable hypothesis is eligible for explicit transfer.
 // No source excerpts, raw observations or process paths are exported.
 function transfer(gid,id){
  store.getGroup(gid);
  if(!enabled(gid)||!uuid(id)||(!db&&!fs.existsSync(filename)))return null;
  const conn=open(),r=conn.prepare('SELECT id,category,title,insight,conditions,status FROM workspace_learning WHERE group_id=? AND id=?').get(gid,id);
  if(!r||r.status!=='hypothesis'||!['architecture','procedure','troubleshooting','design','experiment','principle'].includes(r.category))return null;
  const assessment=workspaceAssessmentSummary(conn,gid,id);
  // Inherited concerns warn the operator and fence older approvals, but cannot
  // supply the direct evidence required to share this particular hypothesis.
  if(!assessment||!Object.keys(assessment.distinctRootsByRelation).length||!workspaceSourceRoots(conn,gid,id).size)return null;
  const fields=[r.title,r.insight,r.conditions];
  if(fields.some(v=>v&&(!safeExcerpt(v)||/(?:[a-z]:[\\/]|\\\\[^\\]|\/(?:home|Users|mnt|var|tmp)\/)/i.test(v))))return null;
  const preview={candidateId:id,title:r.title,insight:r.insight,conditions:r.conditions,assessment:assessment.state,distinctRootsByRelation:assessment.distinctRootsByRelation};
  return {...preview,revision:crypto.createHash('sha256').update(JSON.stringify(preview)).digest('hex')};
 }
 function search(gid,query,limit=8){
  store.getGroup(gid);
  if(!enabled(gid)||(!db&&!fs.existsSync(filename)))return [];
  return searchWorkspaceCandidates(open(),gid,query,limit).map(row=>({...row,assessment:workspaceAssessmentSummary(open(),gid,row.id,{details:true}),transfer:transfer(gid,row.id)}));
 }
 function queueOutcome(gid,details){store.getGroup(gid);return enabled(gid)&&queueWorkspaceOutcome(open(),gid,details);}
 function pendingOutcomes(gid){store.getGroup(gid);return enabled(gid)&&(db||fs.existsSync(filename))?pendingWorkspaceOutcomes(open(),gid):[];}
 function queueDialogue(gid,recent){store.getGroup(gid);return enabled(gid)?queueWorkspaceDialogue(open(),gid,recent):0;}
 function pendingDialogue(gid,recent=[]){store.getGroup(gid);return enabled(gid)&&(db||fs.existsSync(filename))?pendingWorkspaceDialogue(open(),gid,recent):[];}
 function backfill(gid){store.getGroup(gid);return enabled(gid)?backfillWorkspaceDialogue(open(),gid,store):{added:0,complete:false};}
 function related(gid,recent){store.getGroup(gid);return enabled(gid)&&(db||fs.existsSync(filename))?relatedWorkspaceCandidates(open(),gid,recent).map(row=>({...row,assessment:workspaceAssessmentSummary(open(),gid,row.id)})):[];}
 function synthesize(gid,proposals,pool){store.getGroup(gid);return enabled(gid)&&Array.isArray(proposals)&&proposals.length?persistWorkspaceSynthesis(open(),gid,proposals,pool):{added:0,rejected:0};}
 function canAssess(gid,pool,sources){store.getGroup(gid);return enabled(gid)&&eligibleWorkspaceAssessment(open(),gid,pool,sources);}
 function assess(gid,proposals,pool,sources){store.getGroup(gid);return enabled(gid)?persistWorkspaceAssessments(open(),gid,proposals,pool,sources):{added:0,rejected:0};}
 return {observe,list,listProcesses,query,learn,search,transfer,canAssess,assess,queueOutcome,pendingOutcomes,queueDialogue,pendingDialogue,backfill,related,synthesize,pendingForStart,enabled,prompt,close(){db?.close();db=null;}};
}
