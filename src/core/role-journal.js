import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {normalizeProgress,explicitConversationOnly} from './role-supervision.js';
import {validateReasoningEffort} from './reasoning-effort.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const validModel=(value,role)=>{
 if(typeof value!=='string'||!value.trim()||value.length>200||/^chatgpt-mcp(?:$|:)/i.test(value.trim()))throw fail('Select a native model for '+role);
 return value.trim();
};
export function normalizeRoleConfiguration(value={},previous={}) {
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail('Invalid role configuration');
 const mode=value.mode??previous.mode??'unified';
 if(!['unified','split_conversation','split_all'].includes(mode))throw fail('Invalid role configuration mode');
 // v0.47.21 stored the two-model Supervisor in "working". Migrate that
 // legacy shape without replacing a separately saved dedicated Worker.
 const legacyCombined=value.mode==='split_conversation'&&Object.hasOwn(value,'conversation')&&!Object.hasOwn(value,'understanding')&&Object.hasOwn(value,'working');
 const config={mode},providers={},reasoningEfforts={},contextWindows={},useTools={},agentRoundLimits={},agentToolCallLimits={},contextRenewalPercents={};
 const validLimit=x=>x===null||Number.isSafeInteger(x)&&x>=1;
 const validProviders=new Set(['ollama','chatgpt','openrouter','opencode']);
 if(value.providers!==undefined&&(!value.providers||typeof value.providers!=='object'||Array.isArray(value.providers)))throw fail('Invalid role providers');
 if(value.reasoningEfforts!==undefined&&(!value.reasoningEfforts||typeof value.reasoningEfforts!=='object'||Array.isArray(value.reasoningEfforts)||Object.keys(value.reasoningEfforts).some(key=>!['understanding','working'].includes(key))))throw fail('Invalid role reasoning efforts');
 for(const [name,validator] of [['contextWindows',x=>x===null||Number.isInteger(x)&&x>=1024&&x<=262144],['useTools',x=>typeof x==='boolean'],['agentRoundLimits',validLimit],['agentToolCallLimits',validLimit],['contextRenewalPercents',x=>Number.isInteger(x)&&x>=30&&x<=85]]){
  const map=value[name];if(map!==undefined&&(!map||typeof map!=='object'||Array.isArray(map)||Object.entries(map).some(([k,v])=>!['understanding','working'].includes(k)||!validator(v))))throw fail(name==='contextWindows'?'Role context windows must be null or 1024–262144 tokens':name==='useTools'?'Invalid role tools setting':name==='contextRenewalPercents'?'Role context renewal percentage must be 30–85':'Role '+name+' must be null or a positive safe integer');
 }
 // Chat owns the Conversation selection. Legacy conversation values are intentionally ignored.
 for(const role of ['understanding','working']){
  const field=legacyCombined&&role==='understanding'?'working':role;
  const selected=legacyCombined&&role==='working'?previous.working:Object.hasOwn(value,field)?value[field]:previous[role];
  if(selected!==undefined&&selected!=='')config[role]=validModel(selected,role);
  const provider=legacyCombined&&role==='working'?previous.providers?.working:Object.hasOwn(value.providers??{},field)?value.providers[field]:previous.providers?.[role];
  if(provider!==undefined&&!validProviders.has(provider))throw fail('Invalid native provider for '+role);
  // Complete model identifiers already encode their provider. Remember a
  // provider-only choice as well when a model is not yet selected.
  if(!config[role]&&provider!==undefined)providers[role]=provider;
  const effort=Object.hasOwn(value.reasoningEfforts??{},role)?validateReasoningEffort(value.reasoningEfforts[role]):config[role]===previous[role]?validateReasoningEffort(previous.reasoningEfforts?.[role]):'default';
  if(config[role]&&effort!=='default')reasoningEfforts[role]=effort;
  // Context and tool choices belong to the role, even when a model is not
  // selected or the provider does not currently support an allocation override.
  for(const [name,target] of [['contextWindows',contextWindows],['useTools',useTools],['agentRoundLimits',agentRoundLimits],['agentToolCallLimits',agentToolCallLimits],['contextRenewalPercents',contextRenewalPercents]]){
   const incoming=value[name],prior=previous[name];
   if(!(legacyCombined&&role==='working')&&Object.hasOwn(incoming??{},field))target[role]=incoming[field];
   else if(Object.hasOwn(prior??{},role))target[role]=prior[role];
  }
 }
 if(Object.keys(providers).length)config.providers=providers;
 if(Object.keys(reasoningEfforts).length)config.reasoningEfforts=reasoningEfforts;
 if(Object.keys(contextWindows).length)config.contextWindows=contextWindows;
 if(Object.keys(useTools).length)config.useTools=useTools;
 if(Object.keys(agentRoundLimits).length)config.agentRoundLimits=agentRoundLimits;
 if(Object.keys(agentToolCallLimits).length)config.agentToolCallLimits=agentToolCallLimits;
 if(Object.keys(contextRenewalPercents).length)config.contextRenewalPercents=contextRenewalPercents;
 if(mode!=='unified')for(const role of mode==='split_all'?['understanding','working']:['understanding']){
  if(!config[role])throw fail('Select a native model for '+role);
 }
 return config;
}
export function resolveRoleModels(config,unifiedModel) {
 const p=normalizeRoleConfiguration(config);
 return p.mode==='unified'?{conversation:unifiedModel,understanding:unifiedModel,working:unifiedModel}:
  {conversation:unifiedModel,understanding:p.understanding,working:p.mode==='split_all'?p.working:p.understanding};
}
// An absent legacy role setting inherits the former allocation. Explicit null
// means request the provider/runtime default instead of carrying legacy values.
export function resolveRoleContextWindows(config,{conversation=null,working=null}={}){
 const p=normalizeRoleConfiguration(config);if(p.mode==='unified')return {conversation,understanding:conversation,working:conversation};
 const windows=p.contextWindows??{},understanding=Object.hasOwn(windows,'understanding')?windows.understanding:conversation;
 return {conversation,understanding,working:p.mode==='split_conversation'?understanding:Object.hasOwn(windows,'working')?windows.working:working};
}
export function resolveRoleToolAccess(config,{conversation=true,working=true}={}){
 const p=normalizeRoleConfiguration(config);if(p.mode==='unified')return {conversation,understanding:conversation,working:conversation};
 const tools=p.useTools??{},understanding=tools.understanding??working;
 return {conversation,understanding,working:p.mode==='split_conversation'?understanding:tools.working??working};
}
export function resolveRoleAgentLimits(config,{agentRoundLimit=null,agentToolCallLimit=null}={}){
 const p=normalizeRoleConfiguration(config),fallback={agentRoundLimit,agentToolCallLimit};
 if(p.mode==='unified')return {conversation:{...fallback},understanding:{...fallback},working:{...fallback}};
 const settings=key=>Object.fromEntries([['agentRoundLimit','agentRoundLimits'],['agentToolCallLimit','agentToolCallLimits']].map(([name,map])=>[name,Object.hasOwn(p[map]??{},key)?p[map][key]:fallback[name]]));
 const understanding=settings('understanding');return {conversation:{...fallback},understanding,working:p.mode==='split_conversation'?{...understanding}:settings('working')};
}
export function resolveRoleRenewalPercents(config,fallback=85){
 const p=normalizeRoleConfiguration(config);if(p.mode==='unified')return {conversation:fallback,understanding:fallback,working:fallback};
 const understanding=p.contextRenewalPercents?.understanding??fallback;return {conversation:fallback,understanding,working:p.mode==='split_conversation'?understanding:p.contextRenewalPercents?.working??fallback};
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
 const events=[],byId=new Map(),jobs=new Map(),authorized=new Map(),generations={},directives=new Map(),progressKeys=new Map(),supervisorReports=[];
 let through=0,revision=0,summary='',claim=null,workPaused=false,lastSupervisorReport=null;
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
   for(const d of op.directives??[]){if(directives.has(d.id))throw fail('Duplicate supervisor directive',500);directives.set(d.id,d);}
   if(op.report){lastSupervisorReport=op.report;supervisorReports.push(op.report);if(op.reportEvent)applyEvent(op.reportEvent);}
  }else if(op.type==='progress'){
   const j=jobs.get(op.id);if(!j||j.requestId!==op.requestId||(j.status!=='running'&&op.event.receipt.kind!=='child_terminal'))throw fail('Corrupt Working progress claim',500);
   j.lastProgress=op.event.receipt;j.receiptCount=(j.receiptCount??0)+1;
   if(op.event.receipt.kind==='tool_result'&&op.event.receipt.success===true&&op.event.receipt.actionId&&['success','unchanged','reconciled_succeeded'].includes(op.event.receipt.status)){j.verifiedEffectCount=(j.verifiedEffectCount??0)+1;if(op.event.receipt.readOnly===true)j.verifiedReadCount=(j.verifiedReadCount??0)+1;else if(op.event.receipt.readOnly===false)j.verifiedMutationCount=(j.verifiedMutationCount??0)+1;}
   if(op.key)progressKeys.set(op.key,op.event.id);applyEvent(op.event);
  }else if(op.type==='directive_start'){
   const d=directives.get(op.id);if(!d||d.status!=='pending')throw fail('Corrupt supervisor directive admission',500);
   Object.assign(d,{status:'dispatching',startedAt:op.at});
  }else if(op.type==='directive_finish'){
   const d=directives.get(op.id);if(!d||!['pending','dispatching'].includes(d.status))throw fail('Corrupt supervisor directive outcome',500);
   Object.assign(d,{status:op.status,finishedAt:op.at,...(op.detail?{detail:op.detail}:{})});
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
   Object.assign(j,{status:op.status,finishedAt:op.at,reportId:op.event.id,recoveryEligible:op.recoveryEligible===true});applyEvent(op.event);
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
   const handoff=kind==='conversation'&&['answer','work','status'].includes(input.handoff)?input.handoff:undefined;
   string(sourceId,'source ID',200);
   const existing=byId.get(id);
   if(existing){if(existing.kind!==kind||existing.content!==content||existing.sourceId!==sourceId||existing.handoff!==handoff)throw fail('Role event ID conflict',409);return clone(existing);}
   const e=event(id,kind,content,{sourceId,modality:'text',...(handoff?{handoff}:{})});persist({type:'event',event:e});return clone(e);
  },
  recordRuntimeNotice({role,content,sourceIds=[]}){
   if(!['conversation','understanding','working'].includes(role))throw fail('Invalid role notice');
   const e=event('notice:'+crypto.randomUUID(),'runtime_notice',string(content,'Runtime notice',12000),{sourceId:sourceIds[0]??role,sourceIds,role,modality:'runtime'});
   persist({type:'event',event:e});return clone(e);
  },
  recordGeneration(record){
   if(!['conversation','understanding','working'].includes(record?.role)||!['completed','failed','interrupted'].includes(record.status)||!Number.isSafeInteger(record.durationMs)||record.durationMs<0)throw fail('Invalid role generation telemetry');
   const result={...record,at:at()};persist({type:'generation',record:result});return clone(result);
  },
  eventById(id){return byId.has(id)?clone(byId.get(id)):null;},
  pending(){return clone(events.slice(through));},
  recentNotices(){return clone(events.filter(e=>e.kind==='runtime_notice').slice(-30));},
  view(){return clone({revision,through,summary,lastSequence:events.length,workPaused,generations,work:[...jobs.values()],directives:[...directives.values()],lastSupervisorReport,recentSupervisorReports:supervisorReports.slice(-12)});},
  claimUnderstanding({maxEvents=12,maxChars=48000}={}){
   if(claim||events.length<=through)return null;
   // The Supervisor's own report is visible immediately, but alone is not a reason to run it again.
   if(events.slice(through).every(e=>e.kind==='supervisor_report'))return null;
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
    if(ids.length!==proposed.sourceIds.length)throw fail('Duplicate work source IDs');
    const sources=ids.map(id=>byId.get(id));
    if(sources.some(e=>!e||e.kind!=='user'||e.seq>claim.through))throw fail('Work must reference original user events in the claim');
    if(sources.some(explicitConversationOnly))throw fail('Conversational input explicitly authorizes no new work');
    // A new job must include new user authority. Reports alone cannot re-admit
    // old work. Existing authorized sources are retained for context only.
    if(sources.every(e=>e.seq<claim.from||authorized.has(e.id)))continue;
    if(ids.some(id=>seen.has(id)))throw fail('Overlapping work assignments in the same batch');
    const content=string(proposed.content,'work content',20000);
    for(const id of ids)seen.add(id);
    newJobs.push({id:crypto.randomUUID(),sourceIds:ids,content,status:'queued',createdAt:at()});
   }
   const evidence=(ids,job=null)=>{
    if(!Array.isArray(ids)||!ids.length||ids.length>24)throw fail('Supervisor evidence IDs required');
    const found=[...new Set(ids)].map(id=>byId.get(id));
    if(found.some(e=>!e||e.seq<claim.from||e.seq>claim.through||!['user','work_progress','work','runtime_notice'].includes(e.kind)||
      job&&e.kind!=='user'&&e.sourceId!==job.id||
      job&&e.kind==='user'&&(explicitConversationOnly(e)||seen.has(e.id)||authorized.has(e.id)&&authorized.get(e.id)!==job.id)))throw fail('Supervisor evidence must belong to the current claim and target job');
    return found.map(e=>e.id);
   };
   const commands=[];
   if(draft.directives!==undefined&&(!Array.isArray(draft.directives)||draft.directives.length>12))throw fail('Invalid Supervisor directives');
   for(const proposed of draft.directives??[]){
    const job=jobs.get(proposed.jobId);if(!job||job.status!=='running')throw fail('Supervisor directive requires a running job');
    const ids=evidence(proposed.evidenceIds,job);
    if(!['guide','pause','delegate'].includes(proposed.action))throw fail('Unknown Supervisor directive action');
    const instruction=string(proposed.instruction,'Supervisor directive instruction',12000);
    const title=proposed.action==='delegate'?string(proposed.title??'Additional Worker','SubAgent title',160):undefined;
    if(proposed.model!==undefined)validModel(proposed.model,'SubAgent');
    const key=JSON.stringify([job.id,proposed.action,ids.slice().sort(),instruction,proposed.model??null]);
    if([...directives.values(),...commands].some(d=>d.key===key))continue;
    commands.push({id:crypto.randomUUID(),key,jobId:job.id,requestId:job.requestId,evidenceIds:ids,action:proposed.action,instruction,...(title?{title}:{}),...(proposed.model?{model:proposed.model}:{}),status:'pending',createdAt:at()});
   }
   // Recovery carries the original authorized source and exact terminal failure, never fabricated new user intent.
   if(draft.recoveries!==undefined&&(!Array.isArray(draft.recoveries)||draft.recoveries.length>8))throw fail('Invalid recovery proposals');
   for(const proposed of draft.recoveries??[]){
    const prior=jobs.get(proposed.jobId);if(!prior||prior.status!=='failed'||!prior.recoveryEligible)throw fail('Recovery requires an eligible reconciled terminal failure');
    const ids=evidence(proposed.evidenceIds,prior);if(!ids.includes(prior.reportId))throw fail('Recovery must reference the exact observed terminal failure');
    if([...jobs.values(),...newJobs].some(j=>j.recoveryOf===prior.id))continue;
    if(prior.recoveryOf&&(prior.verifiedEffectCount??0)===0)throw fail('Repeated recovery made no verified progress; inspect the blocker instead of retrying blindly');
    const instruction=string(proposed.instruction,'Recovery method',12000),original=prior.originalContent??prior.content;
    const failure=byId.get(prior.reportId)?.content??'';
    newJobs.push({id:crypto.randomUUID(),sourceIds:[...prior.sourceIds],content:original+'\n\nRecovery from prior terminal failure: '+failure.slice(0,1800)+'\nContinue without replaying verified effects. Inspect current state first. Alternative method: '+instruction,originalContent:original,recoveryOf:prior.id,status:'queued',createdAt:at()});
   }
   let report=null;
   if(draft.report!==undefined&&draft.report!==null){
    const ids=evidence(draft.report.evidenceIds),text=string(draft.report.text,'Supervisor report',12000);
    report={id:crypto.randomUUID(),text,evidenceIds:ids,revision:revision+1,createdAt:at()};
   }
   persist({type:'understanding',revision:revision+1,from:claim.from,through:claim.through,summary:nextSummary,work:newJobs,directives:commands,...(report?{report,reportEvent:event(report.id,'supervisor_report',report.text,{sourceId:report.evidenceIds[0],sourceIds:report.evidenceIds,modality:'text'})}:{})});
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
  recordWorkProgress(id,requestId,raw){
   const j=jobs.get(id);
   if(!j||j.requestId!==requestId||(j.status!=='running'&&raw?.kind!=='child_terminal'))throw fail('Working progress claim mismatch',409);
   const receipt=normalizeProgress(raw),key=receipt.actionId?JSON.stringify([requestId,receipt.kind,receipt.actionId,receipt.status]):null;
   if(key&&progressKeys.has(key))return clone(byId.get(progressKeys.get(key)));
   const e=event('progress:'+crypto.randomUUID(),'work_progress',JSON.stringify(receipt),{sourceId:id,requestId,status:receipt.status??'observed',receipt,modality:'runtime'});
   persist({type:'progress',id,requestId,key,event:e});return clone(e);
  },
  claimDirective(){
   for(const d of directives.values()){
    if(d.status!=='pending')continue;
    const j=jobs.get(d.jobId);
    if(!j||j.status!=='running'||j.requestId!==d.requestId){persist({type:'directive_finish',id:d.id,status:'stale',at:at()});continue;}
    persist({type:'directive_start',id:d.id,at:at()});return clone(d);
   }
   return null;
  },
  finishDirective(id,status,detail=''){
   const d=directives.get(id);if(!d||d.status!=='dispatching'||!['delivered','failed','stale'].includes(status))throw fail('Supervisor directive claim mismatch',409);
   persist({type:'directive_finish',id,status,detail:String(detail).slice(0,500),at:at()});return clone(d);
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
   persist({type:'finish',id,requestId,status:report.status,at:at(),event:e,recoveryEligible:report.status==='failed'&&report.recoverable===true});return clone(e);
  }
 };
}
