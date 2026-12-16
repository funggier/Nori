// Offline, integrity-checked Nori Data snapshots for Self-Evolution (P3).
// NO live Core data capture and NO direct production restore at this stage.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {backup,DatabaseSync} from 'node:sqlite';

const idPattern=/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const hashFile=file=>{
 const hash=crypto.createHash('sha256');
 const fd=fs.openSync(file,'r');
 const buffer=Buffer.alloc(256*1024);
 try{
  for(;;){
   const count=fs.readSync(fd,buffer,0,buffer.length,null);
   if(!count)break;
   hash.update(buffer.subarray(0,count));
  }
 }finally{fs.closeSync(fd)}
 return hash.digest('hex');
};
const sqliteFile=/\.(?:sqlite3?|db)$/i;
const sqliteSidecar=/^(.*\.(?:sqlite3?|db))-(?:wal|shm|journal)$/i;
const existsDirectory=file=>fs.statSync(file,{throwIfNoEntry:false})?.isDirectory()===true;
const ensureId=id=>{if(typeof id!=='string'||!idPattern.test(id))throw new Error('Invalid snapshot ID');return id};
const isInside=(root,target)=>target.startsWith(root+path.sep);
function safeTree(root){
 const entries=[];
 function walk(folder){
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   const abs=path.join(folder,entry.name);
   const stat=fs.lstatSync(abs);
   // Symlink / junction / Windows reparse points must not escape the root.
   if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile()))
    throw new Error('Unsupported Data entry (link/special file): '+path.relative(root,abs));
   if(stat.isDirectory())walk(abs);
   else entries.push({path:path.relative(root,abs).split(path.sep).join('/'),size:stat.size,sha256:hashFile(abs)});
  }
 }
 walk(root);
 return entries.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
