// Explicitly opted-in, post-chat-only Safe Rollover. Never starts on process startup.
// Fails closed on uncertain Tools, any Durable Task, absent native prompt tokens,
// missing configured context or a changed Session. No Tool API is exposed.
const MAX_USER_SOURCE=24;
const reason=(code,eligible=false,extra={})=>({eligible,reason:code,...extra});

export function createAutoRollover({store,durable,safeRollover,isBusy=()=>false}){
 const busyGroups=new Set(),tasks=new Set();
 function eligibility(gid,sid,assistantId=null){
  const s=store.getSession(gid,sid),setting=store.autoRolloverSettings(gid,sid);
  if(!setting.enabled)return reason('disabled');
  if(s.status!=='idle'||isBusy(gid))return reason('group_busy');
  if(s.useTools!==false||s.handoff?.taskId)return reason('tools_or_linked_task');
  if(!Number.isInteger(s.contextWindow)||s.contextWindow<1024)return reason('window_unconfigured');
  if(durable.list(gid).length>0)return reason('group_has_durable_tasks');
  if(store.sessionHasAgentActivity(gid,sid))return reason('prior_tool_activity');
  const checkpoint=store.getCheckpoint(gid,sid),latest=store.messages(gid,sid,1).at(-1);
  if(!latest||latest.role!=='assistant'||latest.status!=='complete'||
    checkpoint?.status!=='complete'||checkpoint?.messageId!==latest.id)
   return reason('no_completed_turn');
  if(assistantId&&latest.id!==assistantId)return reason('source_changed');
  if(!Number.isInteger(s.lastUsage?.promptTokens)||s.lastUsage.promptTokens<0||
    s.lastUsage.source!=='ollama_native'||s.lastUsage.model!==s.model)
   return reason('no_matching_native_usage');
  if(s.lastUsage.promptTokens/s.contextWindow<setting.thresholdPercent/100)
   return reason('below_threshold',false,{actualPromptTokens:s.lastUsage.promptTokens,
     windowTokens:s.contextWindow,thresholdPercent:setting.thresholdPercent});
  const recent=store.contextWindow(gid,sid,{limit:MAX_USER_SOURCE,roles:'both'}).messages;
  const userCount=recent.filter(m=>m.role==='user').length;
  if(userCount<2)return reason('insufficient_user_history',false,{userCount});
  if(recent.some(m=>m.content.length>2200))return reason('source_messages_truncated');
  return reason('eligible',true,{sourceAssistantId:latest.id,model:setting.model||s.model,
   actualPromptTokens:s.lastUsage.promptTokens,windowTokens:s.contextWindow,
   thresholdPercent:setting.thresholdPercent,settingsRevision:setting.revision});
 }
 function status(gid,sid){
  const settings=store.autoRolloverSettings(gid,sid);
  const record=store.getAutoRolloverStatus(gid,sid);
  const source=record.state==='idle'||record.state==='skipped'?
   eligibility(gid,sid):null;
  return {settings,status:record,eligibility:source};
 }
 function afterChat({gid,sid,assistantId,usedTools=false,taskId=null}={}){
  // A chat with a Task or enabled Tools cannot initiate an unattended handoff.
  if(taskId||usedTools||busyGroups.has(gid))return false;
  let checked;
  try{checked=eligibility(gid,sid,assistantId)}catch{return false}
  if(!checked.eligible)return false;
  const previous=store.getAutoRolloverStatus(gid,sid);
  if(previous.sourceAssistantId===assistantId)return false;
  const stamp={state:'pending',sourceAssistantId:assistantId,
   settingsRevision:checked.settingsRevision,reason:'native_prompt_near_limit'};
  store.writeAutoRolloverStatus(gid,sid,stamp);
  busyGroups.add(gid);
  const run=new Promise(resolve=>setImmediate(resolve)).then(async()=>{
   const current=eligibility(gid,sid,assistantId);
   if(!current.eligible||current.settingsRevision!==checked.settingsRevision)
    throw Object.assign(new Error('Auto Rollover changed or is no longer eligible'),{code:'stale'});
   store.writeAutoRolloverStatus(gid,sid,{...stamp,state:'running'});
   const preview=await safeRollover.prepare(gid,sid,{model:checked.model,taskId:null});
   // No other Task, Tools, opt-in or session state may change during generation.
   const after=eligibility(gid,sid,assistantId);
   if(!after.eligible||after.settingsRevision!==checked.settingsRevision)
    throw Object.assign(new Error('Auto Rollover safety conditions changed while summarizing'),{code:'stale'});
   const result=safeRollover.commitAutomatically(gid,sid,{
    token:preview.token,expectedRevision:checked.settingsRevision,sourceAssistantId:assistantId});
   store.writeAutoRolloverStatus(gid,sid,{...stamp,state:'completed',
    successorSessionId:result.session.id,reason:'opt_in_auto_handoff_complete'});
  }).catch(err=>{
   try{store.writeAutoRolloverStatus(gid,sid,{...stamp,
     state:(err.code==='stale'||err.status===409)?'skipped':'failed',
     error:String(err.message||err).slice(0,500),reason:'automatic_handoff_not_completed'});}
   catch{/* A group may have been explicitly removed; never recreate it. */}
  }).finally(()=>{busyGroups.delete(gid);tasks.delete(run)});
  tasks.add(run);
  return true;
 }
 return {eligibility,status,afterChat,isBusy:gid=>busyGroups.has(gid),
  close:async()=>Promise.allSettled([...tasks])};
}