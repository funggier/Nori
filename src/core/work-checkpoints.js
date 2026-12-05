// Core metadata only. Chat text, tool arguments, outputs and free-form
// operator notes stay in their original Group stores.
const validId=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/i.test(value);
const name=value=>typeof value==='string'&&/^[\w.-]{1,100}$/.test(value)?value:'unidentified';
const actionStates=new Set(['awaiting_approval','dispatching','succeeded','denied','blocked','uncertain','dismissed']);
const toolStates={success:'succeeded',unchanged:'succeeded',denied:'denied',blocked:'blocked',
 tool_error:'uncertain',uncertain:'uncertain'};
const outcomes=new Set(['success','error','interrupted','round_limit','tool_limit','workflow_incomplete','tool_outcome_uncertain']);
const taskStates=new Set(['planned','running','paused','needs_review','completed','cancelled']);
const stepStates=['pending','in_progress','blocked'];

function actionEvidence(actions){
 const counts={succeeded:0,denied:0,blocked:0,uncertain:0,dismissed:0};
 for(const action of actions){
  const state=actionStates.has(action.status)?action.status:'uncertain';
  const bucket=state==='dispatching'||state==='awaiting_approval'?'uncertain':state;
  counts[bucket]++;
 }
 const totals='Tool records: '+Object.entries(counts).map(([state,count])=>state+'='+count).join(', ')+'.';
 const recent=actions.slice(-4).map(action=>{
  const status=actionStates.has(action.status)?action.status:'uncertain';
  const broker=validId(action.externalActionId)?' (broker receipt '+action.externalActionId+')':'';
  const review=status==='dismissed'?' (outcome unverified)':action.reconciliation?' (operator reconciled)':'';
  return name(action.toolName)+'='+status+broker+review;
 });
 return totals+(recent.length?' Recent: '+recent.join(', ')+'.':'');
}
export function toolCheckpointResult(event){
 if(!Object.hasOwn(toolStates,event.status))return null;
 return {toolName:name(event.toolName),status:event.readOnly&&event.status==='tool_error'?'blocked':toolStates[event.status],
  externalActionId:validId(event.actionId)?event.actionId:null};
}
export function workCheckpoint({task,sid,sourceSid,turnId,assistantId,outcome,tools=[]}){
 if(task){
  const status=taskStates.has(task.status)?task.status:'unknown';
  const pending=task.steps.filter(step=>stepStates.includes(step.status)).length;
  const attested=task.steps.filter(step=>step.status==='verified'&&
   step.verification?.kind==='operator_attestation').length;
  const legacy=task.steps.filter(step=>step.status==='verified'&&!step.verification).length;
  const refs=['task:'+task.id,'revision:'+task.revision];
  if(validId(task.checkpoint?.runId))refs.push('run:'+task.checkpoint.runId);
  for(const action of task.actions.slice(-4))if(validId(action.id))refs.push('task-action:'+action.id);
  for(const event of (task.progressEvents||[]).slice(-3))if(validId(event.id))refs.push('task-progress:'+event.id);
  if(validId(sid))refs.push('session:'+sid);
  if(validId(sourceSid)&&sourceSid!==sid)refs.push('user-session:'+sourceSid);
  if(validId(turnId))refs.push('user-message:'+turnId);
  if(validId(assistantId))refs.push('assistant-message:'+assistantId);
  const stages=task.workflow?.stages??[];
  const workflow=stages.length?' Workflow stages checkpointed: '+
   stages.filter(stage=>stage.status==='checkpointed').length+'/'+stages.length+'.':'';
  return {key:'task:'+task.id,sequence:task.revision,refs,
   claim:'Task '+task.id+' · '+status+' · '+pending+' open step(s), '+attested+
    ' operator-attested, '+legacy+' legacy verified without attestation.'+workflow+' '+actionEvidence(task.actions),
   status:'observed'};
 }
 if(!validId(turnId)||!validId(sid)||!tools.length||!outcomes.has(outcome))return null;
 const refs=['session:'+sid,'user-message:'+turnId];
 if(validId(assistantId))refs.push('assistant-message:'+assistantId);
 return {key:'turn:'+turnId,sequence:0,refs,
  claim:'Chat turn '+outcome+'. '+actionEvidence(tools),status:'observed'};
}
export function rolloverCheckpoint({sid,assistantId,preview,context}){
 return {key:'rollover:'+assistantId,sequence:0,
  refs:['session:'+sid,'assistant-message:'+assistantId,...preview.sourceMessageIds.map(id=>'message:'+id)],
  claim:'Context rollover prepared after Ollama reported '+context.actualPromptTokens+
   ' prompt tokens in a '+context.windowTokens+' token window ('+context.windowSource+'). Source-linked model summary is unverified.',
  status:'observed',summary:preview.summary};
}
