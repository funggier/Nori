import crypto from 'node:crypto';

// Core coordinator owns logical role jobs. The adapters must use the shared
// model scheduler and real execution lifecycle. It never calls tools itself.
export function createRoleCoordinator({journal,models,converse,understand,work,steer,report,onUnderstanding,onChange,canRun=()=>true}) {
 let understanding=null,working=null,understandingError=null,workError=null,closing=false,conversationCount=0;
 const steeringPending=new Set();
 const notify=()=>{try{onChange?.(status());}catch{}};
 function status(){
  const view=journal.view();
  const current=working?.job??view.work.find(j=>j.status==='running');
  return {conversation:{state:conversationCount?'running':'idle',active:conversationCount},
   understanding:{state:understanding?'running':understandingError?'failed':'idle',error:understandingError,revision:view.revision,through:view.through,pending:view.lastSequence-view.through},
   working:{state:working?'running':current?'reconciliation_required':workError?'failed':view.workPaused?'paused':'idle',error:workError,paused:view.workPaused,jobId:current?.id??null,requestId:current?.requestId??null,queued:view.work.filter(j=>j.status==='queued').length}};
 }
 const allowed=()=>!closing&&canRun();
 function kick(){
  if(!allowed())return;
  if(!understanding&&!understandingError&&!steeringPending.size){
   const claim=journal.claimUnderstanding();
   if(claim){
    const controller=new AbortController();
    const current={controller,claim,promise:null};understanding=current;
    current.promise=Promise.resolve().then(()=>understand({...claim,model:models().understanding,signal:controller.signal}))
     .then(async draft=>{controller.signal.throwIfAborted();const checkpoint=journal.commitUnderstanding(claim,draft);await onUnderstanding?.(checkpoint,claim);})
     .catch(e=>{journal.releaseUnderstanding(claim);if(!closing)understandingError=String(e?.message??e);})
     .finally(()=>{if(understanding===current)understanding=null;notify();kick();});
   }
  }
  if(!working&&!workError&&!understandingError){
   const job=journal.claimWork(crypto.randomUUID());
   if(job){
    const current={job,controller:new AbortController(),promise:null};working=current;
    current.promise=Promise.resolve().then(()=>work({job,model:models().working,summary:journal.view().summary,signal:current.controller.signal}))
     .then(result=>{
      const e=journal.finishWork(job.id,job.requestId,result);
      if(result.status!=='completed')journal.setWorkPaused(true);
      try{report?.(e);}catch{}
     }).catch(e=>{
      // An adapter error is not proof that no effects occurred. Preserve the
      // exact running request for Core ticket reconciliation; never auto-retry.
      if(!closing)workError=String(e?.message??e);
     }).finally(()=>{if(working===current)working=null;notify();kick();});
   }
  }
  notify();
 }
 return {
  status,
  resume(){if(closing)return;understandingError=null;workError=null;kick();},
  accept(raw,options={}){
   if(closing||!canRun())throw Error('Role coordinator is not available');
   const input=journal.append({...raw,kind:'user'});
   // Live steering uses the original user event and the stable Working ticket.
   // It is separate from generated understanding, so a slow analysis cannot
   // defer a stop/change. Adapter chooses the existing Core steering semantics.
   if(working&&steer){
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
    const answer=await converse({input,model:models().conversation,summary:view.summary,events:journal.pending(),options});
    if(!options.deferSeal)this.sealConversation(input,answerId,answer);
    kick();return answer;
   }finally{conversationCount--;notify();}
  },
  sealConversation(input,answerId,answer){const result=journal.append({id:answerId,kind:'conversation',content:answer,sourceId:input.id});kick();return result;},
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
