import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const validModel=(value,role)=>{
 if(typeof value!=='string'||!value.trim()||value.length>200||/^chatgpt-mcp(?:$|:)/i.test(value.trim()))throw fail('Select a native model for '+role);
 return value.trim();
};
export function normalizeRoleConfiguration(value={}) {
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail('Invalid role configuration');
 const mode=value.mode??'unified';
 if(!['unified','split_conversation','split_all'].includes(mode))throw fail('Invalid role configuration mode');
 if(mode==='unified')return {mode};
 const conversation=validModel(value.conversation,'conversation'),working=validModel(value.working,'working');
 return {mode,conversation,working,...(mode==='split_all'?{understanding:validModel(value.understanding,'understanding')}:{})};
}
export function resolveRoleModels(config,unifiedModel) {
 const p=normalizeRoleConfiguration(config);
 return p.mode==='unified'?{conversation:unifiedModel,understanding:unifiedModel,working:unifiedModel}:
  {conversation:p.conversation,understanding:p.mode==='split_all'?p.understanding:p.working,working:p.working};
}
const clone=value=>structuredClone(value);
const kinds=new Set(['user','conversation','work']);
const terminal=new Set(['completed','failed','paused','interrupted','cancelled']);
const at=()=>new Date().toISOString();
const string=(value,name,max)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw fail('Invalid '+name);return value;};

