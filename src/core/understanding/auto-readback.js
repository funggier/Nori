import {isReadOnlyAction} from '../durable-tasks.js';

// Never dispatch another mutation to establish a previous outcome. Only
// use an exact independently verifiable postcondition and current permission.
export async function reconcilePendingEffects({life,broker,groupId,signal,onEvent=()=>{},canContinue=()=>true,attempted=new Set()}){
 const observations=[];
 for(const probe of life.pendingReadbacks()){
  if(signal?.aborted||!canContinue())break;
  if(attempted.has(probe.id))continue;
  attempted.add(probe.id);
  let approval=null,executed=false;
  try{
   approval=await broker.prepare(groupId,probe.name,probe.args);
   if(signal?.aborted||!canContinue()||approval.requiresConfirmation||!isReadOnlyAction(approval.risk))continue;
   onEvent('tool_proposed',{toolName:probe.name,readOnly:true,risk:approval.risk,automatic:true});
   executed=true;
   const execution=await broker.execute(groupId,approval.ticketId,false);
   if(signal?.aborted||!canContinue())break;
   const matched=life.reconcileFromRead({pluginId:'LocalComputer',execution,args:probe.args});
   const outcome={pluginId:'LocalComputer',toolName:probe.name,actionId:execution.actionId,status:execution.success?'success':'tool_error',readOnly:true,matched};
   observations.push(outcome);
   onEvent('tool_result',{toolName:probe.name,readOnly:true,success:execution.success,status:outcome.status,actionId:execution.actionId,automatic:true});
  }catch{
   // A missing or failed probe is not evidence of failure or success.
   // The model may choose a different permitted observation.
  }finally{if(approval&&!executed)broker.discard?.(groupId,approval.ticketId);}
 }
 if(observations.some(x=>x.matched.length))onEvent('understanding_effects',life.effects());
 return observations;
}
