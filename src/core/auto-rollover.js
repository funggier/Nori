// Automatic-by-default, post-Chat, conservative Context rollover.
// No tool calls, task continuation, historical action replay, or startup retries.
// Group policy controls whether it runs. The Core verifies the OU checkpoint before switching.
import {providerForModel} from './model-providers.js';

const MAX_SOURCE=24;
const result=(code,eligible=false,extra={})=>({eligible,reason:code,...extra});
// Shared native provider token counts and runtime/catalog/configured window resolution.
// The UI reads these same stored counts that automatic rollover evaluates.
export function nativeContextUsage(session,activeWindowTokens=null){
 const usage=session?.lastUsage,provider=providerForModel(session?.model);
 if(!Number.isInteger(usage?.promptTokens)||usage.promptTokens<0||
  usage.source!==provider+'_native'||usage.model!==session?.model)return null;
 const cloud=provider!=='ollama';
 const active=Number.isInteger(activeWindowTokens)&&activeWindowTokens>=1024?activeWindowTokens:null;

 const configured=Number.isInteger(session.contextWindow)&&session.contextWindow>=1024?session.contextWindow:null;
 const windowTokens=active??configured;
 return {promptTokens:usage.promptTokens,completionTokens:usage.completionTokens,
  model:usage.model,at:usage.at,windowTokens:windowTokens??null,
  ...(cloud?{provider}:{}),
  windowSource:active?(cloud?provider+'_model_catalog':'ollama_active_runtime'):configured?'operator_requested':null,
  percent:windowTokens?Number((usage.promptTokens/windowTokens*100).toFixed(1)):null};
}


