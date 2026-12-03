// User-reviewable profile evidence. A sourceRef is supplied by the operator,
 // not a verified reference: never promote a hypothesis to proven truth.
import crypto from 'node:crypto';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const kinds=new Set(['explicit','observed','inferred']);
const states=new Set(['pending','active','disputed','rejected']);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f-]{27,40}$/i.test(value);
const time=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const nonblank=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;
export const evidenceLimit=100;

export function validateEvidence(entries,stored=true){
 if(!Array.isArray(entries)||entries.length>evidenceLimit)throw error('Invalid Memory evidence collection',stored?409:400);
 const seen=new Set();
 for(const e of entries){
  if(!e||typeof e!=='object'||Array.isArray(e)||
     !uuid(e.id)||seen.has(e.id)||!kinds.has(e.kind)||!states.has(e.status)||
     !nonblank(e.text,800)||!nonblank(e.sourceRef,500)||
     !time(e.observedAt)||!(e.reviewedAt===null||time(e.reviewedAt))||
     !(e.confidence===null||(typeof e.confidence==='number'&&Number.isFinite(e.confidence)&&e.confidence>=0&&e.confidence<=1))||
     (e.kind!=='inferred'&&e.confidence!==null)||
     e.sourceType!=='operator_input'||
     (e.originGroupId!==undefined&&!uuid(e.originGroupId))||
     (e.originEntryId!==undefined&&!uuid(e.originEntryId))||
     ((e.originGroupId===undefined)!==(e.originEntryId===undefined))){
    throw error('Memory evidence record is malformed',stored?409:400);
  }
  seen.add(e.id);
 }
 return entries;
}
export function draftEvidence(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw error('Evidence input must be an object');
 if(!kinds.has(data.kind))throw error('Evidence kind must be explicit, observed or inferred');
 if(!nonblank(data.text,800)||!nonblank(data.sourceRef,500))
  throw error('Evidence text and an operator-supplied source reference are required (800/500 chars)');
 if(data.confidence!==undefined&&data.confidence!==null&&
    (typeof data.confidence!=='number'||!Number.isFinite(data.confidence)||data.confidence<0||data.confidence>1))
  throw error('Confidence must be null or number 0..1');
 if(data.kind!=='inferred'&&data.confidence!==undefined&&data.confidence!==null)
  throw error('Confidence is only supported for tentative inferences');
 if(data.observedAt!==undefined&&!time(data.observedAt))throw error('Invalid observedAt timestamp');
 const e={id:crypto.randomUUID(),kind:data.kind,text:data.text.trim(),
  sourceRef:data.sourceRef.trim(),sourceType:'operator_input',
  observedAt:data.observedAt||new Date().toISOString(),
  confidence:data.kind==='inferred'?(data.confidence??null):null,
  status:'pending',reviewedAt:null};
 return e;
}
export function setReview(entries,id,status){
 if(!uuid(id))throw error('Invalid Memory evidence ID',404);
 if(!['active','disputed','rejected'].includes(status))throw error('Invalid review status');
 const index=entries.findIndex(e=>e.id===id);
 if(index<0)throw error('Memory evidence not found',404);
 const next=entries.map(e=>({...e}));
 if(next[index].status===status)return {entries:next,unchanged:true};
 next[index]={...next[index],status,reviewedAt:new Date().toISOString()};
 return {entries:next,unchanged:false};
}
export function copyForGlobal(entry,groupId){
 if(entry.status!=='active')throw error('Only reviewed active evidence can be shared',409);
 const copied={...entry,id:crypto.randomUUID(),originGroupId:groupId,
  originEntryId:entry.id,status:'pending',reviewedAt:null};
 // Global recipient must independently review; source scope does not grant approval.
 return copied;
}
export function promptEvidence(record,limit=10){
 return (record.entries||[]).filter(e=>e.status==='active').slice(-limit)
 .map(e=>`[${e.kind}; ${e.sourceType}; confidence=${e.confidence??'unknown'}; source=${e.sourceRef.slice(0,180)}] ${e.text.slice(0,400)}`);
}
