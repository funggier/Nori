import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {planStages,readyWorkStages,reopenWorkStages} from './work-plan.js';
import {recoverLegacyLocationRejection} from './location-recovery.js';

const iso=()=>new Date().toISOString();
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f-]{27,40}$/i.test(id);
const text=(s,max=4000)=>String(s??'').trim().slice(0,max);
const STATUSES=new Set(['planned','running','paused','needs_review','completed','cancelled']);
export const isReadOnlyAction=risk=>['read-only','read','read_only','knowledge-read'].includes(risk);
const ACTIONS=new Set(['awaiting_approval','dispatching','succeeded','denied','blocked','uncertain']);
const reconciliationStatuses={
 verified_succeeded:'succeeded',verified_failed:'blocked',not_executed:'blocked',dismissed:'dismissed'
};
const shallow=x=>JSON.parse(JSON.stringify(x));
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const hashArgs=value=>hash(JSON.stringify(value));
// Persist only a digest of a file target, never the raw path or file data.
function absoluteTarget(value){
 if(typeof value!=='string'||!value.trim())return null;
 const target=value.trim();
 if(/^(?:[a-z]:[\\/]|\\\\)/i.test(target))return path.win32.normalize(target).replace(/\\/g,'/').toLowerCase();
 return path.posix.isAbsolute(target)?path.posix.normalize(target):null;
}
function fileWriteTargetHash(pluginId,toolName,args){
 if(pluginId!=='LocalComputer'||toolName!=='write_file')return null;
 const pathInput=args?.path;
 if(typeof pathInput!=='string'||!pathInput.trim())return null;
 const input=pathInput.trim();
 const target=path.win32.isAbsolute(input)?path.win32.normalize(input).replace(/\\/g,'/').toLowerCase():
  path.posix.isAbsolute(input)?path.posix.normalize(input):null;
 return target?hash('LocalComputer/write_file\u0000'+target):null;
}
function remoteTargetHash(repo,remote,ref){
 const target=absoluteTarget(repo);
 if(!target||typeof remote!=='string'||!remote||typeof ref!=='string'||!ref.startsWith('refs/'))return null;
 return hashArgs([target,remote,ref]);
}
const exactCommit=value=>typeof value==='string'&&/^([a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
export function readbackRecord(pluginId,toolName,args){
 if(pluginId==='LocalComputer'){
 if(toolName==='write_file'&&typeof args?.content==='string'){
  const target=absoluteTarget(args.path);
  if(target)return {kind:'file_sha256',target:hash(target),expected:hash(args.content)};
 }
 if(toolName==='edit_file'&&args?.dryRun!==true&&typeof args?.expectedSha256==='string'&&/^[a-f0-9]{64}$/i.test(args.expectedSha256)&&
    typeof args?.expectedTargetSha256==='string'&&/^[a-f0-9]{64}$/i.test(args.expectedTargetSha256)&&
    args.expectedSha256.toLowerCase()!==args.expectedTargetSha256.toLowerCase()){
   const target=absoluteTarget(args.path);
   if(target)return {kind:'file_sha256',target:hash(target),expected:args.expectedTargetSha256.toLowerCase()};
 }
 if(toolName==='create_directory'){
  const target=absoluteTarget(args?.path);
  if(target)return {kind:'directory_exists',target:hash(target),expected:'directory'};
 }
 if(toolName==='git_push_ref'&&exactCommit(args?.source)){
  const target=remoteTargetHash(args.repo_path,args.remote,args.destination);
  if(target)return {kind:'remote_ref',target,expected:args.source.toLowerCase()};
 }
 }
 // For mutations without a deterministic readback, retain a hashed resource scope.
 // These provider/claim identities are taken only from fields whose live schemas
 // define them as the target identity; opaque nested downstream arguments stay unknown.
 let identifiedScope=null;
 if(pluginId==='CreativeApps'&&['creative_set_program_location','vgate_provider_configure','vgate_provider_forget','vgate_provider_set_enabled'].includes(toolName)&&
   ['roblox','blender','unity','godot','monogame','clipstudio','krita'].includes(args?.provider))
  identifiedScope='creative-provider:'+args.provider;
 else if(pluginId==='CreativeApps'&&toolName==='creative_krita_draw_document'&&absoluteTarget(args?.outputDirectory)&&typeof args?.baseName==='string')
  identifiedScope='creative-krita-output:'+absoluteTarget(args.outputDirectory)+'/'+args.baseName.toLowerCase();
 else if(pluginId==='CreativeApps'&&toolName==='creative_krita_install_bridge'&&absoluteTarget(args?.kritaPath))
  identifiedScope='creative-krita-install:'+absoluteTarget(args.kritaPath);
 else if(pluginId==='EpiWeave'&&toolName==='epiweave_record'&&typeof args?.dedupeKey==='string'&&args.dedupeKey.trim())
  identifiedScope='epiweave-claim:'+args.dedupeKey.trim();
 else if(pluginId==='EpiWeave'&&toolName==='epiweave_ingest'&&Array.isArray(args?.claims)&&args.claims.length===1&&
   typeof args.claims[0]?.dedupeKey==='string'&&args.claims[0].dedupeKey.trim())
  identifiedScope='epiweave-claim:'+args.claims[0].dedupeKey.trim();
 else if(pluginId==='EpiWeave'&&toolName==='epiweave_transfer_workspace_hypothesis'&&typeof args?.candidateId==='string'&&args.candidateId.trim())
  identifiedScope='workspace-hypothesis:'+args.candidateId.trim();
 const rawScope=identifiedScope??[args?.path,args?.repo_path,args?.project_path,args?.workspace_path,args?.directory,args?.file_path,args?.projectPath,args?.workspacePath,args?.location,args?.url,args?.local_path,args?.remote_path]
  .find(value=>typeof value==='string'&&value.trim());
 if(rawScope){
    const scope=absoluteTarget(rawScope)||String(rawScope).trim().split(String.fromCharCode(92)).join('/').replace(/[/]+$/,'').toLowerCase();
   if(scope)return {kind:'resource_scope',target:hash(pluginId==='LocalComputer'?scope:pluginId+'::'+scope),expected:hash(JSON.stringify([toolName,canonicalArgs(args??{})]))};
 }
}
export function extractReadback({pluginId,execution,args}){
 if(pluginId!=='LocalComputer'||execution?.success!==true||!uuid(execution.actionId)||execution.result?.isError)return null;
 const names=['file_hash','git_remote_ref','get_file_info'];
 if(!names.includes(execution.toolName))return null;
 const result=execution.result?.structuredContent;
 let observed=result?.result??result;
 if(!observed){
  const block=execution.result?.content?.find(item=>item.type==='text'&&typeof item.text==='string');
  if(!block||block.text.length>150000)return null;
  try{observed=JSON.parse(block.text);}catch{return null;}
 }
 if(execution.toolName==='get_file_info'){
  const target=absoluteTarget(args?.path);
  if(!target||target!==absoluteTarget(observed?.path)||observed?.type!=='directory')return null;
  return {kind:'directory_exists',target:hash(target),expected:'directory'};
 }
 if(execution.toolName==='file_hash'){
  if(observed?.algorithm!=='sha256'||observed.stability?.stable_observed!==true||
   observed.stability.path_identity_stable!==true||!observed.digest||!/^[a-f0-9]{64}$/i.test(observed.digest))return null;
  const target=absoluteTarget(args?.path);
  if(!target||target!==absoluteTarget(observed.path))return null;
  return {kind:'file_sha256',target:hash(target),expected:observed.digest.toLowerCase()};
 }
 if(observed?.found!==true||!exactCommit(observed.sha))return null;
 const target=remoteTargetHash(args?.repo_path,args?.remote,args?.ref);
 if(!target||target!==remoteTargetHash(observed.repo_root,observed.remote,observed.ref))return null;
 return {kind:'remote_ref',target,expected:observed.sha.toLowerCase()};
}
export function canonicalArgs(value){
 if(Array.isArray(value))return value.map(canonicalArgs);
 if(value===null||typeof value!=='object')return value;
 return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalArgs(value[key])]));
}
function atomicWrite(target,obj){
 fs.mkdirSync(path.dirname(target),{recursive:true});
 const temp=target+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(temp,JSON.stringify(obj,null,2)+'\n',{encoding:'utf8',flag:'wx'});fs.renameSync(temp,target)}
 finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true})}
}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const truncate=(s,max)=>text(s,max);
const safeSteps=(items,previous=[])=>{
 if(!Array.isArray(items)||items.length>100)throw fail('Task steps must be an array of at most 100 items');
 return items.map((item,i)=>{
   const title=typeof item==='string'?item:item?.title;
   if(typeof title!=='string'||!title.trim()||title.length>400)throw fail('Each task step must have a title (max 400 characters)');
   const status=typeof item==='string'?'pending':item.status||'pending';
   if(!['pending','in_progress','verified','blocked','skipped'].includes(status))throw fail('Invalid task step status');
   const cleanTitle=title.trim();
   const step={id:i+1,title:cleanTitle,status};
   // Only preserve human-reviewed evidence on unchanged, uniquely named,
   // still-verified steps; never trust verification objects from API payloads.
   const before=previous.filter(s=>s.title===cleanTitle&&s.status==='verified');
   const afterCount=items.filter(s=>(typeof s==='string'?s:s?.title)?.trim()===cleanTitle).length;
   if(status==='verified'&&before.length===1&&afterCount===1&&before[0].verification)
     step.verification=before[0].verification;
   return step;
 });
};
export function createDurableTasks({store}){
 const root=store.baseDir,checkpointTasks=[];
 const rootDir=gid=>{
   // Never trust caller-supplied IDs to build paths until Store validated them.
   store.getGroup(gid);
   return path.join(root,'SessionGroups',gid,'Tasks');
 };
 const file=(gid,tid)=>{
   if(!uuid(tid))throw fail('Invalid Task ID',400);
   const dir=path.join(rootDir(gid),tid);
   const p=path.join(dir,'task.json');
   if(!fs.existsSync(p))throw fail('Task not found',404);
   return p;
 };
 const load=(gid,tid)=>read(file(gid,tid));
 function save(gid,task){
   task.revision++;
   task.updatedAt=iso();
   atomicWrite(file(gid,task.id),task);
   return shallow(task);
 }
 function expect(task,revision){
   if(!Number.isInteger(revision)||task.revision!==revision)throw fail('Task revision conflict',409);
 }
 function unsettled(task){return task.actions.some(x=>x.status==='dispatching'||x.status==='uncertain')}
 function settleControl(task){
   const {action,at}=task.chatControl;
   const uncertain=unsettled(task);
   task.chatControl={action,at};
   task.status=uncertain?'needs_review':action==='stop'?'cancelled':'paused';
   task.pauseReason=uncertain?'Tool outcome remains unconfirmed':
     action==='stop'?'Stopped by the user in Chat':'Paused by the user in Chat';
 }
 function* taskFiles(gid){
   const dir=rootDir(gid);
   let entries;
   try{entries=fs.readdirSync(dir,{withFileTypes:true});}
   catch(error){if(error.code==='ENOENT')return;throw error;}
   for(const entry of entries){
     if(!entry.isDirectory()||!uuid(entry.name))continue;
     const filePath=path.join(dir,entry.name,'task.json');
     try{yield {filePath,task:read(filePath)};}
     catch(error){if(error.code!=='ENOENT')throw error;}
   }
 }
 function recover(task){
   let dirty=false;
   for(const action of task.actions){
     if(action.status==='dispatching'||action.status==='awaiting_approval'){
       // Approval is never usable after process restart. Dispatch may have
       // reached an external service before the Core crashed.
       const wasDispatching=action.status==='dispatching';
       action.status=wasDispatching&&!isReadOnlyAction(action.risk)?'uncertain':'blocked';
       action.updatedAt=iso();
       action.note=action.status==='uncertain'
         ?'Core restarted during tool dispatch; external outcome is unknown. Inspect before continuing.'
         :wasDispatching?'Core restarted before receiving a read-only Tool result.'
         :'Previous approval expired on Core restart. A new authorization is required.';
       dirty=true;
     }
   }
   if(task.chatControl?.pending||task.status==='running'||(unsettled(task)&&(task.status!=='needs_review'||task.runId||task.runningSessionId))){
     task.status=unsettled(task)?'needs_review':'paused';
     task.runningSessionId=null;task.runId=null;
     task.pauseReason=task.status==='needs_review'
       ?'One or more external Tool outcomes require review; no action was automatically replayed.'
       :'Nori Core restarted; resume must be explicitly requested.';
     if(task.chatControl?.pending)settleControl(task);
     task.checkpoint={...task.checkpoint,status:task.status,reason:task.pauseReason,updatedAt:iso()};
     dirty=true;
   }
   return dirty;
 }
 // Scan only known Group roots and known Task files. Never execute anything.
 for(const group of store.listGroups()){
   const recent=[];
   for(const {filePath,task} of taskFiles(group.id)){
     if(recover(task)){
       task.revision++;
       task.updatedAt=iso();
       atomicWrite(filePath,task);
     }
     if(task.checkpoint)recent.push(task);
   }
   recent.sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt));
   for(const task of recent.slice(-12))checkpointTasks.push({gid:group.id,taskId:task.id});
 }
 return{
   takeStartupCheckpoints(){return checkpointTasks.splice(0)},
   exportForUnderstanding(gid){
     return [...taskFiles(gid)].map(({filePath,task})=>{
       if(task.groupId!==gid||!uuid(task.id)||path.basename(path.dirname(filePath))!==task.id||!Array.isArray(task.actions))throw fail('Invalid legacy Task source; preserve it for inspection',409);
       return shallow(task);
     });
   },
   countUnresolvedToolReceipts(){
     let count=0;
     for(const group of store.listGroups()){
       for(const {task} of taskFiles(group.id)){
         for(const action of task.actions){
           if(['uncertain','dismissed'].includes(action.status)||
             (action.status==='dispatching'&&!isReadOnlyAction(action.risk)))count++;
         }
       }
     }
     return count;
   },
   create(gid,{goal,sessionId=null,steps=[],summary=''}={},source=null){
     const g=rootDir(gid);
     if(typeof goal!=='string'||!goal.trim()||goal.length>8000)throw fail('Task goal is required (1–8000 characters)');
     if(sessionId)store.getSession(gid,sessionId);
     const id=crypto.randomUUID(),created=iso();
     const record={schema:1,id,groupId:gid,goal:goal.trim(),summary:truncate(summary,12000),
       steps:safeSteps(steps),status:'planned',revision:0,actions:[],
       createdAt:created,updatedAt:created,originSessionId:sessionId,sessionId,
       runningSessionId:null,runId:null,pauseReason:null,checkpoint:null,lastAnswer:null,
       ...(source?{source}: {})};
     atomicWrite(path.join(g,id,'task.json'),record);
     return shallow(record);
   },
   list(gid){
     const dir=rootDir(gid);
     if(!fs.existsSync(dir))return[];
     return fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isDirectory()&&uuid(x.name))
       .flatMap(x=>{try{const p=path.join(dir,x.name,'task.json');return fs.existsSync(p)?[read(p)]:[]}catch{return[]}})
       .map(x=>({id:x.id,goal:x.goal,status:x.status,revision:x.revision,
         updatedAt:x.updatedAt,actionCount:x.actions.length,unresolved:x.actions.filter(a=>a.status==='uncertain').length,
         originSessionId:x.originSessionId,sessionId:x.sessionId,runningSessionId:x.runningSessionId,
         ...(x.chatControl?.action==='stop'?{stoppedByOperator:true}:{})}))
       .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
   },
   listForSession(gid,sid){
     store.getSession(gid,sid);
     return this.list(gid).filter(item=>{
       const task=load(gid,item.id);
       return (task.sessionId||task.runningSessionId||task.originSessionId)===sid;
     });
   },
   deleteForSession(gid,sid){
     store.getSession(gid,sid);
     const removed=[];
     for(const {filePath,task} of taskFiles(gid)){
       if((task.sessionId||task.runningSessionId||task.originSessionId)!==sid)continue;
       if(task.status==='running')
         throw fail('Session still owns a running Task; finish or stop it before deletion',409);
       fs.rmSync(path.dirname(filePath),{recursive:true,force:false,maxRetries:2,retryDelay:100});
       removed.push(task.id);
     }
     return {deletedTaskIds:removed,count:removed.length};
   },
   moveToSession(gid,tid,{sourceSessionId,successorSessionId,expectedRevision}={}){
     const task=load(gid,tid);expect(task,expectedRevision);
     const owner=task.sessionId||task.runningSessionId||task.originSessionId;
     if(owner!==sourceSessionId||!['planned','paused'].includes(task.status)||unsettled(task))
       throw fail('Task is not eligible for an explicit Session handoff',409);
     const successor=store.getSession(gid,successorSessionId);
     if(successor.handoff?.taskId!==tid||successor.handoff?.sourceSessionId!==sourceSessionId)
       throw fail('Successor Session does not reference this Task handoff',409);
     task.sessionId=successorSessionId;
     task.checkpoint={...(task.checkpoint||{}),status:task.status,reason:'Explicit operator-confirmed Session handoff',
       continuation:{sourceSessionId,successorSessionId,at:iso()}};
     return save(gid,task);
   },
   get(gid,tid){return shallow(load(gid,tid))},
   control(gid,tid,{expectedRevision,action,runId}={}){
     if(!['pause','stop'].includes(action))throw fail('Invalid Chat Task control');
     const task=load(gid,tid);expect(task,expectedRevision);
     if(runId!==undefined&&runId!==task.runId)throw fail('Task run changed before Chat control',409);
     if(['completed','cancelled'].includes(task.status)||task.chatControl?.action==='stop')
       return shallow(task);
     if(task.chatControl?.action===action)return shallow(task);
     const active=Boolean(task.runId);
     task.chatControl={action,at:iso(),...(active?{pending:true,runId:task.runId}:{})};
     if(active)return save(gid,task);
     settleControl(task);
     task.checkpoint={...task.checkpoint,status:task.status,reason:task.pauseReason,updatedAt:iso()};
     return save(gid,task);
   },
   reconcileFromRead(gid,tid,observation){
     const task=load(gid,tid);
     if(task.runId||task.status==='running')return null;
     const observed=extractReadback(observation);
     if(!observed)return null;
     const matches=task.actions.filter(action=>action.status==='uncertain'&&
       action.pluginId==='LocalComputer'&&action.readback?.kind===observed.kind&&
       action.readback.target===observed.target&&action.readback.expected===observed.expected);
     // A single observation cannot identify two indistinguishable writes.
     if(matches.length!==1)return null;
     const [action]=matches;
     const at=iso();
     action.status='succeeded';action.updatedAt=at;
     action.reconciliation={outcome:'verified_succeeded',kind:'live_readback',at,
       observationActionId:observation.execution.actionId,observationTool:observation.execution.toolName};
     if(!unsettled(task)){
       task.status=task.chatControl?.action==='stop'?'cancelled':'paused';
       task.pauseReason='A read-only check verified the requested external state';
       task.checkpoint={...task.checkpoint,status:task.status,reason:task.pauseReason,updatedAt:at};
     }
     return save(gid,task);
   },
   update(gid,tid,{expectedRevision,goal,summary,steps,status,note}={}){
     const task=load(gid,tid);expect(task,expectedRevision);
     if(task.status==='running')throw fail('Cannot edit Task while a Chat turn is executing',409);
     if(goal!==undefined){if(typeof goal!=='string'||!goal.trim()||goal.length>8000)throw fail('Invalid Task goal');task.goal=goal.trim()}
     if(summary!==undefined){if(typeof summary!=='string'||summary.length>12000)throw fail('Invalid Task summary');task.summary=summary}
     if(steps!==undefined)task.steps=safeSteps(steps,task.steps);
     if(status!==undefined){
       if(!['planned','paused','completed','cancelled'].includes(status))throw fail('Invalid manually editable Task status');
       if(unsettled(task))throw fail('Uncertain external actions require reconciliation before changing Task status',409);
       task.status=status;task.pauseReason=note?truncate(note,1000):null;
     }
     return save(gid,task);
   },
   applySuggestedPlan(gid,tid,{expectedRevision,steps,model,confirmed}={}){
     if(confirmed!==true)throw fail('Explicit user confirmation is required',400);
     const task=load(gid,tid);expect(task,expectedRevision);
     if(!['planned','paused'].includes(task.status)||unsettled(task))
       throw fail('Only a settled, open Task can accept suggested steps',409);
     if(!Array.isArray(steps)||steps.length<1||steps.length>30)
       throw fail('Suggested plan must contain 1–30 steps',400);
     // A model never gets to assert completion. Existing statuses are immutable here.
     const suggested=safeSteps(steps.map(step=>{
       if(typeof step!=='string')throw fail('Suggested steps must be plain titles',400);
       return step;
     }));
     const known=new Set(task.steps.map(step=>step.title.toLocaleLowerCase()));
     let added=0;
     for(const item of suggested){
       const key=item.title.toLocaleLowerCase();
       if(known.has(key))continue;
       if(task.steps.length>=100)throw fail('Task step limit (100) reached',409);
       known.add(key);
       task.steps.push({id:task.steps.length+1,title:item.title,status:'pending'});
       added++;
     }
     if(!added)throw fail('The proposal contains no new steps',409);
     task.lastPlanning={model:truncate(model,128),acceptedAt:iso(),addedSteps:added,source:'model_proposal_confirmed_by_user'};
     return save(gid,task);
   },
   progress(gid,tid){
     const task=load(gid,tid);
     const count=status=>task.steps.filter(s=>s.status===status).length;
     return{
       taskId:task.id,revision:task.revision,total:task.steps.length,
       pending:count('pending'),inProgress:count('in_progress'),blocked:count('blocked'),
       skipped:count('skipped'),verified:count('verified'),
       verifiedWithAttestation:task.steps.filter(s=>s.status==='verified'&&s.verification?.kind==='operator_attestation').length,
       legacyVerifiedWithoutAttestation:task.steps.filter(s=>s.status==='verified'&&!s.verification).length,
       events:shallow((task.progressEvents||[]).slice(-100))
     };
   },
   recordProgress(gid,tid,{expectedRevision,stepId,status,note='',actionIds=[],confirmed}={}){
     if(confirmed!==true)throw fail('Explicit operator confirmation is required',400);
     const task=load(gid,tid);expect(task,expectedRevision);
     if(!['planned','paused'].includes(task.status)||unsettled(task))
       throw fail('Task must be paused and free of uncertain Tool actions before progress can change',409);
     if(!Number.isInteger(stepId)||stepId<1)throw fail('Invalid Task step ID',400);
     const step=task.steps.find(s=>s.id===stepId);
     if(!step)throw fail('Task step not found',404);
     if(!['pending','in_progress','blocked','skipped','verified'].includes(status))
       throw fail('Invalid progress status',400);
     if(typeof note!=='string'||note.length>2000)
       throw fail('Progress evidence must be text up to 2000 characters',400);
     if(!Array.isArray(actionIds)||actionIds.length>20||actionIds.some(x=>!uuid(x))||
        new Set(actionIds).size!==actionIds.length)
       throw fail('Invalid or duplicate Tool Action evidence references',400);
     for(const id of actionIds){
       if(!task.actions.some(a=>a.id===id&&a.status==='succeeded'))
         throw fail('Only succeeded Tool Actions from this Task may be referenced',400);
     }
     if(status==='verified'&&note.trim().length<20)
       throw fail('Verified status requires an operator evidence note (20–2000 characters)',400);
     if(step.status===status && !(status==='verified'&&!step.verification))
       throw fail('The step already has that status; no progress event was recorded',409);
     if((task.progressEvents||[]).length>=500)
       throw fail('Task Progress Event limit reached (500)',429);
     const when=iso(),event={
       id:crypto.randomUUID(),stepId:step.id,stepTitleSha256:crypto.createHash('sha256').update(step.title).digest('hex'),
       fromStatus:step.status,toStatus:status,source:'operator_confirmation',
       note:note.trim(),actionIds:[...actionIds],at:when
     };
     step.status=status;
     // Verified is a user attestation, NOT cryptographic or model proof.
     // Discard old evidence when status changes, retain the immutable event.
     delete step.verification;
     if(status==='verified')step.verification={
       kind:'operator_attestation',evidenceNote:note.trim(),actionIds:[...actionIds],verifiedAt:when,eventId:event.id
     };
     if(!task.progressEvents)task.progressEvents=[];
     task.progressEvents.push(event);
     return save(gid,task);
   },
   startTurn(gid,tid,sid,expectedRevision){
     store.getSession(gid,sid);
     const task=load(gid,tid);
     if(expectedRevision!==undefined)expect(task,expectedRevision);
     const owner=task.sessionId||task.runningSessionId||task.originSessionId;
     if(owner&&owner!==sid)throw fail('Task belongs to a different Session; use an explicit Context handoff to continue it',409);
     if(!owner)task.sessionId=sid;
     if(task.status==='running')throw fail('Task already has a running Chat turn',409);
     if(task.chatControl?.action==='stop')throw fail('Task was stopped by the user',409);
     if(task.status==='needs_review'&&recoverLegacyLocationRejection(task,rootDir(gid),read)){
       if(!unsettled(task))task.status='paused';
       save(gid,task);
     }
     if(task.status==='needs_review'||unsettled(task))throw Object.assign(
       fail('Task contains unresolved tool outcomes. Reconcile first; never replay automatically.',409),{code:'TASK_NEEDS_REVIEW'});
     if(['completed','cancelled'].includes(task.status))throw fail('Task is closed; create another Task to continue',409);
     const runId=crypto.randomUUID();
     delete task.chatControl;
     task.status='running';task.runId=runId;task.runningSessionId=sid;
     task.pauseReason=null;task.checkpoint={status:'running',reason:'Chat turn started',updatedAt:iso(),runId};
     return{task:save(gid,task),runId};
   },
   transferTurn(gid,tid,{runId,sourceSessionId,successorSessionId,expectedRevision,understandingCheckpoint}){
     const task=load(gid,tid);expect(task,expectedRevision);
     if(task.status!=='running'||task.runId!==runId||task.runningSessionId!==sourceSessionId||unsettled(task))
       throw fail('Task is no longer safe to transfer',409);
     const successor=store.getSession(gid,successorSessionId);
     if(successor.status!=='running'||successor.handoff?.taskId!==tid||
       successor.handoff.sourceSessionId!==sourceSessionId||
       successor.handoff.provenance?.runId!==runId)
       throw fail('Successor Session does not own this Task continuation',409);
     task.runningSessionId=successorSessionId;
     task.sessionId=successorSessionId;
     const continuation={sourceSessionId,successorSessionId,understandingCheckpoint,at:iso()};
     task.checkpoint={...task.checkpoint,updatedAt:iso(),continuation};
     return save(gid,task);
   },
   recordRoundCheckpoint(gid,tid,{runId,expectedRevision,understandingCheckpoint}){
     const task=load(gid,tid);expect(task,expectedRevision);
     if(task.status!=='running'||task.runId!==runId||unsettled(task))
       throw fail('Task run is no longer safe to continue',409);
     const actionIds=task.actions.filter(action=>action.runId===runId&&action.status==='succeeded').map(action=>action.id);
     task.checkpoint={...task.checkpoint,updatedAt:iso(),roundContinuation:{actionIds,understandingCheckpoint}};
     return save(gid,task);
   },
   planWorkflow(gid,tid,runId,titles,dependencies){
     const task=load(gid,tid);
     if(task.status!=='running'||task.runId!==runId)throw fail('This turn does not own the work plan',409);
     if(task.workflow)return shallow(task.workflow);
     const stages=safeSteps(titles);
     if(stages.length<2||stages.length>8)throw fail('A work plan needs two to eight ordered stages');
     if(new Set(stages.map(stage=>stage.title)).size!==stages.length)throw fail('Stage titles must be distinct');
     task.workflow={stages:planStages(stages.map(stage=>stage.title),dependencies),
       actionOffset:task.actions.length};
     return save(gid,task).workflow;
   },
   checkpointWorkflowStage(gid,tid,runId,stageId,summary){
     const task=load(gid,tid);
     if(task.status!=='running'||task.runId!==runId||unsettled(task))
       throw fail('This turn cannot checkpoint a stage while an external outcome is unresolved',409);
     const workflow=task.workflow;
     const stage=readyWorkStages(workflow).find(item=>item.id===stageId);
     if(!stage)throw fail('The next pending stage must have all dependencies complete',409);
     stage.actionIds=task.actions.slice(workflow.actionOffset)
       .filter(action=>action.status==='succeeded').map(action=>action.id);
     stage.summary=summary;
     stage.status='checkpointed';
     stage.checkpointedAt=iso();
     workflow.actionOffset=task.actions.length;
     return save(gid,task).workflow;
   },
   reopenWorkflowStage(gid,tid,runId,stageId,summary){
     const task=load(gid,tid);
     if(task.status!=='running'||task.runId!==runId||unsettled(task))
       throw fail('This turn cannot reopen a stage while an external outcome is unresolved',409);
     const workflow=task.workflow;
     if(!workflow?.stages.some(stage=>stage.id===stageId&&stage.status==='checkpointed'))
       throw fail('Only a checkpointed work stage can be reopened',409);
     reopenWorkStages(workflow,stageId);
     workflow.lastReopened={stageId,summary,at:iso()};
     workflow.actionOffset=task.actions.length;
     return save(gid,task).workflow;
   },
   beforeAction(gid,tid,runId,{pluginId,toolName,args,risk='unknown',closedProcessSessions}={}){
     const task=load(gid,tid);
     if(task.status!=='running'||task.runId!==runId)throw fail('Task run no longer owns this Tool call',409);
     if(task.chatControl?.pending)throw fail('Chat operator requested a pause or stop',409);
     const digest=hashArgs(args??{}),canonicalDigest=hashArgs(canonicalArgs(args??{}));
     const fileTargetSha256=fileWriteTargetHash(pluginId,toolName,args);
     const readback=readbackRecord(pluginId,toolName,args);
     // A model must not rewrite a file already written in this same Run's
     // source Session merely because context was compacted and transferred.
     // Deliberate edits in a later user Chat turn have a separate runId.
     const transferAt=task.checkpoint?.continuation?.at;
     const checkpointActionIds=task.checkpoint?.roundContinuation?.actionIds||[];
     if(fileTargetSha256&&(transferAt||checkpointActionIds.length)&&task.actions.some(a=>a.runId===runId&&
       a.pluginId===pluginId&&a.toolName===toolName&&a.status==='succeeded'&&
       a.fileTargetSha256===fileTargetSha256&&(checkpointActionIds.includes(a.id)||(transferAt&&a.createdAt<=transferAt))))
       throw fail('This file was already written successfully before automatic Session continuation. Do not replay the write; continue remaining steps or request an explicit edit.',409);
     const safeRisk=truncate(risk,60);
     const readOnly=isReadOnlyAction(safeRisk);
     if(!readOnly){
       const matches=task.actions.filter(a=>a.pluginId===pluginId&&a.toolName===toolName&&
         (a.canonicalArgsSha256===canonicalDigest||a.argsSha256===digest||a.argsSha256===canonicalDigest));
       if(matches.some(a=>a.status==='dismissed'))
         throw fail('The user dismissed review of this Tool call and its outcome is unknown. Do not repeat it in this Task.',409);
       const prior=matches.findLast(a=>a.status==='succeeded');
       const managedStart=pluginId==='LocalComputer'&&toolName==='start_process';
       const previouslyClosed=managedStart&&prior?.runId!==runId&&prior?.managedSessionId&&
         closedProcessSessions?.has(prior.managedSessionId);
       if(prior&&!previouslyClosed)
         throw fail(managedStart&&prior.managedSessionId?
           'This process was started earlier. Check whether managed session '+prior.managedSessionId+' has closed with session_status before starting it again in a later chat turn.':
           'This side-effect Tool call already succeeded in this Task. Automatic duplicate execution is blocked. Verify the prior action before making a new deliberate request.',409);
     }
     const action={id:crypto.randomUUID(),runId,pluginId:truncate(pluginId,96),toolName:truncate(toolName,160),
       risk:safeRisk,argsSha256:digest,canonicalArgsSha256:canonicalDigest,
       ...(fileTargetSha256?{fileTargetSha256}:{}),...(readback?{readback}:{}),
       status:'awaiting_approval',createdAt:iso(),updatedAt:iso(),note:null,externalActionId:null};
     task.actions.push(action);save(gid,task);
     return shallow(action);
   },
   actionState(gid,tid,runId,aid,status,{note,externalActionId,managedSessionId}={}){
     if(!ACTIONS.has(status))throw fail('Invalid Task Tool action status');
     const task=load(gid,tid);
     if(task.runId!==runId||task.status!=='running')throw fail('Task run no longer owns this Tool call',409);
     if(status==='dispatching'&&task.chatControl?.pending)throw fail('Chat operator requested a pause or stop',409);
     const action=task.actions.find(x=>x.id===aid&&x.runId===runId);
     if(!action)throw fail('Task action not found',404);
     const allowed={
       awaiting_approval:['dispatching','denied','blocked'],
       dispatching:['succeeded','blocked','uncertain']
     };
     if(!allowed[action.status]?.includes(status))throw fail('Invalid Task action transition '+action.status+' -> '+status,409);
     action.status=status;action.updatedAt=iso();
     action.note=note?truncate(note,700):null;
     if(externalActionId)action.externalActionId=truncate(externalActionId,120);
     if(status==='succeeded'&&action.pluginId==='LocalComputer'&&action.toolName==='start_process'&&
       typeof managedSessionId==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(managedSessionId))
       action.managedSessionId=managedSessionId;
     if(status==='uncertain'){task.status='needs_review';task.pauseReason='Tool outcome unknown; reconcile before resuming'}
     return save(gid,task);
   },
   finishTurn(gid,tid,runId,{result='paused',answer='',summary}={}){
     const task=load(gid,tid);
     if(task.runId!==runId)return shallow(task); // Older turn cannot overwrite a newer run.
     // An approval not yet granted when the turn ended is unusable. Never
     // carry a previous approval into a future Session or turn.
     for(const action of task.actions){
       if(action.runId===runId&&action.status==='awaiting_approval'){
         action.status='blocked';action.updatedAt=iso();
         action.note='Approval expired when the Chat turn ended.';
       }else if(action.runId===runId&&action.status==='dispatching'){
         action.status=isReadOnlyAction(action.risk)?'blocked':'uncertain';
         action.updatedAt=iso();
         action.note=action.status==='uncertain'
           ?'Chat ended before the external Tool outcome was recorded. Inspect before continuing.'
           :'Chat ended before receiving a read-only Tool result.';
       }
     }
     const uncertain=unsettled(task);
     const finishedWorkflow=result==='success'&&task.workflow?.stages.every(stage=>stage.status==='checkpointed');
     task.status=uncertain?'needs_review':finishedWorkflow?'completed':'paused';
     task.runningSessionId=null;task.runId=null;
     task.pauseReason=uncertain?'Tool outcome remains unconfirmed'
       :finishedWorkflow?null
       :result==='interrupted'?'Chat stopped/interrupted; explicit resume required'
       :result==='error'?'Chat failed; review before another turn'
       :result==='round_limit'?'Model call limit reached; continue from the recorded Tool receipts'
       :result==='tool_limit'?'Tool call limit reached; continue from the recorded Tool receipts'
       :result==='workflow_incomplete'?'Continue the next pending workflow stage'
        :'Chat turn complete; Task remains open until explicitly marked complete';
     if(task.chatControl?.pending)settleControl(task);
     task.checkpoint={...task.checkpoint,status:task.status,reason:task.pauseReason,updatedAt:iso(),runId};
     task.lastAnswer=answer?truncate(answer,6000):null;
     if(summary!==undefined&&typeof summary==='string'&&summary.length<=12000)task.summary=summary;
     return save(gid,task);
   },
   reconcile(gid,tid,{expectedRevision,actionId,outcome,note}={}){
     const task=load(gid,tid);expect(task,expectedRevision);
     if(task.status==='running'||task.runId)throw fail('Cannot reconcile while Task is running',409);
     if(!Object.hasOwn(reconciliationStatuses,outcome))
       throw fail('Invalid action reconciliation outcome');
     const dismissed=outcome==='dismissed';
     if(dismissed){
       if(note!==undefined&&(typeof note!=='string'||note.length>2000))
         throw fail('Dismissal note must be at most 2000 characters');
     }else if(typeof note!=='string'||note.trim().length<10||note.length>2000){
       throw fail('Reconciliation requires a meaningful operator note (10–2000 characters)');
     }
     const action=task.actions.find(x=>x.id===actionId);
     if(!action||(action.status!=='uncertain'&&(action.status!=='dismissed'||dismissed)))
       throw fail('Only an uncertain or previously dismissed action may be verified',409);
     const at=iso();
     const previousDismissal=action.status==='dismissed'?action.reconciliation:null;
     action.status=reconciliationStatuses[outcome];
     action.reconciliation={outcome,note:note?.trim()||null,at,
       ...(previousDismissal?{previousDismissal}:{})};
     action.updatedAt=at;
     const pausedByDismissal=task.status==='paused'&&previousDismissal&&
       task.pauseReason==='Tool review dismissed by user; explicit user resume required';
     if((task.status==='needs_review'||pausedByDismissal)&&!unsettled(task)){
       task.status=task.chatControl?.action==='stop'?'cancelled':'paused';
       task.pauseReason=dismissed?'Tool review dismissed by user; explicit user resume required':
         'All uncertain outcomes reconciled; explicit user resume required';
       task.checkpoint={...task.checkpoint,status:task.status,reason:task.pauseReason,updatedAt:at};
     }
     return save(gid,task);
   }
 };
}
