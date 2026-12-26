// Additive Session-scoped Analysis snapshots in the existing Group database.
// During the compatibility phase the legacy Group slot still owns admission,
// effects and active execution. This projection never grants concurrent work.
import crypto from 'node:crypto';
const digest=body=>crypto.createHash('sha256').update(body).digest('hex');
const fail=(message,status=503)=>Object.assign(new Error(message),{status});
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const phases=new Set(['analyzing','acting','consolidating','completed','deferred','interrupted','failed','paused','transferred']);
const active=new Set(['analyzing','acting','consolidating']);
const hasTable=db=>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='analysis_session_slots'").get();
function decode(row){
 if(digest(row.body)!==row.digest)throw fail('Session Analysis checksum mismatch');
 const value=JSON.parse(row.body);
 if(!validId(row.session_id)||value.sessionId!==row.session_id||
   typeof value.turnId!=='string'||!phases.has(value.phase)||
   (value.phase==='transferred'&&(value.lastHandoff?.sourceSessionId!==row.session_id||!validId(value.lastHandoff?.successorSessionId))))
  throw fail('Session Analysis identity mismatch');
 return value;
}
export function verifySessionAnalysisSlots(db){
 if(hasTable(db))for(const row of db.prepare('SELECT * FROM analysis_session_slots').iterate())decode(row);
}
export function createSessionAnalysisSlots(db){
 db.exec(`CREATE TABLE IF NOT EXISTS analysis_session_slots(
  session_id TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot IN (1,2)),
  body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(session_id,slot));`);
 function read(sessionId,n){
  const row=db.prepare('SELECT * FROM analysis_session_slots WHERE session_id=? AND slot=?').get(sessionId,n);
  return row?decode(row):null;
 }
 function put(sessionId,n,value){
  const body=JSON.stringify(value),row={session_id:sessionId,body,digest:digest(body)};
  decode(row);
  db.prepare('INSERT INTO analysis_session_slots(session_id,slot,body,digest) VALUES(?,?,?,?) ON CONFLICT(session_id,slot) DO UPDATE SET body=excluded.body,digest=excluded.digest')
    .run(sessionId,n,row.body,row.digest);
 }
 function mirror(value){
  // Do not infer ownership if a historical snapshot has no valid Session ID.
  if(!value||!validId(value.sessionId))return;
  const current=read(value.sessionId,1);
  if(current&&current.turnId!==value.turnId)put(value.sessionId,2,current);
  put(value.sessionId,1,value);
 }
 function seed(previous,current){
  // The old two slots are the only authoritative surviving Analysis snapshots.
  // Copy them, oldest first; never guess missing session histories. Keep
  // newer scoped snapshots if a legacy backup or rollback exposed older slots.
  for(const [value,preferCurrent] of [[previous,false],[current,true]]){
   if(!value||!validId(value.sessionId))continue;
   const existing=read(value.sessionId,1);
   if(existing){
    const compared=String(value.updatedAt??'').localeCompare(String(existing.updatedAt??''));
    if(compared<0||compared===0&&!preferCurrent)continue;
    if(compared===0&&existing.phase==='transferred'&&existing.turnId===value.turnId)continue;
   }
   mirror(value);
  }
 }
 function transferred(value,handoff){
  if(!validId(value?.sessionId)||handoff?.sourceSessionId!==value.sessionId||!validId(handoff.successorSessionId))
   throw fail('Session Analysis transfer identity mismatch');
  mirror({...value,phase:'transferred',lastHandoff:handoff,updatedAt:handoff.at});
 }
 function view(sessionId,owner){
  if(!validId(sessionId))throw fail('Exact Session UUID required',400);
  const current=read(sessionId,1),previous=read(sessionId,2);
  const scoped=current?.executionOwner==='session';
  return {sessionId,current,previous,active:!!(current&&(scoped?active.has(current.phase):owner?.sessionId===sessionId&&owner.turnId===current.turnId&&active.has(owner.phase))),
   admission:scoped?'session_scoped':'legacy_group_serial'};
 }
 const currentRows=()=>db.prepare('SELECT * FROM analysis_session_slots WHERE slot=1').all().map(decode);
 return {seed,mirror,transferred,view,read,put,currentRows};
}
