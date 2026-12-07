// Offline, integrity-checked Nori Data snapshots for Self-Evolution (P3).
// NO live Core data capture and NO direct production restore at this stage.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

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
 if(!fs.statSync(path.join(root,'Manager','experimental-manager.marker'),{throwIfNoEntry:false})?.isFile())
  throw new Error('Offline backup prototype refuses an unmarked root');
 const statePath=path.join(root,'Manager','state.json');
 if(!fs.existsSync(statePath))throw new Error('No Supervisor state; offline snapshot requires an isolated stopped Supervisor');
 let state;
 try{state=JSON.parse(fs.readFileSync(statePath,'utf8'))}catch{throw new Error('Supervisor state is unreadable')}
 if(state.schema!==1||state.phase!=='stopped')throw new Error('Supervisor must be stopped before an offline Data snapshot');
 // Fail closed if a Controller lock exists, even if the state file is stale.
 if(fs.existsSync(path.join(root,'Manager','controller.lock')))
  throw new Error('Supervisor controller lock exists; snapshot would be unsafe');
 return state;
}
function fileListEqual(expected,actual){
 if(expected.length!==actual.length)return false;
 return expected.every((x,i)=>x.path===actual[i].path&&x.size===actual[i].size&&x.sha256===actual[i].sha256);
}
function secureManifest(data,manifest){
 if(manifest.schema!==1||manifest.kind!=='nori-offline-data-snapshot'||
    !Array.isArray(manifest.files)||manifest.files.length>1000000)throw new Error('Invalid snapshot manifest');
 const all=manifest.files;
 const names=new Set();
 for(const entry of all){
  if(typeof entry.path!=='string'||entry.path.length>4096||
     entry.path.startsWith('/')||entry.path.includes('\\')||
     entry.path.split('/').some(component=>!component||component==='.'||component==='..')||
     names.has(entry.path)||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256)||
     !Number.isSafeInteger(entry.size)||entry.size<0)throw new Error('Invalid snapshot file entry');
  names.add(entry.path);
 }
 const observed=safeTree(data);
 if(!fileListEqual(all,observed))throw new Error('Snapshot integrity mismatch');
 return {verified:true,fileCount:observed.length,bytes:observed.reduce((a,f)=>a+f.size,0)};
}
export function snapshotOfflineData({root,id}){
 root=assertValidRoot(root);id=ensureId(id);
 stateIsStopped(root);
 const source=path.join(root,'Data');
 if(!existsDirectory(source)||fs.lstatSync(source).isSymbolicLink())throw new Error('Nori Data must be a real directory');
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
  const filesBefore=safeTree(source);
  const copied=path.join(pending,'Data');
  fs.cpSync(source,copied,{recursive:true,force:false,errorOnExist:true,
    filter:from=>!fs.lstatSync(from).isSymbolicLink()});
  const filesAfter=safeTree(copied);
  if(!fileListEqual(filesBefore,filesAfter))throw new Error('Data changed during offline snapshot; refusing partial backup');
  // Compare source again to detect a write during copying. This does not replace
  // a production quiesce/DB snapshot protocol.
  if(!fileListEqual(filesBefore,safeTree(source)))throw new Error('Data was modified during offline snapshot');
  stateIsStopped(root);
  const manifest={schema:1,kind:'nori-offline-data-snapshot',id,createdAt:new Date().toISOString(),
   files:filesAfter,bytes:filesAfter.reduce((a,f)=>a+f.size,0),
   constraints:'Offline test-only; no automatic live restoration or schema migration'};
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
 const manifest=JSON.parse(fs.readFileSync(filename,'utf8'));
 if(manifest.id!==id)throw new Error('Snapshot ID mismatch');
 return {location:base,manifest,...secureManifest(data,manifest)};
}
export function restoreSnapshotToIsolatedCopy({root,id,targetId}){
 root=assertValidRoot(root);id=ensureId(id);targetId=ensureId(targetId);
 stateIsStopped(root);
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
  if(!fileListEqual(source.manifest.files,safeTree(path.join(staging,'Data'))))
   throw new Error('Restored copy differs from backup');
  stateIsStopped(root);
  fs.renameSync(staging,target);
  return {target,verified:true,fileCount:source.fileCount};
 }catch(error){
  fs.rmSync(staging,{recursive:true,force:true});
  throw error;
 }
}
