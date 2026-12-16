import crypto from 'node:crypto';
import {isReadOnlyAction,canonicalArgs,readbackRecord,extractReadback} from '../durable-tasks.js';
import {safeExcerpt} from './structured.js';
const now=()=>new Date().toISOString();
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const active=new Set(['analyzing','acting','consolidating']);
const terminal=new Set(['completed','deferred','interrupted','failed','paused']);
const secret=/(?:https?:\/\/[^\s/]+@|\b(?:sk-[\w-]{12,}|gh[oprsu]_[a-z0-9]{12,}|AKIA[A-Z0-9]{16})\b|\b(?:password|secret|credential|bearer|api[_ -]?key|token)\s*[:=]|รหัสผ่าน\s*[:=])/iu;
const clean=(s,max=1200)=>typeof s==='string'?(secret.test(s)?'[Sensitive detail omitted]':s.trim().slice(0,max)):'';
const fields=['interpretation','goal','context','uncertainty','approach'];
export function normalizeAnalysis(value){
 if(!value||typeof value!=='object'||typeof value.interpretation!=='string'||!value.interpretation.trim()||
  typeof value.goal!=='string'||!value.goal.trim()||typeof value.approach!=='string'||!value.approach.trim()||
  typeof value.continuation!=='boolean')throw fail('Model did not return a valid observable Understanding Analysis',422);
 return {...Object.fromEntries(fields.map(key=>[key,clean(value[key])])),continuation:value.continuation};
}
export function createUnderstandingLifecycle(store){
 const db=store.db;
 db.exec(`CREATE TABLE IF NOT EXISTS analysis_slots(slot INTEGER PRIMARY KEY CHECK(slot IN (1,2)), body TEXT NOT NULL, digest TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS understanding_effects(id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, plugin TEXT NOT NULL, tool TEXT NOT NULL,
 risk TEXT NOT NULL, fingerprint TEXT NOT NULL, readback TEXT, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 external_id TEXT, managed_session TEXT, resolution TEXT);
 CREATE INDEX IF NOT EXISTS understanding_effects_state ON understanding_effects(state,created_at);
 CREATE INDEX IF NOT EXISTS understanding_effects_fingerprint ON understanding_effects(fingerprint,created_at);
 CREATE TABLE IF NOT EXISTS understanding_pending(turn_id TEXT PRIMARY KEY, body TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL);`);
 function slot(n){
  const r=db.prepare('SELECT body,digest FROM analysis_slots WHERE slot=?').get(n);
  if(!r)return null;
  if(hash(r.body)!==r.digest)throw fail('Understanding Analysis checksum mismatch',503);
  const parsed=JSON.parse(r.body);
  if(typeof parsed.turnId!=='string'||!active.has(parsed.phase)&&!terminal.has(parsed.phase))throw fail('Understanding Analysis state is invalid',503);
  return parsed;
 }
 function put(n,value){
  const body=JSON.stringify(value);
  db.prepare('INSERT INTO analysis_slots(slot,body,digest) VALUES(?,?,?) ON CONFLICT(slot) DO UPDATE SET body=excluded.body,digest=excluded.digest').run(n,body,hash(body));
 }
 function view(){return {current:slot(1),previous:slot(2)};}
 const publicEffect=r=>({id:r.id,turnId:r.turn_id,pluginId:r.plugin,toolName:r.tool,risk:r.risk,status:r.state,
  createdAt:r.created_at,updatedAt:r.updated_at,externalActionId:r.external_id,managedSessionId:r.managed_session,resolution:r.resolution});
 function effects(){
  const unresolved=db.prepare("SELECT * FROM understanding_effects WHERE state IN ('dispatching','uncertain') ORDER BY created_at").all().map(publicEffect);
  const recent=db.prepare("SELECT * FROM understanding_effects ORDER BY created_at DESC,rowid DESC LIMIT 24").all().map(publicEffect);
  return {unresolved,recent};
 }
 function countUnresolved(){return db.prepare("SELECT count(*) n FROM understanding_effects WHERE state IN ('dispatching','uncertain','dismissed')").get().n;}
 function recover(){
  return store.transact(()=>{
   const current=slot(1);
   if(current&&active.has(current.phase))put(1,{...current,phase:'interrupted',updatedAt:now(),notice:'Interrupted before completion; review actual effects before continuing.'});
   db.prepare("UPDATE understanding_effects SET state='uncertain',updated_at=? WHERE state='dispatching'").run(now());
   db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE state='awaiting_approval'").run(now());
   return {...view(),...effects()};
  });
 }
 function pendingEntry(row){
  if(hash(row.body)!==row.digest)throw fail('Understanding pending source checksum mismatch',503);
  const entry=JSON.parse(row.body);
  if(entry.turnId!==row.turn_id||typeof entry.userId!=='string'||typeof entry.sessionId!=='string')throw fail('Invalid Understanding pending source',503);
  return entry;
 }
 function putPending(entry){
  const body=JSON.stringify(entry);
  db.prepare('INSERT INTO understanding_pending(turn_id,body,digest,created_at) VALUES(?,?,?,?) ON CONFLICT(turn_id) DO UPDATE SET body=excluded.body,digest=excluded.digest').run(entry.turnId,body,hash(body),entry.createdAt);
 }
 function pending({limit=3,exclude=null}={}){
  return db.prepare('SELECT * FROM understanding_pending WHERE turn_id<>? ORDER BY created_at,rowid LIMIT ?').all(exclude??'',Math.max(1,Math.min(20,limit))).map(pendingEntry);
 }
 function captureInput({turnId,sessionId,userMessage}){
  if(typeof turnId!=='string'||!turnId||typeof sessionId!=='string'||typeof userMessage?.id!=='string')throw fail('Invalid Understanding input identity',400);
  const inputKey=turnId+':input:'+userMessage.id;
  return store.transact(()=>{
   const existing=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(inputKey);
   if(existing)return pendingEntry(existing);
   const raw=typeof userMessage.content==='string'?userMessage.content:'',userExcerpt=safeExcerpt(raw,1600);
   const entry={turnId:inputKey,parentTurnId:turnId,sessionId,userId:userMessage.id,userExcerpt,userComplete:userExcerpt===raw.trim(),assistantId:null,assistantExcerpt:'',assistantComplete:false,outcome:'not_completed',toolActivity:false,createdAt:now()};
   putPending(entry);return entry;
  });
 }
 function pendingInputs(turnId,{limit=2}={}){
  return db.prepare("SELECT * FROM understanding_pending WHERE json_extract(body,'$.parentTurnId')=? ORDER BY created_at DESC,rowid DESC LIMIT ?").all(turnId,Math.max(1,Math.min(20,limit))).map(pendingEntry).reverse();
 }
 function pendingCount(){return db.prepare('SELECT count(*) n FROM understanding_pending').get().n;}
 function finishPending(turnId,details){
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(turnId);
   if(!row)return null;
   const previous=pendingEntry(row),raw=typeof details.assistantExcerpt==='string'?details.assistantExcerpt:'';
   const assistantExcerpt=safeExcerpt(raw,600);
   const entry={...previous,assistantId:details.assistantId??null,assistantExcerpt,assistantComplete:assistantExcerpt===raw.trim(),toolActivity:!!details.toolActivity,outcome:details.outcome??'unknown'};
   putPending(entry);return entry;
  });
 }
 function markConsolidated(turnIds){
  return store.transact(()=>{
   const record=store.readCurrent('sessiongroup');
   const refs=new Set(record.source_refs??[]);
   for(const id of turnIds){
    const row=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(id);
    if(!row)continue;const entry=pendingEntry(row);
    const userRef=(entry.userComplete?'user-message:':'user-excerpt:')+entry.userId;
    const assistantRef=entry.assistantId?(entry.assistantComplete?'assistant-message:':'assistant-excerpt:')+entry.assistantId:null;
    if(record.change_reason!=='Core semantic consolidation after Chat'||!refs.has(userRef)||(assistantRef&&!refs.has(assistantRef)))throw fail('Pending source has no matching durable consolidation revision');
    db.prepare('DELETE FROM understanding_pending WHERE turn_id=?').run(id);
   }return pendingCount();
  });
 }
 function begin({turnId,sessionId,baseRevision,userMessage=null}){
  if(typeof turnId!=='string'||!turnId||typeof sessionId!=='string'||!Number.isSafeInteger(baseRevision)||baseRevision<0)throw fail('Invalid analysis identity',400);
  return store.transact(()=>{
   const current=slot(1);
   if(current?.turnId===turnId)return view();
   if(current&&active.has(current.phase))throw fail('Previous analysis is still active; review interruption before rotation');
   if(current){
    db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'").run(now(),current.turnId);
    put(2,current);
   }
   const stamp=now();
   put(1,{turnId,sessionId,baseRevision,phase:'analyzing',analysis:null,startedAt:stamp,updatedAt:stamp,finalRevision:null});
   if(userMessage&&typeof userMessage.id==='string'){
    const raw=typeof userMessage.content==='string'?userMessage.content:'',userExcerpt=safeExcerpt(raw,1600);
    putPending({turnId,sessionId,userId:userMessage.id,userExcerpt,userComplete:userExcerpt===raw.trim(),assistantId:null,assistantExcerpt:'',assistantComplete:false,outcome:'not_completed',toolActivity:false,createdAt:stamp});
   }
   return view();
  });
 }
 function update(turnId,patch){
  return store.transact(()=>{
   const current=slot(1);
   if(current?.turnId!==turnId||!active.has(current.phase))throw fail('Analysis turn no longer owns the current slot');
   if(patch.phase&&!active.has(patch.phase)&&!terminal.has(patch.phase))throw fail('Invalid Analysis phase',400);
   const next={...current,...(patch.phase?{phase:patch.phase}:{}),
    ...(patch.analysis?{analysis:normalizeAnalysis(patch.analysis)}:{}),
    ...(patch.notice!==undefined?{notice:clean(patch.notice,300)}:{}),
    ...(Number.isSafeInteger(patch.finalRevision)?{finalRevision:patch.finalRevision}:{}),updatedAt:now()};
   // A pending approval belongs to the exact acting Analysis that proposed it.
   if(next.phase!=='acting'||patch.analysis)
    db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'").run(now(),turnId);
   put(1,next);
   return next;
  });
 }
 function beforeEffect(turnId,action,{direct=false}={}){
  if(isReadOnlyAction(action.risk))return null;
  return store.transact(()=>{
   const current=slot(1);
   if(!direct&&(current?.turnId!==turnId||current.phase!=='acting'||!current.analysis))throw fail('Understanding Analysis must complete before a mutating tool is dispatched');
   if(direct&&current&&active.has(current.phase))throw fail('Understanding Analysis is active; direct mutation must wait until the interaction ends');
   if(effects().unresolved.length)throw fail('An earlier external effect remains uncertain. Inspect actual state or resolve it in Understanding before any further mutation.');
   const fingerprint=hash(JSON.stringify([action.pluginId,action.toolName,canonicalArgs(action.args??{})]));
   if(db.prepare("SELECT id FROM understanding_effects WHERE fingerprint=? AND state='awaiting_approval' LIMIT 1").get(fingerprint))
    throw fail('The same effect already has a pending approval');
   const matches=db.prepare("SELECT * FROM understanding_effects WHERE fingerprint=? AND state IN ('succeeded','dismissed') ORDER BY created_at DESC").all(fingerprint);
   const prior=matches.find(x=>x.state==='dismissed'||x.turn_id===turnId||(!direct&&current.analysis.continuation));
   if(prior&&!(prior.state!=='dismissed'&&action.pluginId==='LocalComputer'&&action.toolName==='start_process'&&prior.turn_id!==turnId&&prior.managed_session&&action.closedProcessSessions?.has(prior.managed_session)))
    throw fail('The same effect is already recorded in this interaction or continued work. Inspect the existing receipt instead of repeating it.');
   const id=crypto.randomUUID(),stamp=now(),readback=readbackRecord(action.pluginId,action.toolName,action.args);
   db.prepare('INSERT INTO understanding_effects(id,turn_id,plugin,tool,risk,fingerprint,readback,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,turnId,clean(action.pluginId,96),clean(action.toolName,160),clean(action.risk,60)||'unknown',fingerprint,readback?JSON.stringify(readback):null,'awaiting_approval',stamp,stamp);
   return {id};
  });
 }
 function effectState(turnId,id,state,details={}){
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_effects WHERE id=? AND turn_id=?').get(id,turnId);
   const allowed={awaiting_approval:['dispatching','blocked','denied'],dispatching:['succeeded','blocked','uncertain']};
   if(!row||!allowed[row.state]?.includes(state))throw fail(state==='dispatching'?'Effect approval is no longer valid':'Invalid Understanding effect transition');
   if(state==='dispatching'){
    const current=slot(1),direct=turnId.startsWith('direct:');
    if(direct?current&&active.has(current.phase):current?.turnId!==turnId||current.phase!=='acting'||!current.analysis)
     throw fail('Effect approval no longer belongs to the active Understanding Analysis');
    if(effects().unresolved.length)throw fail('Unresolved effect prevents dispatch');
   }
   const managed=typeof details.managedSessionId==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(details.managedSessionId)?details.managedSessionId:null;
   db.prepare('UPDATE understanding_effects SET state=?,updated_at=?,external_id=?,managed_session=? WHERE id=?')
    .run(state,now(),clean(details.externalActionId,120)||null,managed,id);
   return {id,status:state};
  });
 }
 function reconcileFromRead(observation){
  const evidence=extractReadback(observation);
  if(!evidence)return [];
  return store.transact(()=>{
   const matched=[];
   for(const row of db.prepare("SELECT * FROM understanding_effects WHERE state='uncertain' AND readback IS NOT NULL").all()){
    const prior=JSON.parse(row.readback);
    if(prior.kind!==evidence.kind||prior.target!==evidence.target||prior.expected!==evidence.expected)continue;
    db.prepare("UPDATE understanding_effects SET state='succeeded',updated_at=?,resolution=? WHERE id=?").run(now(),'Matched independent readback: '+clean(observation.execution.actionId,120),row.id);
    matched.push(row.id);
   }
   return matched;
  });
 }
 function resolve(id,{status,note}){
  if(!['verified_succeeded','verified_failed','not_executed','dismissed'].includes(status)||typeof note!=='string'||!note.trim())throw fail('Explicit review and a reason are required',400);
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_effects WHERE id=?').get(id);
   if(!row||row.state!=='uncertain')throw fail('Effect is not pending review',404);
   const state=status==='verified_succeeded'?'succeeded':status==='dismissed'?'dismissed':'blocked';
   db.prepare('UPDATE understanding_effects SET state=?,updated_at=?,resolution=? WHERE id=?').run(state,now(),'Operator review: '+status+' · '+clean(note,500),id);
   return publicEffect(db.prepare('SELECT * FROM understanding_effects WHERE id=?').get(id));
  });
 }
 function settle(turnId){
  return store.transact(()=>{
   db.prepare("UPDATE understanding_effects SET state='uncertain',updated_at=? WHERE turn_id=? AND state='dispatching'").run(now(),turnId);
   db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'").run(now(),turnId);
   return effects();
  });
 }
 return {view,begin,update,recover,effects,countUnresolved,beforeEffect,beforeDirectEffect:(ticketId,action)=>beforeEffect('direct:'+ticketId,action,{direct:true}),effectState,reconcileFromRead,resolve,settle,pending,captureInput,pendingInputs,pendingCount,finishPending,markConsolidated};
}