function assertValidRoot(root){
 if(typeof root!=='string'||!path.isAbsolute(root))throw new Error('Absolute Nori root required');
 const resolved=path.resolve(root);
 if(!existsDirectory(resolved))throw new Error('Nori root not found');
 if(fs.lstatSync(resolved).isSymbolicLink())throw new Error('Nori root link not supported for offline snapshots');
 return resolved;
}
function stateIsStopped(root){
 const manager=path.join(root,'Manager');
 if(fs.lstatSync(manager,{throwIfNoEntry:false})?.isSymbolicLink())
  throw new Error('Manager directory link is unsupported for offline snapshots');
 if(!fs.statSync(path.join(manager,'experimental-manager.marker'),{throwIfNoEntry:false})?.isFile())
  throw new Error('Offline backup prototype refuses an unmarked root');
 const statePath=path.join(root,'Manager','state.json');
 if(!fs.existsSync(statePath))throw new Error('No Supervisor state; offline snapshot requires an isolated stopped Supervisor');
 let state;
 try{state=JSON.parse(fs.readFileSync(statePath,'utf8'))}catch{throw new Error('Supervisor state is unreadable')}
 if(state.schema!==1||state.phase!=='stopped')throw new Error('Supervisor must be stopped before an offline Data snapshot');
}
// Use the Supervisor's atomic lease directory for the entire snapshot operation.
// A competing Supervisor cannot start between the stopped check and publication.
function acquireStoppedLease(root){
 stateIsStopped(root);
 const lock=path.join(root,'Manager','controller.lock');
 try{fs.mkdirSync(lock);}
 catch(error){
  if(error.code==='EEXIST')throw new Error('Supervisor controller lock exists; snapshot would be unsafe');
  throw error;
 }
 try{stateIsStopped(root);}
 catch(error){fs.rmdirSync(lock);throw error;}
 return ()=>fs.rmdirSync(lock);
}
function fileListEqual(expected,actual){
 if(expected.length!==actual.length)return false;
 return expected.every((x,i)=>x.path===actual[i].path&&x.size===actual[i].size&&x.sha256===actual[i].sha256);
}
function databaseInfo(database,relativePath){
 const results=database.prepare('PRAGMA integrity_check').all();
 if(results.length!==1||results[0].integrity_check!=='ok')
  throw new Error('SQLite integrity check failed: '+relativePath);
 const {user_version:userVersion}=database.prepare('PRAGMA user_version').get();
 const {application_id:applicationId}=database.prepare('PRAGMA application_id').get();
 return {path:relativePath,userVersion,applicationId};
}
function inspectDatabase(filename,relativePath){
 const database=new DatabaseSync(path.toNamespacedPath(filename),{readOnly:true});
 try{return databaseInfo(database,relativePath);}
 finally{database.close();}
}
async function makeStandaloneDatabases(copied,entries,staging){
 const names=new Set(entries.map(entry=>entry.path));
 for(const {path:relativePath} of entries){
  const sidecar=sqliteSidecar.exec(relativePath);
  if(sidecar&&!names.has(sidecar[1]))
   throw new Error('SQLite sidecar has no database: '+relativePath);
 }
 const databases=[];
 for(const {path:relativePath} of entries){
  if(!sqliteFile.test(relativePath))continue;
  const filename=path.join(copied,relativePath);
  const output=path.join(staging,crypto.randomUUID()+'.sqlite');
  // Open only the staged copy. The backup can recover committed WAL pages
  // without checkpointing, creating handles or changing the original Data.
  const database=new DatabaseSync(path.toNamespacedPath(filename));
  try{await backup(database,path.toNamespacedPath(output));}
  finally{database.close();}
  const standalone=new DatabaseSync(path.toNamespacedPath(output));
  try{
   const mode=standalone.prepare('PRAGMA journal_mode=DELETE').get().journal_mode;
   if(mode!=='delete')throw new Error('SQLite backup is not standalone: '+relativePath);
   databases.push(databaseInfo(standalone,relativePath));
  }finally{standalone.close();}
  for(const suffix of ['-wal','-shm','-journal'])fs.rmSync(filename+suffix,{force:true});
  fs.renameSync(output,filename);
 }
 return databases;
}
function verifyDatabases(data,manifest,entries){
 if(!Array.isArray(manifest.databases)||entries.some(entry=>sqliteSidecar.test(entry.path)))
  throw new Error('Invalid standalone SQLite manifest');
 const observed=entries.filter(entry=>sqliteFile.test(entry.path));
 if(manifest.databases.length!==observed.length)throw new Error('SQLite manifest inventory mismatch');
 for(let index=0;index<observed.length;index++){
  const relativePath=observed[index].path;
  const expected=manifest.databases[index];
  const actual=inspectDatabase(path.join(data,relativePath),relativePath);
  if(expected?.path!==actual.path||expected.userVersion!==actual.userVersion||
     expected.applicationId!==actual.applicationId)throw new Error('SQLite manifest metadata mismatch: '+relativePath);
 }
}
function secureManifest(data,manifest){
 if(![1,2].includes(manifest?.schema)||manifest.kind!=='nori-offline-data-snapshot'||
    !Array.isArray(manifest.files)||manifest.files.length>1000000)throw new Error('Invalid snapshot manifest');
 const all=manifest.files;
 const names=new Set();
 for(const entry of all){
  if(typeof entry?.path!=='string'||entry.path.length>4096||
     entry.path.startsWith('/')||entry.path.includes('\\')||
     entry.path.split('/').some(component=>!component||component==='.'||component==='..')||
     names.has(entry.path)||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256)||
     !Number.isSafeInteger(entry.size)||entry.size<0)throw new Error('Invalid snapshot file entry');
  names.add(entry.path);
 }
 const observed=safeTree(data);
 if(!fileListEqual(all,observed))throw new Error('Snapshot integrity mismatch');
 if(manifest.schema===2)verifyDatabases(data,manifest,observed);
 return {verified:true,fileCount:observed.length,bytes:observed.reduce((a,f)=>a+f.size,0)};
}
export async function snapshotOfflineData({root,id}){
 root=assertValidRoot(root);id=ensureId(id);
 const release=acquireStoppedLease(root);
 try{return await snapshotUnderLease(root,id);}
 finally{release();}
}
// Call only while the experimental controller owns the lease and its Core is stopped.
export async function stageOfflineData({source,copied,staging}){
 if(!existsDirectory(source)||fs.lstatSync(source).isSymbolicLink())
  throw new Error('Nori Data must be a real directory');
 const filesBefore=safeTree(source);
 fs.cpSync(source,copied,{recursive:true,force:false,errorOnExist:true,
  filter:from=>!fs.lstatSync(from).isSymbolicLink()});
 if(!fileListEqual(filesBefore,safeTree(copied)))
  throw new Error('Data changed while preparing offline copy');
 const databases=await makeStandaloneDatabases(copied,filesBefore,staging);
 const files=safeTree(copied);
 if(!fileListEqual(filesBefore,safeTree(source)))throw new Error('Source Data changed during offline copy');
 if(files.some(entry=>sqliteSidecar.test(entry.path)))throw new Error('Offline copy contains an unexpected SQLite sidecar');
 return {files,databases};
}
async function snapshotUnderLease(root,id){
 const source=path.join(root,'Data');
 for(const parent of [path.join(root,'Backups'),path.join(root,'Backups','SelfEvolution')]){
  if(fs.lstatSync(parent,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error('Snapshot path cannot traverse a directory link');
 }
 const backupBase=path.join(root,'Backups','SelfEvolution');
 const destination=path.join(backupBase,id);
 if(!isInside(backupBase,destination))throw new Error('Invalid snapshot destination');
 fs.mkdirSync(backupBase,{recursive:true});
 if(fs.existsSync(destination))throw new Error('Snapshot already exists');
 const pending=path.join(backupBase,'.pending-'+crypto.randomUUID());
 fs.mkdirSync(pending);
 try{
  const {files,databases}=await stageOfflineData({source,copied:path.join(pending,'Data'),staging:pending});
  stateIsStopped(root);
  const manifest={schema:2,kind:'nori-offline-data-snapshot',id,createdAt:new Date().toISOString(),
   files,databases,bytes:files.reduce((a,f)=>a+f.size,0),
   constraints:'Offline test-only; restore to isolated verification copies only'};
  fs.writeFileSync(path.join(pending,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  fs.renameSync(pending,destination);
  return {location:destination,manifest,verified:true};
 }catch(error){
  fs.rmSync(pending,{recursive:true,force:true});
  throw error;
 }
}
export function inspectOfflineSnapshot({root,id}){
 root=assertValidRoot(root);id=ensureId(id);
 const base=path.join(root,'Backups','SelfEvolution',id);
 for(const parent of [path.join(root,'Backups'),path.join(root,'Backups','SelfEvolution'),base]){
  if(fs.lstatSync(parent,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error('Snapshot path cannot traverse a directory link');
 }
 if(!existsDirectory(base))throw new Error('Snapshot not found');
 const data=path.join(base,'Data'),filename=path.join(base,'manifest.json');
 if(!existsDirectory(data)||!fs.existsSync(filename))throw new Error('Incomplete snapshot');
 if(fs.lstatSync(data).isSymbolicLink()||fs.lstatSync(filename).isSymbolicLink())
  throw new Error('Snapshot data and manifest must not be links');
 const manifest=JSON.parse(fs.readFileSync(filename,'utf8'));
 if(manifest.id!==id)throw new Error('Snapshot ID mismatch');
 return {location:base,manifest,...secureManifest(data,manifest)};
}
export function restoreSnapshotToIsolatedCopy({root,id,targetId}){
 root=assertValidRoot(root);id=ensureId(id);targetId=ensureId(targetId);
 const release=acquireStoppedLease(root);
 try{return restoreUnderLease(root,id,targetId);}
 finally{release();}
}
function restoreUnderLease(root,id,targetId){
 const source=inspectOfflineSnapshot({root,id});
 const targetBase=path.join(root,'Development','RestoreVerification');
 for(const parent of [path.join(root,'Development'),targetBase]){
  if(fs.lstatSync(parent,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error('Restore verification path cannot traverse a directory link');
 }
 const target=path.join(targetBase,targetId);
 fs.mkdirSync(targetBase,{recursive:true});
 if(fs.existsSync(target))throw new Error('Restore verification target already exists');
 const staging=path.join(targetBase,'.pending-'+crypto.randomUUID());
 fs.mkdirSync(staging);
 try{
  fs.cpSync(path.join(source.location,'Data'),path.join(staging,'Data'),{
   recursive:true,force:false,errorOnExist:true});
  secureManifest(path.join(staging,'Data'),source.manifest);
  stateIsStopped(root);
  fs.renameSync(staging,target);
  return {target,verified:true,fileCount:source.fileCount};
 }catch(error){
  fs.rmSync(staging,{recursive:true,force:true});
  throw error;
 }
}