export function createAutoRollover({store,durable,safeRollover,modelBackend,saveCheckpoint,
 canCheckpoint=()=>true,isBusy=()=>false,onSettled=()=>{}}){
 const busyGroups=new Set(),jobs=new Set();
 function eligibility(gid,sid,assistantId=null,activeWindowTokens=null){
  const session=store.getSession(gid,sid),settings=store.autoRolloverSettings(gid,sid);
  if(!settings.enabled)return result('disabled_by_user');
  if(session.status!=='idle'||isBusy(gid))return result('group_busy');
  if(session.handoff?.taskId)return result('linked_task');
  if(durable.listForSession(gid,sid).length>0)return result('session_has_durable_tasks');
  if(store.sessionHasAgentActivity(gid,sid))return result('prior_tool_activity');
  const latest=store.messages(gid,sid,1).at(-1),check=store.getCheckpoint(gid,sid);
  if(!latest||latest.role!=='assistant'||latest.status!=='complete'||
   check?.status!=='complete'||check?.messageId!==latest.id)
   return result('no_completed_turn');
  if(assistantId&&latest.id!==assistantId)return result('source_changed');
  if(!Number.isInteger(session.lastUsage?.promptTokens)||session.lastUsage.promptTokens<0||
    session.lastUsage.source!==providerForModel(session.model)+'_native'||session.lastUsage.model!==session.model||session.lastUsage.messageId!==latest.id)
    return result('no_matching_native_usage');
  const usage=nativeContextUsage(session,activeWindowTokens);


  if(!usage?.windowTokens)return result('runtime_window_unknown');
  const fraction=usage.promptTokens/usage.windowTokens;
  if(fraction<settings.thresholdPercent/100)return result('below_threshold',false,{
    actualPromptTokens:usage.promptTokens,windowTokens:usage.windowTokens,thresholdPercent:settings.thresholdPercent,
    windowSource:usage.windowSource});
  if(!canCheckpoint(gid))return result('understanding_unavailable');
  const recent=store.contextWindow(gid,sid,{limit:MAX_SOURCE,roles:'both'}).messages;
  const userCount=recent.filter(m=>m.role==='user').length;
  if(userCount<2)return result('insufficient_user_history',false,{userCount});
  if(recent.some(m=>m.content.length>2200))return result('source_messages_truncated');
  return result('eligible',true,{sourceAssistantId:latest.id,model:settings.model||session.model,
   actualPromptTokens:usage.promptTokens,windowTokens:usage.windowTokens,
   windowSource:usage.windowSource,
   thresholdPercent:settings.thresholdPercent,settingsRevision:settings.revision});
 }
 function status(gid,sid){
  const settings=store.autoRolloverSettings(gid,sid);
  const record=store.getAutoRolloverStatus(gid,sid);
  return {settings,status:record,eligibility:['idle','skipped'].includes(record.state)?
   eligibility(gid,sid):null};
 }
 function afterChat({gid,sid,assistantId,taskId=null}={}){
  if(taskId||busyGroups.has(gid))return false;
  let preliminary;
  try{
   const session=store.getSession(gid,sid);
   if(!store.autoRolloverSettings(gid,sid).enabled||session.status!=='idle'||
    isBusy(gid)||durable.listForSession(gid,sid).length>0||store.sessionHasAgentActivity(gid,sid))
    return false;
   const latest=store.messages(gid,sid,1).at(-1);
   if(latest?.id!==assistantId||latest.role!=='assistant'||latest.status!=='complete')return false;
   if(session.lastUsage?.source!==providerForModel(session.model)+'_native'||session.lastUsage.model!==session.model||
    session.lastUsage.messageId!==assistantId)return false;
   const prior=store.getAutoRolloverStatus(gid,sid);
   if(prior.sourceAssistantId===assistantId)return false;
   preliminary={model:session.model,revision:store.autoRolloverSettings(gid,sid).revision};
   store.writeAutoRolloverStatus(gid,sid,{state:'checking',sourceAssistantId:assistantId,
     settingsRevision:preliminary.revision,reason:'resolve_active_provider_context'});
  }catch{return false}
  busyGroups.add(gid);
  let settled={state:'failed'};
  const job=new Promise(resolve=>setImmediate(resolve)).then(async()=>{
   let active=null;
   const provider=providerForModel(preliminary.model);
   if(provider==='ollama'&&typeof modelBackend.activeContextWindow==='function')
    active=await modelBackend.activeContextWindow(preliminary.model);
   else if(provider!=='ollama'&&typeof modelBackend.modelInfo==='function')
    active=(await modelBackend.modelInfo(preliminary.model))?.contextLength??null;
   let check=eligibility(gid,sid,assistantId,active);
   if(!check.eligible||check.settingsRevision!==preliminary.revision){
    store.writeAutoRolloverStatus(gid,sid,{state:'idle',sourceAssistantId:assistantId,
     settingsRevision:preliminary.revision,reason:check.reason});
    settled={state:'idle',reason:check.reason};
    return;
   }
   const stamp={sourceAssistantId:assistantId,settingsRevision:preliminary.revision,
    actualPromptTokens:check.actualPromptTokens,windowTokens:check.windowTokens,
    windowSource:check.windowSource,reason:'native_prompt_near_runtime_window'};
   store.writeAutoRolloverStatus(gid,sid,{...stamp,state:'running'});
   const preview=await safeRollover.prepare(gid,sid,{model:check.model,taskId:null});
   check=eligibility(gid,sid,assistantId,active);
   if(!check.eligible||check.settingsRevision!==preliminary.revision)
    throw Object.assign(new Error('Conditions changed while AI was summarizing'),{status:409});
   const checkpoint=await saveCheckpoint(gid,{sid,assistantId,preview,context:check});
   check=eligibility(gid,sid,assistantId,active);
   if(!check.eligible||check.settingsRevision!==preliminary.revision)
    throw Object.assign(new Error('Conditions changed while saving the OngoingUnderstanding checkpoint'),{status:409});
   const outcome=safeRollover.commitAutomatically(gid,sid,{
    token:preview.token,expectedRevision:preliminary.revision,sourceAssistantId:assistantId,
    understandingCheckpoint:checkpoint});
   store.writeAutoRolloverStatus(gid,sid,{...stamp,state:'completed',
    successorSessionId:outcome.session.id,understandingCheckpoint:checkpoint,
    reason:'automatic_guarded_handoff_complete'});
   settled={state:'completed',summary:outcome.session.handoff.summary,
    sourceMessageIds:outcome.session.handoff.provenance?.sourceMessageIds||[],
    successorSessionId:outcome.session.id};
  }).catch(error=>{
   settled={state:error?.status===409?'skipped':'failed'};
   try{store.writeAutoRolloverStatus(gid,sid,{
    state:settled.state,
    sourceAssistantId:assistantId,settingsRevision:preliminary.revision,
    reason:'automatic_handoff_not_completed',
    error:String(error.message||error).slice(0,500)})}
   catch{/* Intentionally deleted Group must not be recreated. */}
  }).finally(()=>{
   busyGroups.delete(gid);jobs.delete(job);
   try{onSettled({gid,sid,model:preliminary.model,...settled})}
   catch{/* Group may have been removed; final callback is best-effort only. */}
  });
  jobs.add(job);
  return true;
 }
 return {eligibility,status,afterChat,isBusy:gid=>gid?busyGroups.has(gid):jobs.size>0,
  close:()=>Promise.allSettled([...jobs])};
}