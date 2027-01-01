import crypto from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const transientFailure=e=>!/(quota|rate.limit|unauthoriz|authentication|insufficient|billing)/i.test(String(e?.message??e))&&([408,502,503,504].includes(e?.status)||['ECONNRESET','ETIMEDOUT','EAI_AGAIN'].includes(e?.code)||/^(?:fetch failed|network error)$/i.test(String(e?.message??e)));

// Core coordinator owns logical role jobs. The adapters must use the shared
// model scheduler and real execution lifecycle. It never calls tools itself.
export function createRoleCoordinator({journal,models,converse,understand,work,steer,shouldSteer=()=>true,supervise,supervisorReport,notice,repairUnderstanding=false,retryDelayMs=1000,report,onUnderstanding,onChange,canRun=()=>true}) {
 let understanding=null,working=null,understandingError=null,workError=null,closing=false,conversationCount=0,recoverableValidation=false;
 const steeringPending=new Set(),awaitingConversation=new Set(),handoffs=new Map();
 const runtime=()=>({...journal.view(),roleStates:status()});
 function recordFailure(role,error,sourceIds=[],context=''){
  if(closing)return;
  const detail=String(error?.message??error).slice(0,1500);
  const thai=/[\u0e00-\u0e7f]/u.test(context);
  const e=journal.recordRuntimeNotice({role,sourceIds,content:thai?('Nori: '+role+' ขัดข้อง: '+detail+(context?'\nงานหรือคำถามที่กำลังดำเนินการ: '+context.slice(0,1800):'')):(role+' interrupted: '+detail+(context?'\nContext: '+context.slice(0,1800):''))});
  try{notice?.(e);}catch{}
 }
 const notify=()=>{try{onChange?.(status());}catch{}};
 function status(){
  const view=journal.view();
  const current=working?.job??view.work.find(j=>j.status==='running');
  return {conversation:{state:conversationCount?'running':'idle',active:conversationCount},
   understanding:{state:understanding?'running':understandingError?'failed':awaitingConversation.size?'waiting_for_conversation':'idle',error:understandingError,revision:view.revision,through:view.through,pending:view.lastSequence-view.through,...(understanding?{activeSourceIds:understanding.claim.events.filter(e=>e.kind==='user').map(e=>e.id),...(understanding.retrying?{retrying:true}:{}),activeContext:understanding.claim.events.filter(e=>['user','work','runtime_notice'].includes(e.kind)).map(e=>e.content.slice(0,400)).slice(-4)}:{})},
   working:{state:working?'running':current?'reconciliation_required':workError?'failed':view.workPaused?'paused':'idle',error:workError,paused:view.workPaused,jobId:current?.id??null,requestId:current?.requestId??null,...(current?{task:String(current.originalContent??current.content).slice(0,800)}:{}),queued:view.work.filter(j=>j.status==='queued').length}};
 }
 const allowed=()=>!closing&&canRun();
 function kick(){
  if(!allowed())return;
  if(!understanding&&!understandingError&&!steeringPending.size&&!awaitingConversation.size){
   const claim=journal.claimUnderstanding();
   if(claim){
    const controller=new AbortController();
    const current={controller,claim,promise:null};understanding=current;
    current.promise=Promise.resolve().then(async()=>{
      let checkpoint;
      let repaired=false,retried=false;
      for(;;){
       try{
        const draft=await understand({...claim,model:models().understanding,signal:controller.signal,...(current.validationError?{validationError:current.validationError}:{})});
        controller.signal.throwIfAborted();checkpoint=journal.commitUnderstanding(claim,draft);break;
       }catch(error){
        if(!controller.signal.aborted&&!retried&&transientFailure(error)){retried=true;current.retrying=true;recordFailure('understanding',String(error.message??error)+'; retrying a temporary provider failure',claim.events.filter(e=>e.kind==='user').map(e=>e.id),claim.events.filter(e=>e.kind==='user').map(e=>e.content).join('\n')||claim.summary);notify();await delay(retryDelayMs,undefined,{signal:controller.signal});current.retrying=false;continue;}
        if(!repaired&&repairUnderstanding&&error.status===400&&!controller.signal.aborted){repaired=true;current.validationError=String(error.message).slice(0,500);continue;}throw error;
       }
      }
      if(checkpoint.lastSupervisorReport?.revision===checkpoint.revision)try{supervisorReport?.(checkpoint.lastSupervisorReport,checkpoint);}catch{}
      await onUnderstanding?.(checkpoint,claim);
     })
     .catch(e=>{journal.releaseUnderstanding(claim);if(!closing){understandingError=String(e?.message??e);recoverableValidation=repairUnderstanding&&e?.status===400;recordFailure('understanding',e,claim.events.filter(e=>e.kind==='user').map(e=>e.id),claim.events.filter(e=>e.kind==='user').map(e=>e.content).join('\n')||claim.summary);}})
     .finally(()=>{if(understanding===current)understanding=null;notify();kick();});
   }
  }
  if(!working&&!workError&&!understandingError){
   const job=journal.claimWork(crypto.randomUUID());
   if(job){
    const current={job,controller:new AbortController(),promise:null};working=current;
    const progress=receipt=>{
      if(closing||working!==current||current.controller.signal.aborted)return null;
      const before=journal.view().lastSequence,event=journal.recordWorkProgress(job.id,job.requestId,receipt);
      if(recoverableValidation&&event.seq>before){understandingError=null;recoverableValidation=false;}notify();kick();return event;
    };
    current.promise=Promise.resolve().then(()=>work({job,model:models().working,summary:journal.view().summary,signal:current.controller.signal,progress}))
     .then(result=>{
      const e=journal.finishWork(job.id,job.requestId,result);
      if(['paused','cancelled','interrupted'].includes(result.status))journal.setWorkPaused(true);
      try{report?.(e);}catch{}
     }).catch(e=>{
      // An adapter error is not proof that no effects occurred. Preserve the
      // exact running request for Core ticket reconciliation; never auto-retry.
      if(!closing){workError=String(e?.message??e);recordFailure('working',e,job.sourceIds,job.content);}
     }).finally(()=>{if(working===current)working=null;notify();kick();});
   }
  }
  if(supervise&&working&&!steeringPending.size){
   const directive=journal.claimDirective();
   if(directive){
    const current=working,job=journal.view().work.find(j=>j.id===directive.jobId);
    const delivery=Promise.resolve().then(()=>supervise({directive,job,stop:()=>{if(working===current)current.controller.abort();}}))
      .then(result=>{journal.finishDirective(directive.id,result===false?'stale':'delivered',typeof result==='string'?result:'');})
      .catch(error=>{journal.finishDirective(directive.id,'failed',String(error.message));})
      .finally(()=>{steeringPending.delete(delivery);notify();kick();});
    steeringPending.add(delivery);
   }
  }
  notify();
 }
 return {
  status,
  resume(){if(closing)return;understandingError=null;recoverableValidation=false;workError=null;kick();},
  accept(raw,options={}){
   if(closing||!canRun())throw Error('Role coordinator is not available');
   const before=journal.view().lastSequence,input=journal.append({...raw,kind:'user'});
   awaitingConversation.add(input.id);
   if(recoverableValidation&&input.seq>before){understandingError=null;recoverableValidation=false;}
   // Live steering uses the original user event and the stable Working ticket.
   // It is separate from generated understanding, so a slow analysis cannot
   // defer a stop/change. Adapter chooses the existing Core steering semantics.
   if(working&&steer&&shouldSteer(input,options)){
    const job=working.job;
    const delivery=Promise.resolve().then(()=>steer({job,input,options,stop:()=>working?.job.id===job.id&&working.controller.abort()})).then(accepted=>{
      if(accepted===true)journal.associateWorkInput(job.id,job.requestId,input.id);
    }).catch(e=>{workError=String(e?.message??e);notify();}).finally(()=>{steeringPending.delete(delivery);kick();});
    steeringPending.add(delivery);
   }
   kick();return input;
  },
  async respond(input,answerId,options={}){
   conversationCount++;notify();
   try{
    const view=journal.view();
    const result=await converse({input,model:models().conversation,summary:view.summary,events:journal.pending(),runtime:runtime(),options});
    const answer=typeof result==='string'?result:result?.text;
    if(typeof answer!=='string'||!answer.trim())throw Error('Conversation returned no reply');
    if(['answer','work','status'].includes(result?.handoff))handoffs.set(answerId,result.handoff);else handoffs.delete(answerId);
    if(!options.deferSeal)this.sealConversation(input,answerId,answer);
    kick();return answer;
   }catch(error){if(!options.deferSeal)this.releaseConversation();throw error;}finally{conversationCount--;notify();}
  },
  conversationHandoff(answerId){return handoffs.get(answerId);},
  sealConversation(input,answerId,answer){const handoff=handoffs.get(answerId);const result=journal.append({id:answerId,kind:'conversation',content:answer,sourceId:input.id,...(handoff?{handoff}:{})});handoffs.delete(answerId);const through=journal.eventById(input.id)?.seq??Infinity;for(const id of awaitingConversation)if((journal.eventById(id)?.seq??0)<=through)awaitingConversation.delete(id);kick();return result;},
  releaseConversation(){awaitingConversation.clear();handoffs.clear();kick();},
  pauseWork({cancel=false}={}){journal.setWorkPaused(true);if(cancel)working?.controller.abort();notify();},
  resumeWork(){journal.setWorkPaused(false);workError=null;kick();},
  async input(raw,answerId,options={}){return this.respond(this.accept(raw,options),answerId,options);},
  reportEvent(){kick();},
  reconcile(id,requestId,result){const e=journal.finishWork(id,requestId,result);try{report?.(e);}catch{}workError=null;kick();return e;},
  async idle(){
   while(understanding||working||steeringPending.size){const pending=[understanding?.promise,working?.promise,...steeringPending].filter(Boolean);await Promise.allSettled(pending);}
  },
  async close(){closing=true;understanding?.controller.abort();working?.controller.abort();await this.idle();notify();}
 };
}
