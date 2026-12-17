// Source-linked model assessments of *actual* historical Git/process receipts.
// Receipt existence and identity are checked by Core; relevance/direction are
// still semantic hypotheses. No number of model assessments verifies a claim.
import {safeExcerpt} from './understanding/structured.js';
import {workspaceAncestors,workspaceSourceRoots} from './workspace-synthesis.js';
const directions=['supports','refutes','limits'];
const fields={candidate:{type:'integer',minimum:0,maximum:3},source:{type:'integer',minimum:0,maximum:5},relation:{type:'string',enum:directions},quote:{type:'string',maxLength:400},reason:{type:'string',maxLength:240}};
export const assessmentSchema={type:'array',maxItems:2,items:{type:'object',additionalProperties:false,required:Object.keys(fields),properties:fields}};
export const assessmentInstruction='Optional evidence assessment: only if a new structured Git/process receipt in toolEvidence directly bears on an earlier knowledgeContext hypothesis. Give candidate and source indices, supports/refutes/limits, an exact quote from the receipt, and a concise reason including scope. Exit code alone is not proof of arbitrary test assertions. Do not assess generic tool success, repeat the original source or invent an experiment. Relations are provisional model interpretations, not verification. Return [] when unrelated or uncertain.';
export function initWorkspaceAssessments(db){
 db.exec('CREATE TABLE IF NOT EXISTS workspace_learning_assessments(seq INTEGER PRIMARY KEY, group_id TEXT NOT NULL, record_id TEXT NOT NULL, receipt_id TEXT NOT NULL, root TEXT NOT NULL, relation TEXT NOT NULL, quote TEXT NOT NULL, reason TEXT NOT NULL, recorded_at TEXT NOT NULL, UNIQUE(group_id,record_id,root,relation)); CREATE INDEX IF NOT EXISTS workspace_learning_assessments_record ON workspace_learning_assessments(group_id,record_id,seq DESC);');
}
// Re-resolve against the underlying validated observation tables. A proposed
// receipt or a successful process start is never accepted.
function observationRoot(db,gid,source){
 if(typeof source?.id!=='string'||typeof source.excerpt!=='string')return null;
 const row=db.prepare('SELECT receipt,excerpt FROM workspace_learning_inbox WHERE group_id=? AND id=?').get(gid,source?.id);
 if(!row||row.excerpt!==source.excerpt)return null;
 const r=JSON.parse(row.receipt);
 if(r.kind==='process'&&r.endActionId){
  const o=db.prepare("SELECT kind,status,exit_code,repository,start_action_id,end_action_id,started_at,finished_at FROM process_observations WHERE group_id=? AND end_action_id=? AND status IN ('passed','failed','terminated')").get(gid,r.endActionId);
  if(!o||o.kind!==r.operation||o.status!==r.status||o.exit_code!==r.exitCode||o.repository!==r.repositoryId||o.start_action_id!==r.startActionId||o.started_at!==r.startedAt||o.finished_at!==r.finishedAt)return null;
  return {root:'tool-action:'+r.endActionId,excerpt:row.excerpt};
 }
 if(r.kind==='git'&&r.actionId){
  const o=db.prepare('SELECT kind,repository,head,previous_head,clean FROM git_observations WHERE group_id=? AND action_id=?').get(gid,r.actionId);
  if(!o||o.kind!==r.operation||o.repository!==r.repositoryId||o.head!==r.head||o.previous_head!==r.previousHead||(o.clean===null?null:!!o.clean)!==r.clean)return null;
  return {root:'tool-action:'+r.actionId,excerpt:row.excerpt};
 }
 return null;
}
export function eligibleWorkspaceAssessment(db,gid,pool,sources){
 if(!pool.length||!sources.length)return false;
 const roots=sources.map(s=>observationRoot(db,gid,s)?.root).filter(Boolean);
 return roots.length>0&&pool.some(c=>{const prior=workspaceSourceRoots(db,gid,c.id);return prior.size>0&&roots.some(r=>!prior.has(r));});
}
export function persistWorkspaceAssessments(db,gid,proposals,pool,sources){
 if(!Array.isArray(proposals)||proposals.length>2)return {added:0,rejected:0};
 let added=0,rejected=0;
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const p of proposals){
   const candidate=Number.isSafeInteger(p?.candidate)?pool[p.candidate]:null,source=Number.isSafeInteger(p?.source)?sources[p.source]:null;
   const quote=safeExcerpt(p?.quote,400),reason=safeExcerpt(p?.reason,240);
   if(!candidate||!source||!directions.includes(p?.relation)||!quote||!reason||p.quote.length>400||p.reason.length>240){rejected++;continue;}
   const record=db.prepare('SELECT id FROM workspace_learning WHERE group_id=? AND id=?').get(gid,candidate.id);
   const obs=observationRoot(db,gid,source);
   const roots=record?workspaceSourceRoots(db,gid,record.id):null;
   if(!roots?.size||!obs||roots.has(obs.root)||!obs.excerpt.includes(quote)){rejected++;continue;}
   added+=Number(db.prepare('INSERT OR IGNORE INTO workspace_learning_assessments(group_id,record_id,receipt_id,root,relation,quote,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?)').run(gid,record.id,source.id,obs.root,p.relation,quote,reason,new Date().toISOString()).changes);
  }
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return {added,rejected};
}
export function workspaceAssessmentSummary(db,gid,id,{details=false}={}){
 const rows=db.prepare('SELECT relation,count(DISTINCT root) AS roots FROM workspace_learning_assessments WHERE group_id=? AND record_id=? GROUP BY relation').all(gid,id);
 const inheritedConflicts=db.prepare(workspaceAncestors+
  "SELECT k.id AS candidateId,k.title,COUNT(DISTINCT r.root) AS refutingRoots "+
  "FROM ancestors a JOIN workspace_learning k ON k.id=a.id "+
  "JOIN workspace_learning_assessments r ON r.record_id=a.id AND r.group_id=? "+
  "WHERE a.id<>? AND r.relation='refutes' GROUP BY k.id,k.title ORDER BY MAX(r.seq) DESC,k.id LIMIT 4").all(gid,id,gid,gid,id);
 if(!rows.length&&!inheritedConflicts.length)return null;
 const counts=Object.fromEntries(rows.map(x=>[x.relation,x.roots]));
 const state=counts.refutes||inheritedConflicts.length?'potential_conflict':
  counts.limits?'scope_limited':counts.supports?'provisional_support':'unassessed';
 const result={state,distinctRootsByRelation:counts,
  ...(inheritedConflicts.length?{inheritedConflicts}:{}),
  meaning:'Direct assessments are provisional. An inherited conflict identifies an unresolved dependency and does not verify or refute the derived claim.'};
 if(details)result.recent=db.prepare('SELECT relation,receipt_id AS receiptId,root,quote,reason,recorded_at AS recordedAt FROM workspace_learning_assessments WHERE group_id=? AND record_id=? ORDER BY seq DESC LIMIT 4').all(gid,id);
 return result;
}
