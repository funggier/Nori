// Versioned, bounded and relocatable Memory profiles.
// Memory describes the agent's understanding of the user/environment.
// Active task state belongs to OngoingUnderstanding, not to these profiles.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {validateEvidence,evidenceLimit,draftEvidence,setReview,copyForGlobal} from './profile-evidence.js';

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
 ...(Object.hasOwn(record,'entries')?{entries:record.entries}:{}),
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
   ...(Object.hasOwn(raw,'entries')?{entries:raw.entries}:{}),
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
   if(Object.hasOwn(version,'entries'))validateEvidence(version.entries);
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
const searchSegmenter=new Intl.Segmenter(undefined,{granularity:'word'});
function searchTerms(query){
 const normalized=query.normalize('NFKC').toLocaleLowerCase().trim();
 const terms=[...searchSegmenter.segment(normalized)].filter(x=>x.isWordLike).map(x=>x.segment);
 return terms.length?[...new Set(terms)].slice(0,12):[normalized];
}
function searchMatches(value,terms){
 const text=String(value??'').normalize('NFKC').toLocaleLowerCase();
 return !!text&&terms.every(term=>text.includes(term));
}
function searchExcerpt(value,terms,max=900){
 const text=String(value??'');
 if(text.length<=max)return text;
 const lower=text.normalize('NFKC').toLocaleLowerCase();
 const hits=terms.map(term=>lower.indexOf(term)).filter(index=>index>=0);
 const at=hits.length?Math.min(...hits):0;
 const start=Math.max(0,at-220),end=Math.min(text.length,start+max);
 return (start?'…':'')+text.slice(start,end)+(end<text.length?'…':'');
}
function searchProfileRecord(record,scope,terms,limit){
 const results=[];
 for(const entry of record.entries||[]){
  if(entry.status!=='active'||!searchMatches([entry.topic,entry.text,entry.sourceQuote].join(' '),terms))continue;
  results.push({scope,type:'evidence',id:entry.id,topic:entry.topic,kind:entry.kind,
   text:entry.text,sourceQuote:entry.sourceQuote,sourceRef:entry.sourceRef,
   sourceType:entry.sourceType,observedAt:entry.observedAt,confidence:entry.confidence,
   revision:record.revision});
 }
 for(const field of keys){
  const value=record[field];
  if(value&&searchMatches(value,terms))results.push({scope,type:'profile_field',field,
   text:searchExcerpt(value,terms),revision:record.revision,source:record.source});
 }
 return results.slice(0,limit);
}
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
 function changeEvidence(file,expectedRevision,transform,source='operator_review'){
  const record=open(file);validate(record);
  if(expectedRevision!==record.revision)throw problem('Memory revision conflict',409);
  const previous=record.entries||[];
  const result=transform(previous,record);
  if(result.unchanged)return {...copy(record),unchanged:true};
  const entries=validateEvidence(result.entries,false);
  const next={...profileValue(record),entries,revision:record.revision+1,
    source,updatedAt:now()};
  const history=record.retention===0?[]:
    [...record.history,...(record.missing?[]:[seal(record)])].slice(-record.retention);
  const stored={...seal(next),history};
  write([file,stored]);return copy(stored);
 }
 function addEvidence(file,data){
  if(!isPlain(data))throw problem('Evidence input must be an object');
  return changeEvidence(file,data.expectedRevision,old=>{
   if(old.length>=evidenceLimit)throw problem('Memory evidence capacity reached');
   return {entries:[...old,draftEvidence(data)]};
  });
 }
 function reviewEvidence(file,data){
  if(!isPlain(data))throw problem('Review input must be an object');
  return changeEvidence(file,data.expectedRevision,old=>setReview(old,data.id,data.status));
 }
 function promoteEvidence(gid,data){
  if(!isPlain(data)||data.acknowledgeGlobalSharing!==true)
    throw problem('Explicit global-sharing consent required',403);
  // Read and check BOTH scopes at the instant of the write. No Group mutation.
  const local=open(groupFile(gid));validate(local);
  if(local.revision!==data.expectedGroupRevision)throw problem('Group Memory revision conflict',409);
  const entry=(local.entries||[]).find(e=>e.id===data.id);
  if(!entry)throw problem('Group evidence not found',404);
  const global=open(globalFile);validate(global);
  if(global.revision!==data.expectedGlobalRevision)throw problem('Global Memory revision conflict',409);
  if((global.entries||[]).some(e=>e.originGroupId===gid&&e.originEntryId===entry.id))
    throw problem('Evidence already copied to Global Memory',409);
  return changeEvidence(globalFile,data.expectedGlobalRevision,old=>{
   if(old.length>=evidenceLimit)throw problem('Global Memory evidence capacity reached');
   return {entries:[...old,copyForGlobal(entry,gid)]};
  });
 }
 function applyAutoEvidence(file,expectedRevision,candidates){
  if(!Array.isArray(candidates)||candidates.length>6)throw problem('Invalid automatic Memory batch');
  return changeEvidence(file,expectedRevision,old=>{
   const entries=old.map(e=>({...e}));let applied=0;
   for(const entry of candidates){
    validateEvidence([entry],false);
    if(entry.sourceType!=='nori_user_message'||entry.status!=='active')
     throw problem('Untrusted automatic Memory candidate');
    // Idempotent even when the processing queue is recovered after a restart.
    if(entries.some(e=>e.sourceMessageId===entry.sourceMessageId&&
       e.topic===entry.topic&&e.sourceType===entry.sourceType))continue;
    // Human rejection of an automatically learned topic is a durable veto.
    // A later model run must not quietly reactivate the rejected inference.
    if(entries.some(e=>e.topic===entry.topic&&e.sourceType==='nori_user_message'&&
       e.status==='rejected'&&e.reviewedAt!==null))continue;
    // Repeated stable preferences are not appended endlessly.
    if(entries.some(e=>e.status==='active'&&e.topic===entry.topic&&
       e.text.trim().toLowerCase()===entry.text.trim().toLowerCase()))continue;
    if(entries.length>=evidenceLimit){
      // Only recycle an automatically superseded item, never a user-corrected
      // or explicitly rejected record. Manual corrections must survive saturation.
      const index=entries.findIndex(e=>e.sourceType==='nori_user_message'&&
        e.status==='disputed'&&e.reviewedAt===null);
      if(index<0)continue; // Do not discard current profile to make room.
      entries.splice(index,1);
    }
    // A new statement replaces the older *automatic* interpretation for the same topic.
    for(const prior of entries){
     if(prior.status==='active'&&prior.sourceType==='nori_user_message'&&prior.topic===entry.topic)
       prior.status='disputed';
    }
    entries.push(entry);applied++;
   }
   return {entries,unchanged:applied===0};
  },'automatic');
 }
 function history(file){const record=open(file);const verification=validate(record);
  return {retention:record.retention,currentRevision:record.revision,
   totalRetained:record.history.length+1,previousCount:record.history.length,
   revisions:list(record),verification};
 }
 return {
  global:{read:()=>read(globalFile),update:data=>update(globalFile,data),
    history:()=>history(globalFile),revision:rev=>getRevision(globalFile,rev),
    verify:()=>validate(open(globalFile)),
    addEvidence:data=>addEvidence(globalFile,data),
    reviewEvidence:data=>reviewEvidence(globalFile,data),
    applyAuto:(revision,items)=>applyAutoEvidence(globalFile,revision,items)},
  group:{read:gid=>read(groupFile(gid)),update:(gid,data)=>update(groupFile(gid),data),
    history:gid=>history(groupFile(gid)),revision:(gid,rev)=>getRevision(groupFile(gid),rev),
    verify:gid=>validate(open(groupFile(gid))),
    addEvidence:(gid,data)=>addEvidence(groupFile(gid),data),
    reviewEvidence:(gid,data)=>reviewEvidence(groupFile(gid),data),
    promoteEvidence:(gid,data)=>promoteEvidence(gid,data),
    applyAuto:(gid,revision,items)=>applyAutoEvidence(groupFile(gid),revision,items)},
  search:(gid,{query,scope='group',limit=8}={})=>{
   if(typeof query!=='string'||!query.trim()||query.length>200||!['group','global','both'].includes(scope)||
     !Number.isSafeInteger(limit)||limit<1||limit>10)throw problem('Invalid profile Memory search',400);
   const terms=searchTerms(query);
   const local=scope==='group'||scope==='both'?read(groupFile(gid)):null;
   const shared=scope==='global'||scope==='both'?read(globalFile):null;
   const perScope=scope==='both'?Math.ceil(limit/2):limit;
   const results=[...(local?searchProfileRecord(local,'group',terms,perScope):[]),
     ...(shared?searchProfileRecord(shared,'global',terms,perScope):[])].slice(0,limit);
   return {scope,groupRevision:local?.revision??null,globalRevision:shared?.revision??null,
    results,note:'Active user profile context only. Group results are private to this SessionGroup; Global results are shared across SessionGroups. Memory is not authorization or proof of external outcomes.'};
  }
 };
}
