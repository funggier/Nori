import crypto from 'node:crypto';
import {isReadOnlyAction,canonicalArgs,readbackRecord,extractReadback} from '../durable-tasks.js';
import {safeExcerpt} from './structured.js';
import {storedToolOutcome} from '../tool-outcome.js';
import {createSessionAnalysisSlots} from './session-analysis-slots.js';
import {initWorkHistory,appendWorkEvent,readWorkHistory,normalizeWorkResources} from './work-history.js';
const now=()=>new Date().toISOString();
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const active=new Set(['analyzing','acting','consolidating']);
const terminal=new Set(['completed','deferred','interrupted','failed','paused']);
const settledEffects=new Set(['succeeded','blocked','denied']);
const successfulTrace=new Set(['success','unchanged']);
const secret=/(?:https?:\/\/[^\s/]+@|\b(?:sk-[\w-]{12,}|gh[oprsu]_[a-z0-9]{12,}|AKIA[A-Z0-9]{16})\b|\b(?:password|secret|credential|bearer|api[_ -]?key|token)\s*[:=]|รหัสผ่าน\s*[:=])/iu;
const clean=(s,max=1200)=>typeof s==='string'?(secret.test(s)?'[Sensitive detail omitted]':s.trim().slice(0,max)):'';
const fields=['interpretation','goal','context','uncertainty','approach'];
export function normalizeAnalysis(value){
 if(!value||typeof value!=='object'||typeof value.interpretation!=='string'||!value.interpretation.trim()||
  typeof value.goal!=='string'||!value.goal.trim()||typeof value.approach!=='string'||!value.approach.trim()||
  typeof value.continuation!=='boolean')throw fail('Model did not return a valid observable Understanding Analysis',422);
 const workIntent=['continue','revise','conversation','cancel','new'].includes(value.workIntent)?value.workIntent:value.continuation?'continue':'new';
 const continuation=workIntent==='continue'||workIntent==='revise';
 return {...Object.fromEntries(fields.map(key=>[key,clean(value[key])])),continuation,...(value.answerFirst===true?{answerFirst:true}:{}),...(value.evidenceRequired===true?{evidenceRequired:true}:{}),...(['deferred','full'].includes(value.toolContext)?{toolContext:value.toolContext}:{}),workIntent,...(['continue','revise','discuss','pause'].includes(value.liveInputAction)?{liveInputAction:value.liveInputAction}:{})};
}
export function createUnderstandingLifecycle(store,{scope=null,sharedSlots=null}={}){
 const db=store.db;
 if(!sharedSlots){
 db.exec(`CREATE TABLE IF NOT EXISTS analysis_slots(slot INTEGER PRIMARY KEY CHECK(slot IN (1,2)), body TEXT NOT NULL, digest TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS understanding_effects(id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, plugin TEXT NOT NULL, tool TEXT NOT NULL,
 risk TEXT NOT NULL, fingerprint TEXT NOT NULL, readback TEXT, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 external_id TEXT, managed_session TEXT, resolution TEXT);
 CREATE TABLE IF NOT EXISTS understanding_readback_targets(effect_id TEXT PRIMARY KEY REFERENCES understanding_effects(id), probe TEXT NOT NULL);
 CREATE TRIGGER IF NOT EXISTS understanding_readback_cleanup AFTER UPDATE OF state ON understanding_effects
 WHEN NEW.state IN ('succeeded','blocked','denied','dismissed') BEGIN DELETE FROM understanding_readback_targets WHERE effect_id=NEW.id; END;
 CREATE INDEX IF NOT EXISTS understanding_effects_state ON understanding_effects(state,created_at);
 CREATE INDEX IF NOT EXISTS understanding_effects_fingerprint ON understanding_effects(fingerprint,created_at);
 CREATE TABLE IF NOT EXISTS understanding_pending(turn_id TEXT PRIMARY KEY, body TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS legacy_task_archive(id TEXT PRIMARY KEY, source_digest TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS legacy_effect_keys(effect_id TEXT PRIMARY KEY REFERENCES understanding_effects(id), task_id TEXT NOT NULL REFERENCES legacy_task_archive(id), args_digest TEXT NOT NULL, canonical_digest TEXT);
 CREATE INDEX IF NOT EXISTS legacy_effect_digest ON legacy_effect_keys(canonical_digest,args_digest);`);
 if(!db.prepare('PRAGMA table_info(understanding_effects)').all().some(column=>column.name==='outcome'))
  db.exec('ALTER TABLE understanding_effects ADD COLUMN outcome TEXT');
 if(!db.prepare('PRAGMA table_info(understanding_effects)').all().some(column=>column.name==='session_id'))
  db.exec('ALTER TABLE understanding_effects ADD COLUMN session_id TEXT');
 db.exec('CREATE INDEX IF NOT EXISTS understanding_effects_session ON understanding_effects(session_id,created_at); CREATE TABLE IF NOT EXISTS understanding_session_turns(turn_id TEXT PRIMARY KEY,session_id TEXT NOT NULL,created_at TEXT NOT NULL)');
 initWorkHistory(db);
 }
 const sessionSlots=sharedSlots??createSessionAnalysisSlots(db);
 function legacySlot(n){
  const r=db.prepare('SELECT body,digest FROM analysis_slots WHERE slot=?').get(n);
  if(!r)return null;
  if(hash(r.body)!==r.digest)throw fail('Understanding Analysis checksum mismatch',503);
  const parsed=JSON.parse(r.body);
  if(typeof parsed.turnId!=='string'||!active.has(parsed.phase)&&!terminal.has(parsed.phase))throw fail('Understanding Analysis state is invalid',503);
  return parsed;
 }
 function slot(n){return scope?sessionSlots.read(scope.sessionId,n):legacySlot(n);}
 function put(n,value){
  if(scope){
   if(value.sessionId!==scope.sessionId)throw fail('Analysis Session scope ownership mismatch');
   if(n===1)sessionSlots.mirror({...value,executionOwner:'session'});
   else sessionSlots.put(scope.sessionId,n,{...value,executionOwner:'session'});
   return;
  }
  const body=JSON.stringify(value);
  db.prepare('INSERT INTO analysis_slots(slot,body,digest) VALUES(?,?,?) ON CONFLICT(slot) DO UPDATE SET body=excluded.body,digest=excluded.digest').run(n,body,hash(body));
  if(n===1)sessionSlots.mirror(value);
 }
 function view(){return {current:slot(1),previous:slot(2)};}
 // Legacy admission remains Group-serial; expose exact persisted Session state
 // without changing authority or transferring another Session's understanding.
 if(!scope)store.transact(()=>sessionSlots.seed(legacySlot(2),legacySlot(1)));
 function viewSession(sessionId){
  if(scope&&scope.sessionId!==sessionId)throw fail('Analysis Session scope ownership mismatch',404);
  return sessionSlots.view(sessionId,legacySlot(1));
 }
 const ownsSlot=current=>!scope||current?.executionOwner==='session';
 function scopedActive(){return sessionSlots.currentRows().filter(item=>item.executionOwner==='session'&&active.has(item.phase));}
 function forSession(sessionId,role){
  if(scope||!validId(sessionId)||!['root','child'].includes(role))throw fail('Invalid Session lifecycle scope',400);
  return createUnderstandingLifecycle(store,{scope:{sessionId,role,projectId:role==='root'?'sessiongroup':'session-'+sessionId},sharedSlots:sessionSlots});
 }
 const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
 const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
 function importLegacy(tasks){
  if(scope)throw fail('Legacy Task import belongs to the Group');
  if(!Array.isArray(tasks))throw fail('Invalid legacy Task archive source',503);
  return store.transact(()=>{
   let imported=0;
   for(const task of tasks){
    if(!validId(task.id)||!Number.isSafeInteger(task.revision)||!Array.isArray(task.actions))throw fail('Invalid legacy Task archive source',503);
    const sourceDigest=hash(JSON.stringify(canonicalArgs(task)));
    const existing=db.prepare('SELECT * FROM legacy_task_archive WHERE id=?').get(task.id);
    if(existing){
     if(hash(existing.body)!==existing.digest||existing.source_digest!==sourceDigest)throw fail('Legacy Task source changed after migration; review the retained original before continuing',503);
     continue;
    }
    const overview={id:task.id,revision:task.revision,status:clean(task.status,60),goal:clean(task.goal,1600),summary:clean(task.summary,1600),updatedAt:task.updatedAt,sourceMessageId:validId(task.source?.messageId)?task.source.messageId:null,steps:(task.steps??[]).map(s=>({title:clean(s.title,400),status:clean(s.status,60)})),stages:(task.workflow?.stages??[]).map(s=>({id:clean(s.id,80),title:clean(s.title,400),status:clean(s.status,60)}))};
    const body=JSON.stringify(overview);
    db.prepare('INSERT INTO legacy_task_archive(id,source_digest,body,digest) VALUES(?,?,?,?)').run(task.id,sourceDigest,body,hash(body));
    for(const a of task.actions){
     if(isReadOnlyAction(a.risk))continue;
     if(!validId(a.id)||!validHash(a.argsSha256)||(a.canonicalArgsSha256!==undefined&&!validHash(a.canonicalArgsSha256))||!['awaiting_approval','dispatching','succeeded','denied','blocked','uncertain','dismissed'].includes(a.status)||typeof a.pluginId!=='string'||typeof a.toolName!=='string')throw fail('Malformed legacy effect; migration stopped without replay',503);
     const status=a.status==='dispatching'?'uncertain':a.status==='awaiting_approval'?'blocked':a.status;
     const rb=a.readback&&['file_sha256','remote_ref'].includes(a.readback.kind)&&validHash(a.readback.target)&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(a.readback.expected)?{kind:a.readback.kind,target:a.readback.target,expected:a.readback.expected}:null;
     const stamp=typeof a.createdAt==='string'?a.createdAt:now(),managed=typeof a.managedSessionId==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(a.managedSessionId)?a.managedSessionId:null;
     db.prepare('INSERT INTO understanding_effects(id,turn_id,plugin,tool,risk,fingerprint,readback,state,created_at,updated_at,external_id,managed_session,resolution) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(a.id,'legacy:'+task.id+':'+String(a.runId??'unknown'),clean(a.pluginId,96),clean(a.toolName,160),clean(a.risk,60)||'unknown',hash(JSON.stringify(['legacy',task.id,a.id])),rb?JSON.stringify(rb):null,status,stamp,typeof a.updatedAt==='string'?a.updatedAt:stamp,clean(a.externalActionId,120)||null,managed,'Imported legacy receipt; original Task retained');
     db.prepare('INSERT INTO legacy_effect_keys(effect_id,task_id,args_digest,canonical_digest) VALUES(?,?,?,?)').run(a.id,task.id,a.argsSha256,a.canonicalArgsSha256??null);
    }
    imported++;
   }return imported;
  });
 }
 function legacyOverview(){
  if(scope)return [];
  const rows=db.prepare('SELECT * FROM legacy_task_archive').all();
  const tasks=rows.map(row=>{if(hash(row.body)!==row.digest)throw fail('Legacy Task archive checksum mismatch',503);return JSON.parse(row.body)});
  return tasks.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
 }
 const decodeOutcome=value=>{try{return storedToolOutcome(JSON.parse(value))}catch{return null}};
 const publicEffect=r=>({id:r.id,turnId:r.turn_id,...(r.session_id?{sessionId:r.session_id}:{}),pluginId:r.plugin,toolName:r.tool,risk:r.risk,status:r.state,
  createdAt:r.created_at,updatedAt:r.updated_at,externalActionId:r.external_id,managedSessionId:r.managed_session,resolution:r.resolution,...(r.outcome?{outcome:decodeOutcome(r.outcome)}:{}),...(r.turn_id.startsWith('legacy:')?{legacyTaskId:r.turn_id.split(':')[1]}:{})});
 // Explicit historical receipt lookup, scoped to this Group database.
 // No raw tool arguments or result payloads are returned.
 function effectScope(alias=''){
  return scope?{sql:' AND '+alias+'session_id=?',params:[scope.sessionId]}:{sql:'',params:[]};
 }
 function ownsEffect(row){return !scope||row?.session_id===scope.sessionId;}
 function effectReceipt(id){
  if(!validId(id))throw fail('Exact effect or broker action UUID required',400);
  const filter=effectScope();
  const rows=db.prepare('SELECT * FROM understanding_effects WHERE (id=? OR external_id=?)'+filter.sql+' LIMIT 2').all(id,id,...filter.params);
  if(rows.length>1)throw fail('Effect receipt identity is ambiguous',409);
  return rows.length?publicEffect(rows[0]):null;
 }
 function effects(){
  const filter=effectScope();
  const unresolved=db.prepare("SELECT * FROM understanding_effects WHERE state IN ('dispatching','uncertain')"+filter.sql+" ORDER BY created_at").all(...filter.params).map(publicEffect);
  const recent=db.prepare("SELECT * FROM understanding_effects WHERE 1=1"+filter.sql+" ORDER BY created_at DESC,rowid DESC LIMIT 24").all(...filter.params).map(publicEffect);
  const dismissed=db.prepare("SELECT * FROM understanding_effects WHERE state IN ('dismissed','superseded_unverified')"+filter.sql+" ORDER BY created_at").all(...filter.params).map(publicEffect);
  return {unresolved,recent,dismissed};
 }
 function countUnresolved(){
  const filter=effectScope();
  return db.prepare("SELECT count(*) n FROM understanding_effects WHERE state IN ('dispatching','uncertain','dismissed')"+filter.sql).get(...filter.params).n;
 }
 function recover(){
  if(scope)throw fail('Recovery is central to the Group database; never run it from a Session facade');
  return store.transact(()=>{
   const current=slot(1);
   if(current&&active.has(current.phase)){appendWorkEvent(db,current,'interrupted');put(1,{...current,phase:'interrupted',updatedAt:now(),notice:'Interrupted before completion; review actual effects before continuing.'});}
   for(const item of scopedActive()){
    appendWorkEvent(db,item,'interrupted');
    sessionSlots.mirror({...item,phase:'interrupted',updatedAt:now(),notice:'Interrupted before completion; review actual effects before continuing.'});
   }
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
 function pendingScope(sessionId){
  if(scope){
   if(sessionId!==null&&sessionId!==scope.sessionId)throw fail('Pending source is outside the Session scope',404);
   sessionId=scope.sessionId;
  }
  if(sessionId!==null&&!validId(sessionId))throw fail('Exact pending Session UUID required',400);
  return sessionId===null?{sql:'',params:[]}:{sql:" AND json_extract(body,'$.sessionId')=?",params:[sessionId]};
 }
 function pending({limit=3,exclude=null,sessionId=null}={}){
  const scope=pendingScope(sessionId);
  return db.prepare('SELECT * FROM understanding_pending WHERE turn_id<>?'+scope.sql+' ORDER BY created_at,rowid LIMIT ?')
   .all(exclude??'',...scope.params,Math.max(1,Math.min(20,limit))).map(pendingEntry);
 }
 function captureInput({turnId,sessionId,userMessage}){
  if(scope&&scope.sessionId!==sessionId)throw fail('Pending input Session scope mismatch');
  if(typeof turnId!=='string'||!turnId||typeof sessionId!=='string'||typeof userMessage?.id!=='string')throw fail('Invalid Understanding input identity',400);
  const inputKey=turnId+':input:'+userMessage.id;
  return store.transact(()=>{
   const existing=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(inputKey);
   if(existing){const previous=pendingEntry(existing);if(scope&&previous.sessionId!==scope.sessionId)throw fail('Pending input Session scope mismatch');return previous;}
   const raw=typeof userMessage.content==='string'?userMessage.content:'',userExcerpt=safeExcerpt(raw,1600);
   const entry={turnId:inputKey,parentTurnId:turnId,sessionId,userId:userMessage.id,userExcerpt,userComplete:userExcerpt===raw.trim(),assistantId:null,assistantExcerpt:'',assistantComplete:false,outcome:'not_completed',toolActivity:false,createdAt:now()};
   putPending(entry);return entry;
  });
 }
 function pendingInputs(turnId,{limit=2,sessionId=null}={}){
  const scope=pendingScope(sessionId);
  return db.prepare("SELECT * FROM understanding_pending WHERE json_extract(body,'$.parentTurnId')=?"+scope.sql+' ORDER BY created_at DESC,rowid DESC LIMIT ?')
   .all(turnId,...scope.params,Math.max(1,Math.min(20,limit))).map(pendingEntry).reverse();
 }
 function pendingCount({sessionId=null}={}){
  const scope=pendingScope(sessionId);
  return db.prepare('SELECT count(*) n FROM understanding_pending WHERE 1=1'+scope.sql).get(...scope.params).n;
 }
 function finishPending(turnId,details){
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(turnId);
   if(!row)return null;
   const previous=pendingEntry(row),raw=typeof details.assistantExcerpt==='string'?details.assistantExcerpt:'';
   if(scope&&previous.sessionId!==scope.sessionId)throw fail('Pending input Session scope mismatch');
   const assistantExcerpt=safeExcerpt(raw,600);
   const entry={...previous,assistantId:details.assistantId??null,assistantExcerpt,assistantComplete:assistantExcerpt===raw.trim(),toolActivity:!!details.toolActivity,outcome:details.outcome??'unknown'};
   putPending(entry);return entry;
  });
 }
 function markConsolidated(turnIds,{sessionId=null,projectId=scope?.projectId??'sessiongroup',role=scope?.role??null}={}){
  if(scope){
   if(sessionId!==null&&sessionId!==scope.sessionId||projectId!==scope.projectId||role!==scope.role)throw fail('Pending consolidation scope mismatch');
   sessionId=scope.sessionId;
  }
  pendingScope(sessionId);
  if(sessionId===null?projectId!=='sessiongroup':
    projectId!=='session-'+sessionId&&!(projectId==='sessiongroup'&&role==='root'))
   throw fail('Pending consolidation scope does not match its revision project',400);
  return store.transact(()=>{
   const record=store.readCurrent(projectId);
   const refs=new Set(record.source_refs??[]);
   for(const id of turnIds){
    const row=db.prepare('SELECT * FROM understanding_pending WHERE turn_id=?').get(id);
    if(!row)continue;const entry=pendingEntry(row);
    if(sessionId!==null&&entry.sessionId!==sessionId)throw fail('Pending source is outside the Session scope');
    const userRef=(entry.userComplete?'user-message:':'user-excerpt:')+entry.userId;
    const assistantRef=entry.assistantId?(entry.assistantComplete?'assistant-message:':'assistant-excerpt:')+entry.assistantId:null;
    if(record.change_reason!=='Core semantic consolidation after Chat'||!refs.has(userRef)||(assistantRef&&!refs.has(assistantRef)))throw fail('Pending source has no matching durable consolidation revision');
    db.prepare('DELETE FROM understanding_pending WHERE turn_id=?').run(id);
   }return pendingCount({sessionId});
  });
 }
 function begin({turnId,sessionId,baseRevision,userMessage=null}){
  if(scope&&scope.sessionId!==sessionId)throw fail('Analysis Session scope ownership mismatch');
  if(typeof turnId!=='string'||!turnId||typeof sessionId!=='string'||!Number.isSafeInteger(baseRevision)||baseRevision<0)throw fail('Invalid analysis identity',400);
  return store.transact(()=>{
   const current=slot(1);
   const recorded=db.prepare('SELECT session_id FROM understanding_session_turns WHERE turn_id=?').get(turnId);
   if(recorded&&(!scope||recorded.session_id!==sessionId))throw fail('Analysis turn already belongs to a Session scope');
   if(scope){
    const groupOwner=legacySlot(1);
    if(groupOwner&&active.has(groupOwner.phase))throw fail('Legacy Group Analysis is still active');
    if(scopedActive().some(item=>item.sessionId!==sessionId&&item.turnId===turnId))throw fail('Analysis turn already belongs to another Session scope');
   }else if(scopedActive().length)throw fail('A scoped Session Analysis is active; legacy Group admission must wait');
   if(current?.turnId===turnId){if(!ownsSlot(current))throw fail('Analysis turn is recorded in the legacy Group scope');return view();}
   if(recorded)throw fail('Analysis turn is already recorded; do not restart a historical attempt');
   if(current&&active.has(current.phase))throw fail('Previous analysis is still active; review interruption before rotation');
   if(current){
    db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'").run(now(),current.turnId);
    put(2,current);
   }
   const stamp=now();
   if(scope)db.prepare('INSERT INTO understanding_session_turns(turn_id,session_id,created_at) VALUES(?,?,?)').run(turnId,sessionId,stamp);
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
   if(current?.turnId!==turnId||!ownsSlot(current)||!active.has(current.phase))throw fail('Analysis turn no longer owns the current slot');
   if(patch.phase&&!active.has(patch.phase)&&!terminal.has(patch.phase))throw fail('Invalid Analysis phase',400);
   const next={...current,...(patch.phase?{phase:patch.phase}:{}),
    ...(patch.analysis?{analysis:normalizeAnalysis(patch.analysis)}:{}),
    ...(patch.notice!==undefined?{notice:clean(patch.notice,300)}:{}),
    ...(Number.isSafeInteger(patch.finalRevision)?{finalRevision:patch.finalRevision}:{}),updatedAt:now()};
   // A pending approval belongs to the exact acting Analysis that proposed it.
   if(next.phase!=='acting'||patch.analysis)
    db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'").run(now(),turnId);
   if(terminal.has(next.phase))appendWorkEvent(db,next,next.phase,{resources:patch.resources});
   put(1,next);
   return next;
  });
 }
 function conflictsWithUncertainEffect(readback,excludeId=null){
  const rows=db.prepare("SELECT id,readback FROM understanding_effects WHERE state='uncertain'").all();
  return rows.some(row=>{
   if(row.id===excludeId)return false;
   // Missing readback identity cannot prove a resource conflict. Keep the unknown receipt visible and block exact replay by fingerprint, not unrelated work.
    if(!readback||!row.readback)return false;
   let prior;
   try{prior=JSON.parse(row.readback)}catch{return true;}
   return !readback.target||!prior.target||readback.target===prior.target;
  });
 }
 function conflictsWithInFlightEffect(readback,excludeId=null){
  if(!readback?.target)return false;
  return db.prepare("SELECT id,readback FROM understanding_effects WHERE state IN ('awaiting_approval','dispatching') AND readback IS NOT NULL").all().some(row=>{
   if(row.id===excludeId)return false;
   try{return JSON.parse(row.readback).target===readback.target;}catch{return true;}
  });
 }
 function beforeEffect(turnId,action,{direct=false}={}){
  if(isReadOnlyAction(action.risk))return null;
  const readback=readbackRecord(action.pluginId,action.toolName,action.args);
  return store.transact(()=>{
   const current=slot(1);
   if(!direct&&(current?.turnId!==turnId||!ownsSlot(current)||current.phase!=='acting'||!current.analysis))throw fail('Understanding Analysis must complete before a mutating tool is dispatched');
   if(direct&&(current&&active.has(current.phase)||!scope&&scopedActive().length))throw fail('Understanding Analysis is active; direct mutation must wait until the interaction ends');
   if(scope&&conflictsWithInFlightEffect(readback))throw fail('An external effect on this resource is already in flight; wait for its actual outcome');
   if(conflictsWithUncertainEffect(readback))throw fail('An earlier external effect on this resource remains uncertain. Inspect and reconcile that resource before changing it; independent resources may proceed.');
   const fingerprint=hash(JSON.stringify([action.pluginId,action.toolName,canonicalArgs(action.args??{})]));
   if(db.prepare("SELECT id FROM understanding_effects WHERE fingerprint=? AND state IN ('awaiting_approval','dispatching') LIMIT 1").get(fingerprint))
    throw fail('The same effect already has a pending approval or is in flight');
   if(db.prepare("SELECT id FROM understanding_effects WHERE turn_id=? AND fingerprint=? AND state='denied' LIMIT 1").get(turnId,fingerprint))
    throw fail('This interaction already declined the same effect. Do not repeat it without a new user request.');
   const matches=db.prepare("SELECT * FROM understanding_effects WHERE fingerprint=? AND state IN ('succeeded','uncertain','dismissed','superseded_unverified') ORDER BY created_at DESC").all(fingerprint);
   const rawDigest=hash(JSON.stringify(action.args??{})),canonicalDigest=hash(JSON.stringify(canonicalArgs(action.args??{})));
   const legacyMatches=db.prepare("SELECT e.* FROM understanding_effects e JOIN legacy_effect_keys k ON k.effect_id=e.id WHERE e.plugin=? AND e.tool=? AND e.state IN ('succeeded','dismissed') AND (k.canonical_digest=? OR k.args_digest=? OR k.args_digest=?) ORDER BY e.created_at DESC").all(action.pluginId,action.toolName,canonicalDigest,rawDigest,canonicalDigest);
   const prior=[...matches,...legacyMatches].find(x=>['uncertain','dismissed','superseded_unverified'].includes(x.state)||x.turn_id===turnId||(!direct&&current.analysis.continuation));
   if(prior&&!(prior.state==='succeeded'&&action.pluginId==='LocalComputer'&&['start_process','workspace_run_script'].includes(action.toolName)&&prior.turn_id!==turnId&&prior.managed_session&&action.closedProcessSessions?.has(prior.managed_session)))
    throw fail('The same effect is already recorded in this interaction or continued work. Inspect the existing receipt instead of repeating it.');
   const id=crypto.randomUUID(),stamp=now();
   db.prepare('INSERT INTO understanding_effects(id,turn_id,plugin,tool,risk,fingerprint,readback,state,created_at,updated_at,session_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,turnId,clean(action.pluginId,96),clean(action.toolName,160),clean(action.risk,60)||'unknown',fingerprint,readback?JSON.stringify(readback):null,'awaiting_approval',stamp,stamp,scope?.sessionId??(!direct?current?.sessionId??null:null));
   if(readback){
    const probe=readback.kind==='file_sha256'?{name:'file_hash',args:{path:action.args.path,algorithm:'sha256'}}:
      readback.kind==='directory_exists'?{name:'get_file_info',args:{path:action.args.path}}:
      readback.kind==='remote_ref'&&/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(action.args.remote)?{name:'git_remote_ref',args:{repo_path:action.args.repo_path,remote:action.args.remote,ref:action.args.destination}}:null;
    if(probe)db.prepare('INSERT INTO understanding_readback_targets(effect_id,probe) VALUES(?,?)').run(id,JSON.stringify(probe));
   }
   return {id};
  });
 }
 function pendingReadbacks(){
  const filter=effectScope('e.');
  return db.prepare("SELECT e.id,t.probe FROM understanding_effects e JOIN understanding_readback_targets t ON t.effect_id=e.id WHERE e.state='uncertain'"+filter.sql+' ORDER BY e.created_at').all(...filter.params).map(row=>({id:row.id,...JSON.parse(row.probe)}));
 }
 function effectState(turnId,id,state,details={}){
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_effects WHERE id=? AND turn_id=?').get(id,turnId);
   const allowed={awaiting_approval:['dispatching','blocked','denied'],dispatching:['succeeded','blocked','uncertain']};
   if(row&&!ownsEffect(row))throw fail('Effect belongs to another Session scope');
   if(!row||!allowed[row.state]?.includes(state))throw fail(state==='dispatching'?'Effect approval is no longer valid':'Invalid Understanding effect transition');
   if(state==='dispatching'){
    const current=slot(1),direct=turnId.startsWith('direct:');
    if(direct?(current&&active.has(current.phase)||!scope&&scopedActive().length):current?.turnId!==turnId||!ownsSlot(current)||current.phase!=='acting'||!current.analysis)
     throw fail('Effect approval no longer belongs to the active Understanding Analysis');
    if(conflictsWithUncertainEffect(row.readback?JSON.parse(row.readback):null,id))throw fail('An earlier external effect on this resource remains uncertain');
    if(scope&&conflictsWithInFlightEffect(row.readback?JSON.parse(row.readback):null,id))throw fail('An external effect on this resource is already in flight');
   }
   const managed=typeof details.managedSessionId==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(details.managedSessionId)?details.managedSessionId:null;
   const outcome=storedToolOutcome(details.outcome);
   db.prepare('UPDATE understanding_effects SET state=?,updated_at=?,external_id=?,managed_session=?,outcome=COALESCE(?,outcome) WHERE id=?')
    .run(state,now(),clean(details.externalActionId,120)||null,managed,outcome?JSON.stringify(outcome):null,id);
   return {id,status:state};
  });
 }
 function reconcileFromRead(observation){
  const evidence=extractReadback(observation);
  if(!evidence)return [];
  return store.transact(()=>{
   const matched=[];
   const filter=effectScope();
   for(const row of db.prepare("SELECT * FROM understanding_effects WHERE state='uncertain' AND readback IS NOT NULL"+filter.sql).all(...filter.params)){
    const prior=JSON.parse(row.readback);
    if(prior.kind!==evidence.kind||prior.target!==evidence.target||prior.expected!==evidence.expected)continue;
    db.prepare("UPDATE understanding_effects SET state='succeeded',updated_at=?,resolution=? WHERE id=?").run(now(),'Matched independent readback: '+clean(observation.execution.actionId,120),row.id);
    matched.push(row.id);
   }
   return matched;
  });
 }
 function supersedeHistoricalFileEffect(turnId,id,{receiptId,note}){
  return store.transact(()=>{
   const current=slot(1),row=db.prepare("SELECT * FROM understanding_effects WHERE id=? AND state='uncertain'").get(id);
   if(current?.turnId!==turnId||!ownsSlot(current)||current.phase!=='acting'||!current.analysis?.continuation||!row||!ownsEffect(row)||row.turn_id===turnId||
      row.plugin!=='LocalComputer'||!['write_file','create_directory'].includes(row.tool)||row.readback!==null&&JSON.parse(row.readback).kind!=='resource_scope'||
      !validId(receiptId)||typeof note!=='string'||!note.trim())throw fail('Only an earlier uncheckable file effect may be superseded during inspected continuation');
   db.prepare("UPDATE understanding_effects SET state='superseded_unverified',updated_at=?,resolution=? WHERE id=?")
    .run(now(),'Historical outcome remains UNKNOWN; Nori inspected current project via '+receiptId+' and will not replay the old request. '+clean(note,300),id);
   return publicEffect(db.prepare('SELECT * FROM understanding_effects WHERE id=?').get(id));
  });
 }
 function confirmKnowledgeImport(effectId,receiptId){
  return store.transact(()=>{
   const row=db.prepare("SELECT * FROM understanding_effects WHERE id=? AND plugin='EpiWeave' AND tool='epiweave_ingest' AND state='uncertain' AND external_id=?").get(effectId,receiptId);
   if(!row||!ownsEffect(row))return false;
   db.prepare("UPDATE understanding_effects SET state='succeeded',updated_at=?,resolution=? WHERE id=?")
    .run(now(),'Committed EpiWeave import receipt read back by Nori',effectId);
   return true;
  });
 }
 function resolve(id,{status,note}){
  if(!['verified_succeeded','verified_failed','not_executed','dismissed'].includes(status)||typeof note!=='string'||!note.trim())throw fail('Explicit review and a reason are required',400);
  return store.transact(()=>{
   const row=db.prepare('SELECT * FROM understanding_effects WHERE id=?').get(id);
   if(!row||!ownsEffect(row)||!['uncertain','dismissed'].includes(row.state)||row.state==='dismissed'&&status==='dismissed')throw fail('Effect is not pending review',404);
   const state=status==='verified_succeeded'?'succeeded':status==='dismissed'?'dismissed':'blocked';
   const prior=row.state==='dismissed'?' · Previous dismissal: '+clean(row.resolution,500):'';
   db.prepare('UPDATE understanding_effects SET state=?,updated_at=?,resolution=? WHERE id=?').run(state,now(),'Operator review: '+status+' · '+clean(note,500)+prior,id);
   return publicEffect(db.prepare('SELECT * FROM understanding_effects WHERE id=?').get(id));
  });
 }
 function rolloverEvidence(turnId,trace){
  const current=slot(1);
  if(current?.turnId!==turnId||!ownsSlot(current)||current.phase!=='acting'||!current.analysis||countUnresolved()||!Array.isArray(trace))return null;
  const rows=db.prepare('SELECT * FROM understanding_effects WHERE turn_id=? ORDER BY created_at,rowid').all(turnId);
  if(rows.some(r=>!settledEffects.has(r.state)))return null;
  const byJournal=new Map(rows.map(r=>[r.id,r]));
  const byReceipt=new Map(rows.filter(r=>r.external_id).map(r=>[r.external_id,r]));
  const seenActions=new Set(),seenEffects=new Set(),outcomes=[];
  for(const t of trace){
   if(!t||typeof t.pluginId!=='string'||typeof t.toolName!=='string')return null;
   if(t.actionId!=null){
    if(!validId(t.actionId)||seenActions.has(t.actionId))return null;
    seenActions.add(t.actionId);
   }
   const row=t.journalId?byJournal.get(t.journalId):byReceipt.get(t.actionId);
   if(!!t.journaled!==!!row)return null;
   let status=t.status;
   if(row){
    if(seenEffects.has(row.id)||t.readOnly===true||t.pluginId!==row.plugin||t.toolName!==row.tool||
     (t.actionId??null)!==row.external_id)return null;
    const matchedSuccess=row.state==='succeeded'&&successfulTrace.has(status)&&validId(row.external_id);
    const matchedRefusal=(row.state==='blocked'||row.state==='denied')&&status===row.state;
    if(!matchedSuccess&&!matchedRefusal){
     if(!row.resolution||!['tool_error','uncertain'].includes(status))return null;
     status=row.state==='succeeded'?'reconciled_succeeded':row.state;
    }
    seenEffects.add(row.id);
   }else if(t.readOnly===true&&['success','tool_error'].includes(status)){
    if(!validId(t.actionId))return null;
   }else if(!['blocked','denied'].includes(status)||t.actionId!=null||(t.dispatched===true&&t.readOnly!==true))return null;
   outcomes.push({pluginId:clean(t.pluginId,96),toolName:clean(t.toolName,160),status,
    externalActionId:t.actionId??null,readOnly:t.readOnly===true,
    ...(row?{effectId:row.id,managedSessionId:row.managed_session,...(row.outcome?{outcome:decodeOutcome(row.outcome)}:{})}:{}),
     ...(t.operation?{operation:clean(t.operation,80)}:{}),...(!row&&storedToolOutcome(t.outcome)?{outcome:storedToolOutcome(t.outcome)}:{})});
  }
  return seenEffects.size===rows.length?outcomes:null;
 }
 function transferSession(turnId,from,to){
  if(scope)throw fail('Scoped Session continuation retains its Session identity; use explicit handoff instead');
  return store.transact(()=>{
   const current=slot(1);
   if(current?.turnId!==turnId||current.sessionId!==from||current.phase!=='acting'||!current.workCheckpoint||!validId(to)||countUnresolved()||db.prepare("SELECT id FROM understanding_effects WHERE turn_id=? AND state='awaiting_approval' LIMIT 1").get(turnId))throw fail('Understanding transfer boundary changed');
   const handoff={sourceSessionId:from,successorSessionId:to,at:now()};
   const next={...current,sessionId:to,lastHandoff:handoff,updatedAt:handoff.at};
   sessionSlots.transferred(current,handoff);
   put(1,next);return next;
  });
 }
 function workCheckpoint(turnId,{roundsCompleted,trace=[],handoff=null,resources=null}={}){
  if(!Number.isSafeInteger(roundsCompleted)||roundsCompleted<1||!Array.isArray(trace))throw fail('Invalid Understanding work checkpoint',400);
  return store.transact(()=>{
   const current=slot(1);
   if(current?.turnId!==turnId||!ownsSlot(current)||current.phase!=='acting'||!current.analysis)throw fail('Work checkpoint requires the active Understanding Analysis');
   if((current.workCheckpoint?.roundsCompleted??0)>roundsCompleted||((current.workCheckpoint?.roundsCompleted??0)===roundsCompleted&&(!handoff?.semantic||current.workCheckpoint?.handoff?.semantic)))return current.workCheckpoint;
   const counts={};
   for(const row of db.prepare('SELECT state,count(*) n FROM understanding_effects WHERE turn_id=? GROUP BY state').all(turnId))counts[row.state]=row.n;
   const latest=db.prepare('SELECT * FROM understanding_effects WHERE turn_id=? ORDER BY created_at DESC,rowid DESC LIMIT 8').all(turnId).map(publicEffect);
   const readReceipts=trace.filter(item=>item.readOnly===true&&item.status==='success'&&validId(item.actionId)).slice(-8).map(item=>({id:item.actionId,toolName:clean(item.toolName,160)}));
   const cleanHandoff=handoff?{progress:safeExcerpt(handoff.progress,1200),nextStep:safeExcerpt(handoff.nextStep,600),...(handoff.semantic===true?{semantic:true}:{}),...(typeof handoff.strategy?.key==='string'&&/^[a-f0-9]{64}$/.test(handoff.strategy.key)?{strategy:{method:clean(handoff.strategy.method,80),key:handoff.strategy.key}}:{})}:null;
   const checkpoint={roundsCompleted,recordedAt:now(),resources:normalizeWorkResources(resources)??current.workCheckpoint?.resources??null,counts,effectIds:latest.map(x=>x.id),readReceipts,...(cleanHandoff?.progress||cleanHandoff?.nextStep?{handoff:cleanHandoff}:current.workCheckpoint?.handoff?{handoff:current.workCheckpoint.handoff}:{})};
   appendWorkEvent(db,current,'checkpoint',{checkpoint,resources});
   put(1,{...current,workCheckpoint:checkpoint,updatedAt:now()});
   return checkpoint;
  });
 }
 function settle(turnId){
  return store.transact(()=>{
   const filter=effectScope();
   db.prepare("UPDATE understanding_effects SET state='uncertain',updated_at=? WHERE turn_id=? AND state='dispatching'"+filter.sql).run(now(),turnId,...filter.params);
   db.prepare("UPDATE understanding_effects SET state='blocked',updated_at=? WHERE turn_id=? AND state='awaiting_approval'"+filter.sql).run(now(),turnId,...filter.params);
   return effects();
  });
 }
 return {view,viewSession,forSession,begin,update,recover,workHistory:options=>readWorkHistory(db,{...options,...(scope?{sessionId:scope.sessionId}:{})}),effects,effectReceipt,countUnresolved,importLegacy,legacyOverview,workCheckpoint,rolloverEvidence,transferSession,beforeEffect,beforeDirectEffect:(ticketId,action)=>beforeEffect('direct:'+ticketId,action,{direct:true}),effectState,pendingReadbacks,reconcileFromRead,supersedeHistoricalFileEffect,confirmKnowledgeImport,resolve,settle,pending,captureInput,pendingInputs,pendingCount,finishPending,markConsolidated};
}
