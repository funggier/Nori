// Versioned, bounded and relocatable Memory profiles.
// Memory describes the agent's understanding of the user/environment.
// Active task state belongs to OngoingUnderstanding, not to these profiles.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const now=()=>new Date().toISOString();
const problem=(message,status=400)=>Object.assign(new Error(message),{status});
const bounded=(input,max)=>String(input??'').trim().slice(0,max);
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isPlain=value=>value&&typeof value==='object'&&!Array.isArray(value);
const keys=['preferences','notes','observations','inferences'];
const capacities={preferences:20000,notes:20000,observations:20000,inferences:20000};
const defaultRetention=5; // PREVIOUS revisions, in addition to the current snapshot.
const memoryFields=source=>Object.fromEntries(keys.map(k=>[k,bounded(source?.[k],capacities[k])]));
const safeRetention=value=>{
 if(!Number.isInteger(value)||value<0||value>50)throw problem('History retention must be an integer from 0 to 50',400);
 return value;
};
const profileValue=(record,retention=defaultRetention)=>({
 revision:record.revision, ...memoryFields(record),
 retention:record.retention??retention,updatedAt:record.updatedAt??null,source:record.source||'manual'
});
const checksum=record=>digest(profileValue(record));
const seal=record=>({...profileValue(record),hash:checksum(record)});
const baseline=(legacy={})=>({
 revision:Number.isSafeInteger(legacy?.revision)&&legacy.revision>=0?legacy.revision:0,
 ...memoryFields(legacy),retention:legacy?.retention??defaultRetention,
 updatedAt:legacy?.updatedAt||now(),source:'legacy'
});
const open=file=>{
 if(!fs.existsSync(file))return { ...baseline(),hash:null,history:[],missing:true };
 const raw=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!isPlain(raw)||!Number.isSafeInteger(raw.revision)||raw.revision<0)
   throw problem('Memory profile has invalid revision',409);
 const ret=safeRetention(raw.retention??defaultRetention);
 if(raw.history!==undefined&&!Array.isArray(raw.history))
   throw problem('Memory history must be an array',409);
 return { ...baseline(raw),...memoryFields(raw),
   retention:ret,source:raw.source||'legacy',hash:raw.hash||null,
   history:raw.history||[],missing:false };
};
const write=fileRecord=>{
 const [file,record]=fileRecord;
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try {
  fs.writeFileSync(temp,JSON.stringify(record,null,2)+'\n','utf8');
  fs.renameSync(temp,file);
 } finally { if(fs.existsSync(temp))fs.unlinkSync(temp); }
};
const validate=record=>{
 const all=[...record.history,record];
 let last=-1;
 for(const version of all){
   if(!isPlain(version)||!Number.isSafeInteger(version.revision)||version.revision<=last)
     throw problem('Memory history revision order is invalid',409);
   last=version.revision;
   if(version.hash!==null&&version.hash!==undefined&&version.hash!==checksum(version))
     throw problem('Memory history checksum mismatch; edits are blocked',409);
 }
 if(record.history.length>record.retention)
   throw problem('Memory history retention exceeded',409);
 return {valid:true,checked:all.length,legacyUnsealed:all.some(v=>!v.hash),
   currentRevision:record.revision,retainedPrevious:record.history.length};
};
const copy=record=>({...profileValue(record),hash:record.hash||null});
const list=record=>[...record.history.map(copy),copy(record)].reverse()
 .map(v=>({revision:v.revision,updatedAt:v.updatedAt,source:v.source,hash:v.hash,
   hasVerifiedChecksum:!!v.hash}));
const saved=(record,revision)=>revision===record.revision?copy(record):
 copy(record.history.find(item=>item.revision===revision)||
  (()=>{throw problem('Memory revision not retained',404)})());
export function createProfileMemory({baseDir,groupPath}){
 const globalFile=path.join(baseDir,'Global','memory.json'); // Existing v0.15 location.
 const groupFile=gid=>path.join(groupPath(gid),'profile-memory.json');
 function read(file){const record=open(file);validate(record);return copy(record)}
 function getRevision(file,revision){const record=open(file);validate(record);return saved(record,revision)}
 function update(file,data){
  if(!isPlain(data))throw problem('Memory update must be an object');
  const record=open(file);
  validate(record);
  if(data.expectedRevision!==record.revision)throw problem('Memory revision conflict',409);
  const retention=data.retention===undefined?record.retention:safeRetention(data.retention);
  const changes={...profileValue(record),...Object.fromEntries(keys
    .filter(k=>Object.hasOwn(data,k)).map(k=>[k,bounded(data[k],capacities[k])])),retention};
  const unchanged=retention===record.retention&&keys.every(k=>changes[k]===record[k]);
  if(unchanged)return {...copy(record),unchanged:true};
  const historical=seal(record);
  const next={...changes,revision:record.revision+1,source:'manual',updatedAt:now()};
  // 0 means retain ONLY the latest state; array.slice(-0) would mistakenly keep all.
  const history=retention===0?[]:[...record.history,...(record.missing?[]:[historical])].slice(-retention);
  const stored={...seal(next),history};
  write([file,stored]);
  return copy(stored);
 }
 function history(file){const record=open(file);const verification=validate(record);
  return {retention:record.retention,currentRevision:record.revision,
   totalRetained:record.history.length+1,previousCount:record.history.length,
   revisions:list(record),verification};
 }
 return {
  global:{read:()=>read(globalFile),update:data=>update(globalFile,data),
    history:()=>history(globalFile),revision:rev=>getRevision(globalFile,rev),
    verify:()=>validate(open(globalFile))},
  group:{read:gid=>read(groupFile(gid)),update:(gid,data)=>update(groupFile(gid),data),
    history:gid=>history(groupFile(gid)),revision:(gid,rev)=>getRevision(groupFile(gid),rev),
    verify:gid=>validate(open(groupFile(gid)))}
 };
}