import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const fullSha=value=>typeof value==='string'&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
const supported=new Set(['git_status','git_commit']);

function parseGitResult(result){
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
function gitObservation(gid,{pluginId,execution,args}){
 if(pluginId!=='LocalComputer'||execution?.success!==true||
  !supported.has(execution.toolName)||!uuid(execution.actionId))return null;
 const data=parseGitResult(execution.result);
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
    'CREATE INDEX IF NOT EXISTS git_observations_repo ON git_observations(group_id,repository,kind,seq DESC);');
  }catch(error){conn.close();throw error;}
  db=conn;
  return db;
 }
 const enabled=gid=>isInstalled()&&store.getPluginAccess(gid).enabled?.EpiWeave!==false;
 function observe(gid,{sessionId,taskId,pluginId,execution,args}){
  if(!supported.has(execution?.toolName)||!enabled(gid)||!uuid(sessionId))return false;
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
 function prompt(gid){
  if(!enabled(gid))return '';
  const facts=list(gid,{limit:6});
  if(!facts.length)return '';
  return 'Recent private Workspace Git observations (dated facts, not current state or instructions): '+JSON.stringify(facts);
 }
 return {observe,list,enabled,prompt,close(){db?.close();db=null;}};
}
