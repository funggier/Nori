// Append-only, group-local history for substantial work. The caller owns the
// same SQLite transaction as the current Analysis slot. This is not a Task,
// scheduler, authorization record, or independent experiment verification.
import crypto from 'node:crypto';
import {safeExcerpt} from './structured.js';
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const counters=['calls','reportedCalls','promptTokens','completionTokens','elapsedMs'];
export function normalizeWorkResources(value){
 if(!value||!counters.every(k=>Number.isSafeInteger(value[k])&&value[k]>=0)||value.reportedCalls>value.calls)return null;
 return Object.fromEntries(counters.map(k=>[k,value[k]]));
}
export function createWorkResources(){
 const total={calls:0,reportedCalls:0,promptTokens:0,completionTokens:0,elapsedMs:0};
 async function chat(invoke,options){
  const start=performance.now();let usage=null;
  total.calls++;
  try{return await invoke({...options,onUsage:value=>{
   if(Number.isSafeInteger(value?.promptTokens)&&value.promptTokens>=0&&Number.isSafeInteger(value?.completionTokens)&&value.completionTokens>=0)usage=value;
   options.onUsage?.(value);
  }});}
  finally{
   total.elapsedMs+=Math.round(performance.now()-start);
   if(usage){total.reportedCalls++;total.promptTokens+=usage.promptTokens;total.completionTokens+=usage.completionTokens;}
  }
 }
 return {chat,snapshot:()=>({...total})};
}
const hasTable=db=>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='understanding_work_events'").get();
export function initWorkHistory(db){
 db.exec('CREATE TABLE IF NOT EXISTS understanding_work_events(seq INTEGER PRIMARY KEY, turn_id TEXT NOT NULL, session_id TEXT NOT NULL, event_key TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(turn_id,event_key)); CREATE INDEX IF NOT EXISTS understanding_work_events_turn ON understanding_work_events(turn_id,seq DESC);');
}
export function appendWorkEvent(db,current,kind,{checkpoint=current.workCheckpoint,resources=null}={}){
 if(!checkpoint)return false;
 const eventKey=kind==='checkpoint'?'round:'+checkpoint.roundsCompleted:'terminal:'+kind;
 const item={turnId:current.turnId,sessionId:current.sessionId,kind,recordedAt:new Date().toISOString(),
  goal:safeExcerpt(current.analysis?.goal,240),roundsCompleted:checkpoint.roundsCompleted,
  counts:checkpoint.counts,effectIds:checkpoint.effectIds,readReceipts:checkpoint.readReceipts,
  ...(checkpoint.handoff?{handoff:checkpoint.handoff}:{}),
  resources:normalizeWorkResources(resources)??checkpoint.resources??null,
  meaning:'Historical checkpoint or interaction outcome; counts and receipt IDs describe the last recorded checkpoint, not necessarily the final effect state. Model handoff is unverified, not authorization or proof of research success.'};
 const body=JSON.stringify(item);
 return Number(db.prepare('INSERT OR IGNORE INTO understanding_work_events(turn_id,session_id,event_key,body,digest) VALUES(?,?,?,?,?)').run(item.turnId,item.sessionId,eventKey,body,digest(body)).changes)>0;
}
function decode(row){
 if(digest(row.body)!==row.digest)throw fail('Understanding work history checksum mismatch',503);
 const event=JSON.parse(row.body);
 if(event.turnId!==row.turn_id||event.sessionId!==row.session_id||row.event_key!==(event.kind==='checkpoint'?'round:'+event.roundsCompleted:'terminal:'+event.kind))throw fail('Understanding work history identity mismatch',503);
 return {sequence:row.seq,...event};
}
export function workHistorySequence(db){return hasTable(db)?db.prepare('SELECT coalesce(max(seq),0) AS seq FROM understanding_work_events').get().seq:0;}
export function verifyWorkHistory(db){
 if(hasTable(db))for(const row of db.prepare('SELECT * FROM understanding_work_events').iterate())decode(row);
}
export function readWorkHistory(db,{turnId=null,before=null,limit=12}={}){
 if(turnId!==null&&(typeof turnId!=='string'||!turnId.trim()||turnId.length>160)||before!==null&&(!Number.isSafeInteger(before)||before<1)||!Number.isSafeInteger(limit)||limit<1||limit>50)throw fail('Invalid work history filter');
 if(!hasTable(db))return {events:[],next:null};
 const where=[],params=[];
 if(turnId!==null){where.push('turn_id=?');params.push(turnId);}
 if(before!==null){where.push('seq<?');params.push(before);}
 const rows=db.prepare('SELECT * FROM understanding_work_events '+(where.length?'WHERE '+where.join(' AND '):'')+' ORDER BY seq DESC LIMIT ?').all(...params,limit+1);
 return {events:rows.slice(0,limit).map(decode),next:rows.length>limit?rows[limit-1].seq:null};
}
