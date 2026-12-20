const abortError=()=>Object.assign(new Error('Generation interrupted for safe suspension'),{name:'AbortError',code:'SAFE_SUSPENSION'});

export function createSafeSuspension({onChange=()=>{}}={}){
 let state='running',generation=null,reason=null;
 const notify=()=>onChange({state,reason,updatedAt:new Date().toISOString()});
 return {
  get state(){return state;},
  get requested(){return state==='pause_requested';},
  get suspended(){return state==='suspended';},
  requestPause(note='User requested safe suspension'){
   if(state!=='running')return {accepted:false,state};
   state='pause_requested';reason=String(note).slice(0,240);
   generation?.abort(abortError());
   notify();
   return {accepted:true,state};
  },
  async watchGeneration(parentSignal,run){
   if(parentSignal?.aborted)throw parentSignal.reason??abortError();
   if(state==='force_stopped')throw abortError();
   if(state!=='running')return {suspended:true};
   const controller=new AbortController();generation=controller;
   const parentAbort=()=>{
    state='force_stopped';
    reason=String(parentSignal.reason?.message??'Parent cancellation').slice(0,240);
    controller.abort(parentSignal.reason??abortError());
    notify();
   };
   parentSignal?.addEventListener('abort',parentAbort,{once:true});
   try{
    const value=await run(controller.signal);
    if(parentSignal?.aborted)throw parentSignal.reason??abortError();
    return state==='pause_requested'?{suspended:true}:value;
   }catch(error){
    if(parentSignal?.aborted)throw parentSignal.reason??error;
    if(state==='pause_requested'&&controller.signal.aborted)return {suspended:true};
    throw error;
   }finally{
    parentSignal?.removeEventListener('abort',parentAbort);
    if(generation===controller)generation=null;
   }
  },
  markSuspended(checkpoint){
   if(state!=='pause_requested')return false;
   state='suspended';
   this.checkpoint=checkpoint??null;
   notify();
   return true;
  },
  forceStop(){state='force_stopped';reason='Force Stop';generation?.abort(abortError());notify();},
  snapshot(){return {state,reason,checkpoint:this.checkpoint??null};}
 };
}
