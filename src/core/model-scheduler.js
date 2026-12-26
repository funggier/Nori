const providerIds=['ollama','openrouter','opencode','chatgpt'];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function schedulerSettings(value={}){
 const mode=value?.mode??'single',capacities={...Object.fromEntries(providerIds.map(id=>[id,1])),...(value?.capacities??{})};
 if(!['single','provider_parallel'].includes(mode))throw fail('Invalid generation scheduler mode');
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(capacities).some(id=>!providerIds.includes(id))||
   providerIds.some(id=>!Number.isSafeInteger(capacities[id])||capacities[id]<1||capacities[id]>32))
  throw fail('Each provider capacity must be an integer from 1 to 32');
 return {mode,capacities};
}
// Admission is based on actual active generations, not logical Chat count.
// In single mode preserve the original one physical generation globally.
// In parallel mode each provider has its own operator-set bound; a single
// Group still admits only one generation across all of its providers.
export function createModelScheduler(){
 const waiting=[],active=new Set();
 const notify=(entry,state)=>{try{entry.onState?.({state,provider:entry.provider,groupMode:entry.groupMode,pool:entry.profile.mode==='single'?'global':entry.provider});}catch{/* Metrics must never alter admission. */}};
 const available=entry=>{
  if(entry.profile.mode==='single')return active.size===0;
  const same=[...active];
  if(same.some(item=>item.profile.mode==='single'))return false;
  if(same.filter(item=>item.provider===entry.provider).length>=entry.profile.capacities[entry.provider])return false;
  if(entry.groupId&&same.some(item=>item.groupId===entry.groupId&&(entry.groupMode==='single'||item.groupMode==='single')))return false;
  return true;
 };
 function drain(){
  // Choose the oldest eligible call. A blocked local pool does not prevent
  // an independent eligible hosted provider from using an opted-in pool.
  for(let i=0;i<waiting.length;){
   const entry=waiting[i];
   if(!available(entry)){i++;continue;}
   waiting.splice(i,1);entry.signal?.removeEventListener('abort',entry.cancel);
   active.add(entry);notify(entry,'generating');
   Promise.resolve().then(()=>{entry.signal?.throwIfAborted();return entry.run();})
    .then(value=>complete(entry,true,value),error=>complete(entry,false,error));
  }
 }
 function complete(entry,ok,value){
  active.delete(entry);notify(entry,'settled');
  drain();
  (ok?entry.resolve:entry.reject)(value);
 }
 return {
  busy:()=>active.size>0||waiting.length>0,
  runtime:()=>({active:active.size,queued:waiting.length,providers:Object.fromEntries(providerIds.map(id=>[id,{
   active:[...active].filter(entry=>entry.provider===id).length,queued:waiting.filter(entry=>entry.provider===id).length
  }]))}),
  generate({provider,profile,groupId=null,groupMode='single',signal,run,onState}){
   return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const entry={provider,profile,groupId,groupMode,signal,run,onState,resolve,reject,cancel(){
     const index=waiting.indexOf(entry);
     if(index<0)return;
     waiting.splice(index,1);signal?.removeEventListener('abort',entry.cancel);
     notify(entry,'cancelled');reject(signal.reason);drain();
    }};
    waiting.push(entry);notify(entry,'queued');signal?.addEventListener('abort',entry.cancel,{once:true});
    if(signal?.aborted)entry.cancel();else drain();
   });
  }
 };
}
