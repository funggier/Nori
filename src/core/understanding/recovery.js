import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {UnderstandingStore} from './store.mjs';
import {verifyWorkHistory,workHistorySequence} from './work-history.js';
import {verifySessionAnalysisSlots} from './session-analysis-slots.js';
const mainName='understanding.sqlite',markerName='recovery-hold.json';
const backupName=/^backup-\d{13}-[a-f0-9-]{36}\.sqlite$/;
const failure=(message,status=503)=>Object.assign(new Error(message),{status});
function fileHash(file){
 const fd=fs.openSync(file,'r'),h=crypto.createHash('sha256'),b=Buffer.allocUnsafe(1024*1024);
 try{let n;while((n=fs.readSync(fd,b,0,b.length,null)))h.update(b.subarray(0,n));return h.digest('hex')}
 finally{fs.closeSync(fd)}
}
function syncFile(file){const fd=fs.openSync(file,'r+');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
function atomicJson(file,value){
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});syncFile(temp);fs.renameSync(temp,file)}
 finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true})}
}
function validateDatabase(db,{full=true}={}){
 const rows=db.prepare(full?'PRAGMA integrity_check':'PRAGMA quick_check').all();
 if(rows.length!==1||Object.values(rows[0])[0]!=='ok')throw failure('Understanding database integrity check failed');
 const store=Object.assign(Object.create(UnderstandingStore.prototype),{db});
 for(const project of store.listProjects()){
  if(full)store.verifyProject(project.project_id);
  else store.readCurrent(project.project_id);
 }
 const slots=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='analysis_slots'").get();
 if(slots)for(const row of db.prepare('SELECT body,digest FROM analysis_slots').all()){
  if(crypto.createHash('sha256').update(row.body).digest('hex')!==row.digest)throw failure('Understanding Analysis checksum mismatch');
  JSON.parse(row.body);
 }
 const pending=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='understanding_pending'").get();
 if(pending)for(const row of db.prepare('SELECT turn_id,body,digest FROM understanding_pending').all()){
  if(crypto.createHash('sha256').update(row.body).digest('hex')!==row.digest)throw failure('Understanding pending source checksum mismatch');
  if(JSON.parse(row.body).turnId!==row.turn_id)throw failure('Understanding pending source checksum mismatch');
 }
 const archive=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='legacy_task_archive'").get();
 if(archive)for(const row of db.prepare('SELECT id,body,digest FROM legacy_task_archive').all()){
  if(crypto.createHash('sha256').update(row.body).digest('hex')!==row.digest||JSON.parse(row.body).id!==row.id)throw failure('Legacy Task archive checksum mismatch');
 }
 verifyWorkHistory(db);
 verifySessionAnalysisSlots(db);
 return true;
}
function inspectFile(file){
 const db=new DatabaseSync(path.toNamespacedPath(file),{readOnly:true});
 try{return validateDatabase(db)}finally{db.close()}
}
const recoveryDir=dir=>path.join(dir,'Recovery');
function listBackups(dir){
 const folder=recoveryDir(dir);
 if(!fs.existsSync(folder))return [];
 return fs.readdirSync(folder).filter(name=>backupName.test(name)).sort().reverse().flatMap(name=>{
  try{
   const manifest=JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'));
   if(manifest.file!==name||!/^[a-f0-9]{64}$/.test(manifest.sha256)||!Number.isSafeInteger(manifest.revision))return [];
   return [{...manifest,name}];
  }catch{return []}
 });
}
export function recoveryState(dir){
 const marker=path.join(dir,markerName);
 if(!fs.existsSync(marker))return null;
 const result=JSON.parse(fs.readFileSync(marker,'utf8'));
 if(!['restoring','review_required','acknowledged'].includes(result.state)||!backupName.test(result.backup)||
  !/^quarantine-[a-f0-9-]{36}$/.test(result.quarantine))throw failure('Recovery marker is invalid; manual inspection required');
 return result;
}
function checkBackupBytes(dir,entry){
 const file=path.join(recoveryDir(dir),entry.name);
 if(fileHash(file)!==entry.sha256)throw failure('Recovery backup digest mismatch');
 return file;
}
function verifyBackup(dir,entry){
 const file=checkBackupBytes(dir,entry);inspectFile(file);return file;
}
function hasRecoveryArtifacts(dir){
 const folder=recoveryDir(dir);
 return fs.existsSync(folder)&&fs.readdirSync(folder).some(name=>backupName.test(name)||backupName.test(name.replace(/\.json$/,''))||/^quarantine-/.test(name));
}
function intactBackups(dir,entries=listBackups(dir)){
 return entries.filter(entry=>{try{checkBackupBytes(dir,entry);return true}catch{return false}});
}
export function createRecoveryBackup(store,{force=false,intervalMs=60000,retain=3}={}){
 const dir=store.dataDir,folder=recoveryDir(dir);
 const revision=store.readCurrent('sessiongroup').revision,workRevision=store.readCurrent('work-checkpoints').revision;
 const workEventSequence=workHistorySequence(store.db);
 // Child semantic and work projects share the physical DB but can advance
 // without changing the legacy Group heads or work event sequence.
 const otherHeads=store.listProjects().filter(p=>!['sessiongroup','work-checkpoints'].includes(p.project_id))
  .map(p=>[p.project_id,p.current_revision]).sort((a,b)=>a[0].localeCompare(b[0]));
 const scopedHeadsDigest=otherHeads.length?crypto.createHash('sha256').update(JSON.stringify(otherHeads)).digest('hex'):null;
 const candidates=listBackups(dir),existing=intactBackups(dir,candidates);
 if(!force&&existing.length===candidates.length&&existing.length&&Date.now()-Date.parse(existing[0].createdAt)<intervalMs&&workEventSequence===(existing[0].workEventSequence??0)&&workRevision===(existing[0].workRevision??0)&&scopedHeadsDigest===(existing[0].scopedHeadsDigest??null)&&revision>=existing[0].revision&&revision-existing[0].revision<3&&!(existing[0].revision===0&&revision>0))
  return {created:false,backup:existing[0]};
 fs.mkdirSync(folder,{recursive:true});
 const file='backup-'+Date.now()+'-'+crypto.randomUUID()+'.sqlite',temp=path.join(folder,file+'.tmp'),target=path.join(folder,file);
 try{
  // SQLite opens the destination itself, so pass the extended Windows path to its VFS.
  store.db.prepare('VACUUM INTO ?').run(path.toNamespacedPath(temp));
  syncFile(temp);inspectFile(temp);
  const manifest={file,sha256:fileHash(temp),revision,workRevision,workEventSequence,...(scopedHeadsDigest?{scopedHeadsDigest}:{}),createdAt:new Date().toISOString()};
  fs.renameSync(temp,target);atomicJson(target+'.json',manifest);
  // Corrupt copies do not count against the retention quota; preserve them for inspection.
  const valid=intactBackups(dir),keep=new Set([file,...valid.filter(x=>x.name!==file).slice(0,Math.max(2,retain)-1).map(x=>x.name)]);
  const marker=recoveryState(dir);
  if(marker&&marker.state!=='acknowledged')keep.add(marker.backup);
  for(const old of valid.filter(x=>!keep.has(x.name))){
   fs.rmSync(path.join(folder,old.name+'.json'),{force:true});fs.rmSync(path.join(folder,old.name),{force:true});
  }
  return {created:true,backup:manifest};
 }finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true})}
}
function completeRestore(dir,state){
 const entry=listBackups(dir).find(x=>x.name===state.backup);
 if(!entry)throw failure('Recovery backup missing; retained files require manual inspection');
 const source=verifyBackup(dir,entry),folder=recoveryDir(dir),quarantine=path.join(folder,state.quarantine);
 fs.mkdirSync(quarantine,{recursive:true});
 // Preserve original database/WAL/SHM. Interrupted restore is resumable;
 // if the main copy is already restored, leave it in place.
 const main=path.join(dir,mainName);
 const restored=fs.existsSync(main)&&fileHash(main)===entry.sha256;
 for(const name of [mainName,mainName+'-wal',mainName+'-shm']){
  const file=path.join(dir,name),dest=path.join(quarantine,name);
  if(!fs.existsSync(file)||(restored&&name===mainName))continue;
  if(fs.existsSync(dest))throw failure('Recovery quarantine already contains a conflicting file; manual inspection required');
  fs.renameSync(file,dest);
 }
 if(!restored){
  const temp=main+'.'+crypto.randomUUID()+'.restore';
  try{fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL);syncFile(temp);if(fileHash(temp)!==entry.sha256)throw failure('Restored copy digest mismatch');fs.renameSync(temp,main)}
  finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true})}
 }
 const next={...state,state:'review_required',restoredAt:new Date().toISOString(),restoredRevision:entry.revision,
  notice:'Restored a verified older backup. Recent analysis, receipts or revisions may be missing. Inspect real effects before allowing mutations.'};
 atomicJson(path.join(dir,markerName),next);return next;
}
function corrupt(error){
 return error.code==='INTEGRITY'||/database disk image is malformed|file is not a database|database integrity check failed|checksum mismatch|invalid digest|points to an absent revision|Broken chain/i.test(error.message);
}
export function openRecoverableUnderstanding(dataDir){
 fs.mkdirSync(dataDir,{recursive:true});
 const state=recoveryState(dataDir);
 if(state?.state==='restoring')completeRestore(dataDir,state);
 const main=path.join(dataDir,mainName);
 let store;
 try{
  if(!fs.existsSync(main)&&(state||hasRecoveryArtifacts(dataDir)))throw failure('Understanding database integrity check failed: main file is missing');
  store=new UnderstandingStore({dataDir});validateDatabase(store.db,{full:false});return store;
 }catch(error){
  try{store?.close()}catch{}
  if(!corrupt(error))throw error;
  if(recoveryState(dataDir)?.state==='review_required')throw failure('Restored database also failed integrity check; retained backup and quarantine require manual inspection');
  const entry=listBackups(dataDir).find(item=>{try{verifyBackup(dataDir,item);return true}catch{return false}});
  if(!entry)throw failure('Understanding database is corrupt and no verified backup is available; original files retained.');
  const next={state:'restoring',backup:entry.name,quarantine:'quarantine-'+crypto.randomUUID(),startedAt:new Date().toISOString()};
  atomicJson(path.join(dataDir,markerName),next);completeRestore(dataDir,next);
  store=new UnderstandingStore({dataDir});
  try{validateDatabase(store.db,{full:true});return store}catch(error){store.close();throw error}
 }
}
export function acknowledgeRecovery(dir,note){
 const state=recoveryState(dir);
 if(state?.state!=='review_required'||typeof note!=='string'||!note.trim())throw failure('Recovery review and an explicit note are required',400);
 const next={...state,state:'acknowledged',reviewedAt:new Date().toISOString(),reviewNote:note.trim().slice(0,500)};
 atomicJson(path.join(dir,markerName),next);return next;
}
export function backupStatus(dir){const entries=listBackups(dir),valid=intactBackups(dir,entries),names=new Set(valid.map(x=>x.name));return {recovery:recoveryState(dir),backups:valid.map(({file,revision,createdAt,sha256})=>({file,revision,createdAt,sha256})),damagedBackups:entries.filter(x=>!names.has(x.name)).map(({file,revision})=>({file,revision}))}}