// One writer per SessionGroup, owned by Nori Core. The append-only file is
// portable and holds sealed events and state transitions, not transient tokens.
// One record commits the summary, exact cursor and newly admitted jobs together.
export function createRoleJournal(directory) {
 fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'role-journal.jsonl');
 const events=[],byId=new Map(),jobs=new Map(),authorized=new Map(),generations={};
 let through=0,revision=0,summary='',claim=null,workPaused=false;
 const event=(id,kind,content,extra={})=>({id,kind,content,...extra,seq:events.length+1,createdAt:at()});
 const applyEvent=e=>{
  if(e.seq!==events.length+1||byId.has(e.id))throw fail('Corrupt role event sequence',500);
  events.push(e);byId.set(e.id,e);
 };
 function apply(op) {
  if(op.type==='event')applyEvent(op.event);
  else if(op.type==='generation')generations[op.record.role]=op.record;
  else if(op.type==='understanding'){
   if(op.revision!==revision+1||op.from!==through+1||op.through>events.length||op.through<op.from)throw fail('Corrupt understanding checkpoint',500);
   through=op.through;revision=op.revision;summary=op.summary;
   for(const j of op.work){if(jobs.has(j.id))throw fail('Duplicate work assignment',500);jobs.set(j.id,j);for(const id of j.sourceIds)authorized.set(id,j.id);}
  }else if(op.type==='working_pause'){workPaused=op.paused===true;
  }else if(op.type==='start'){
   const j=jobs.get(op.id);if(!j||j.status!=='queued')throw fail('Corrupt work admission',500);
   Object.assign(j,{status:'running',requestId:op.requestId,startedAt:op.at});
  }else if(op.type==='steer'){
   const j=jobs.get(op.id),source=byId.get(op.sourceId);
   if(!j||j.requestId!==op.requestId||source?.kind!=='user'||authorized.has(source.id))throw fail('Corrupt Working steering receipt',500);
   j.sourceIds.push(source.id);authorized.set(source.id,j.id);
  }else if(op.type==='finish'){
   const j=jobs.get(op.id);if(!j||j.status!=='running'||j.requestId!==op.requestId)throw fail('Corrupt work completion',500);
   Object.assign(j,{status:op.status,finishedAt:op.at,reportId:op.event.id});applyEvent(op.event);
  }else throw fail('Unknown role journal operation',500);
 }
 if(fs.existsSync(file)){
  const bytes=fs.readFileSync(file),end=bytes.lastIndexOf(10);
  // A final torn append cannot have admitted any external work: admission only
  // returns after the complete record is fsynced. Retain all complete records.
  if(end+1<bytes.length)fs.truncateSync(file,end+1);
  const records=bytes.subarray(0,end+1).toString('utf8').split('\n').filter(Boolean);
  for(const line of records)apply(JSON.parse(line));
 }
 function persist(op){
  const fd=fs.openSync(file,'a');
  try{fs.writeFileSync(fd,JSON.stringify(op)+'\n','utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  apply(op);
 }
 return {
  append(input){
   const id=string(input?.id,'event ID',200),kind=input.kind,content=string(input.content,'event content',200000);
   if(!kinds.has(kind)||kind==='work')throw fail('Invalid external event kind');
   const sourceId=input.sourceId??id;
   string(sourceId,'source ID',200);
   const existing=byId.get(id);
   if(existing){if(existing.kind!==kind||existing.content!==content||existing.sourceId!==sourceId)throw fail('Role event ID conflict',409);return clone(existing);}
   const e=event(id,kind,content,{sourceId,modality:'text'});persist({type:'event',event:e});return clone(e);
  },
  recordGeneration(record){
   if(!['conversation','understanding','working'].includes(record?.role)||!['completed','failed','interrupted'].includes(record.status)||!Number.isSafeInteger(record.durationMs)||record.durationMs<0)throw fail('Invalid role generation telemetry');
   const result={...record,at:at()};persist({type:'generation',record:result});return clone(result);
  },
  eventById(id){return byId.has(id)?clone(byId.get(id)):null;},
  pending(){return clone(events.slice(through));},
  view(){return clone({revision,through,summary,lastSequence:events.length,workPaused,generations,work:[...jobs.values()]});},
  claimUnderstanding({maxEvents=12,maxChars=48000}={}){
   if(claim||events.length<=through)return null;
   if(!Number.isSafeInteger(maxEvents)||maxEvents<1||maxEvents>1000)throw fail('Invalid understanding batch size');
   let boundary=through,chars=0;
   for(let i=through;i<Math.min(events.length,through+maxEvents);i++){const n=events[i].content.length;if(i>through&&chars+n>maxChars)break;chars+=n;boundary=i+1;}
   claim={id:crypto.randomUUID(),revision,from:through+1,through:boundary};
   return clone({...claim,summary,events:events.slice(through,boundary)});
  },
  releaseUnderstanding(c){if(!claim||c?.id!==claim.id)return false;claim=null;return true;},
  commitUnderstanding(c,draft){
   if(!claim||c?.id!==claim.id||c.revision!==revision||c.from!==claim.from||c.through!==claim.through)throw fail('Stale understanding claim',409);
   const nextSummary=string(draft?.summary,'understanding summary',120000);
   if(!Array.isArray(draft.work)||draft.work.length>64)throw fail('Invalid work assignments');
   const newJobs=[],seen=new Set();
   for(const proposed of draft.work){
    if(!Array.isArray(proposed?.sourceIds)||!proposed.sourceIds.length||proposed.sourceIds.length>32)throw fail('Work must reference original user events');
    const ids=[...new Set(proposed.sourceIds)].sort();
    const sources=ids.map(id=>byId.get(id));
    if(sources.some(e=>!e||e.kind!=='user'||e.seq>claim.through))throw fail('Work must reference original user events in the claim');
    // A new job must include new user authority. Reports alone cannot re-admit
    // old work. Existing authorized sources are retained for context only.
    if(sources.every(e=>e.seq<claim.from||authorized.has(e.id)))continue;
    if(ids.some(id=>seen.has(id)))throw fail('Overlapping work assignments in the same batch');
    const content=string(proposed.content,'work content',20000);
    for(const id of ids)seen.add(id);
    newJobs.push({id:crypto.randomUUID(),sourceIds:ids,content,status:'queued',createdAt:at()});
   }
   persist({type:'understanding',revision:revision+1,from:claim.from,through:claim.through,summary:nextSummary,work:newJobs});
   claim=null;return this.view();
  },
  setWorkPaused(paused){if(workPaused!==Boolean(paused))persist({type:'working_pause',paused:Boolean(paused)});return workPaused;},
  claimWork(requestId){
   if(workPaused)return null;
   string(requestId,'work request ID',200);
   if([...jobs.values()].some(j=>j.status==='running'))return null;
   const j=[...jobs.values()].find(j=>j.status==='queued');if(!j)return null;
   if([...jobs.values()].some(j=>j.requestId===requestId))throw fail('Work request ID already used',409);
   persist({type:'start',id:j.id,requestId,at:at()});return clone(j);
  },
  associateWorkInput(id,requestId,sourceId){
   const j=jobs.get(id),source=byId.get(sourceId);
   if(!j||j.requestId!==requestId||source?.kind!=='user')throw fail('Working steering receipt mismatch',409);
   if(authorized.has(sourceId)){if(authorized.get(sourceId)!==id)throw fail('Source already assigned to another job',409);return false;}
   persist({type:'steer',id,requestId,sourceId});return true;
  },
  finishWork(id,requestId,report){
   const j=jobs.get(id);
   if(!j||j.status!=='running'||j.requestId!==requestId)throw fail('Work claim mismatch',409);
   if(!terminal.has(report?.status))throw fail('Invalid work result status');
   const content=string(report.content,'work report',200000);
   const e=event('work:'+id,'work',content,{sourceId:id,requestId,status:report.status,modality:'text'});
   persist({type:'finish',id,requestId,status:report.status,at:at(),event:e});return clone(e);
  }
 };
}
