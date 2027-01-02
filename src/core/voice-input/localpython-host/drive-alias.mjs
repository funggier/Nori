import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const candidates='ZYXWVUTSRQPONMLKJIHGFED'.split('').map(x=>x+':');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.win32.normalize(a).replace(/\\+$/,'').toLowerCase()===path.win32.normalize(b).replace(/\\+$/,'').toLowerCase();
const fail=message=>Object.assign(new Error(message),{status:409});
export const LOCALPYTHON_ALIAS_RECORD='localpython-drive.json';
const recordPath=dataDir=>path.join(dataDir,LOCALPYTHON_ALIAS_RECORD);
const systemExe=name=>path.join(process.env.SystemRoot||'C:\\Windows','System32',name);
function runSubst(args=[]){return execFileSync(systemExe('subst.exe'),args,{encoding:'utf8',windowsHide:true,timeout:5000,stdio:['ignore','pipe','pipe']})}
function listMappings(){const out=new Map();for(const line of runSubst().split(/\r?\n/)){const m=/^\s*([A-Z]:)\\:\s*=>\s*(.+?)\s*$/i.exec(line);if(m)out.set(m[1].toUpperCase(),m[2]);else if(line.trim())throw fail('Cannot verify Windows drive alias list')}return out}
function alive(pid){try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}}
function hasConsumers(drive){
 const command="$ErrorActionPreference='Stop';$prefix='"+drive+"\\runtime\\';$found=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($prefix,[StringComparison]::OrdinalIgnoreCase) -ge 0 });if($found.Count){exit 7}";
 try{execFileSync(systemExe('WindowsPowerShell\\v1.0\\powershell.exe'),['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:15000,stdio:'ignore'});return false}catch(e){if(e.status===7)return true;throw fail('Cannot verify whether an alias model process is still using the drive')}
}
const realOps={list:listMappings,occupied:d=>fs.existsSync(d+'\\'),map:(d,t)=>runSubst([d,t]),unmap:d=>runSubst([d,'/D']),alive,consumers:hasConsumers};
function readRecord(dataDir){
 const file=recordPath(dataDir);if(!fs.existsSync(file))return null;
 let r;try{r=JSON.parse(fs.readFileSync(file,'utf8'))}catch{throw fail('LocalPython alias ownership record is unreadable')}
 if(r?.version!==1||!candidates.includes(r.drive)||!same(r.target,dataDir)||!Number.isSafeInteger(r.pid)||r.pid<1||typeof r.token!=='string'||!(/^[a-f0-9-]{36}$/i.test(r.token)))throw fail('LocalPython alias ownership record does not match this Data directory');
 return r;
}
function removeRecord(dataDir,token){const r=readRecord(dataDir);if(!r||r.token!==token)throw fail('LocalPython alias ownership changed');fs.unlinkSync(recordPath(dataDir))}
function releaseRecord(dataDir,r,ops){
 const actual=ops.list().get(r.drive);
 if(same(actual,r.target)){
   if(ops.consumers(r.drive))throw fail('LocalPython alias still has a live model consumer');
   const latest=readRecord(dataDir);if(!latest||latest.token!==r.token||!same(ops.list().get(r.drive),r.target))throw fail('LocalPython alias identity changed before cleanup');
   ops.unmap(r.drive);
   if(same(ops.list().get(r.drive),r.target))throw fail('LocalPython alias could not be removed');
 }
 // If the letter now belongs to somebody else, leave that mapping untouched.
 removeRecord(dataDir,r.token);
}
export function releaseStaleAlias({dataDir,ops=realOps}){
 dataDir=path.resolve(dataDir);const r=readRecord(dataDir);if(!r)return false;
 if(ops.alive(r.pid))throw fail('LocalPython alias has a live owner; stop Nori first');
 releaseRecord(dataDir,r,ops);return true
}
export function createAliasManager({dataDir,ops=realOps}){
 dataDir=path.resolve(dataDir);let owned=null;
 const unavailable=reason=>({ready:false,inUse:false,reason});
 function inspect(){
   if(process.platform!=='win32'||!(/^[A-Z]:\\/i.test(dataDir)))return unavailable('Short LocalPython alias requires a local Windows drive');
   try{
     const r=readRecord(dataDir),mapped=ops.list();
     if(owned){if(r?.token===owned.token&&same(mapped.get(owned.drive),dataDir))return{ready:true,inUse:true,root:owned.drive+'\\'};return unavailable('Owned LocalPython alias identity changed; stop Nori')}
     if(r){if(ops.alive(r.pid))return unavailable('LocalPython alias is already owned by a live Nori process');if(same(mapped.get(r.drive),dataDir))return{ready:true,inUse:false,root:r.drive+'\\',recoverable:true}}
     const drive=candidates.find(d=>!mapped.has(d)&&!ops.occupied(d));
     return drive?{ready:true,inUse:false,root:drive+'\\'}:unavailable('No free Windows drive letter for a short LocalPython alias')
   }catch(e){return unavailable(e.message)}
 }
 function acquire(){
   if(owned){const s=inspect();if(!s.ready)throw fail(s.reason);return s.root}
   let s=inspect();if(!s.ready)throw fail(s.reason);
   if(readRecord(dataDir)){releaseStaleAlias({dataDir,ops});s=inspect();if(!s.ready)throw fail(s.reason)}
   // A process can still hold a drive-relative model path even when its SUBST
   // mapping is gone. Never claim that drive for another installation.
   const mapped=ops.list(),drive=candidates.find(d=>!mapped.has(d)&&!ops.occupied(d)&&!ops.consumers(d));
   if(!drive)throw fail('No free Windows drive letter without an existing LocalPython model consumer');
   const record={version:1,drive,target:dataDir,pid:process.pid,token:randomUUID()};
   fs.mkdirSync(path.dirname(recordPath(dataDir)),{recursive:true});
   fs.writeFileSync(recordPath(dataDir),JSON.stringify(record),{flag:'wx'});
   // Confirm the drive did not become occupied between the read-only check and reservation.
   if(ops.list().has(drive)||ops.occupied(drive)||ops.consumers(drive)){removeRecord(dataDir,record.token);throw fail('Short LocalPython alias drive became occupied; try again')}
   try{ops.map(drive,dataDir)}catch(e){removeRecord(dataDir,record.token);throw fail('Could not create short LocalPython alias: '+e.message)}
   if(!same(ops.list().get(drive),dataDir))throw fail('Short LocalPython alias does not point to this Data directory');
   owned=record;return drive+'\\'
 }
 function release(){if(!owned)return false;releaseRecord(dataDir,owned,ops);owned=null;return true}
 return{inspect,acquire,release}
}

// One installation alias, independently leased by STT/TTS in the same Core.
// Separate Node processes still fail closed through the disk ownership record.
const sharedAliases=new Map();
export function createSharedAliasLease({dataDir}){
 dataDir=path.resolve(dataDir);const key=dataDir.toLowerCase();
 let held=0;
 return {
  acquire(){
   let s=sharedAliases.get(key);
   if(!s){s={manager:createAliasManager({dataDir}),refs:0};sharedAliases.set(key,s);}
   try{const root=s.manager.acquire();s.refs++;held++;return root;}
   catch(e){if(!s.refs)sharedAliases.delete(key);throw e;}
  },
  release(){
   if(!held)return false;const s=sharedAliases.get(key);if(!s||s.refs<1)throw fail('LocalPython alias lease accounting mismatch');
   // Last release occurs only after all managed processes are confirmed closed.
   if(s.refs===1){s.manager.release();sharedAliases.delete(key);}
   else s.refs--;
   held--;return true;
  },
  inspect(){return sharedAliases.get(key)?.manager.inspect()??createAliasManager({dataDir}).inspect();}
 };
}
