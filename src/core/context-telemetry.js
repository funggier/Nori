import {estimateTextTokens} from './context-budget.js';

// Counts only what is actually sent for this invocation. Text estimates are
// deliberately not presented as exact provider token counts.
export function createContextTelemetry({messages=[],tools=[],understanding=[],windowTokens=null,windowSource=null,provider,model,round=1}={}){
 const textParts=messages.map(m=>JSON.stringify({...m,images:m.images?.map(()=> '[image]'),imageUrls:m.imageUrls?.map(()=> '[image]')}));
 const promptEstimate=textParts.reduce((sum,text)=>sum+estimateTextTokens(text)+8,0)+
   (tools?.length?estimateTextTokens(JSON.stringify(tools)):0);
 const understandingTokens=understanding.reduce((sum,text)=>sum+(text?estimateTextTokens(text):0),0);
 let outputBytes=0,native=null;
 return {
  append(delta){if(typeof delta==='string')outputBytes+=Buffer.byteLength(delta,'utf8');},
  reconcile(usage){if(Number.isInteger(usage?.promptTokens)&&usage.promptTokens>=0&&Number.isInteger(usage?.completionTokens)&&usage.completionTokens>=0)native=usage;},
  snapshot(){
   const promptTokens=native?.promptTokens??promptEstimate;
   const completionTokens=native?.completionTokens??Math.ceil(outputBytes/3);
   return {provider,model,round,promptTokens,completionTokens,contextTokens:promptTokens+completionTokens,
     understandingTokens,understandingEstimated:true,estimated:!native,
     windowTokens:Number.isInteger(windowTokens)&&windowTokens>=1024?windowTokens:null,windowSource,
     ...(messages.some(m=>m.images?.length||m.imageUrls?.length||m.attachments?.length)?{multimodalEstimateIncomplete:true}:{})};
  }
 };
}

// Keep the latest snapshot observable immediately, while coalescing SSE
// bursts. A trailing update is required when generation pauses mid-stream.
export function createContextPublisher({update,emit,active=()=>true,interval=150,clock=Date.now,schedule=setTimeout,cancel=clearTimeout}){
 let sent=-Infinity,pending=null,closed=false,latest;
 const clear=()=>{if(pending!==null){cancel(pending);pending=null;}};
 const flush=()=>{
  clear();
  if(closed||!active())return;
  sent=clock();emit(latest);
 };
 return {
  publish(snapshot,force=false){
   if(closed||!active())return;
   latest=snapshot;update(snapshot);
   const remaining=interval-(clock()-sent);
   if(force||remaining<=0)flush();
   else if(pending===null)pending=schedule(()=>{pending=null;flush();},remaining);
  },
  close(){closed=true;clear();}
 };
}

// Persist durable Context snapshots at a bounded rate while keeping the live
// publisher free to emit frequent UI updates. Always flush the final snapshot.
export function createContextPersister({persist,interval=2000,tokenDelta=128,clock=Date.now}={}){
 let lastAt=-Infinity,last=null;
 const same=(a,b)=>!!a&&!!b&&Object.keys(a).length===Object.keys(b).length&&
  Object.keys(a).every(key=>Object.is(a[key],b[key]));
 function write(snapshot,force=false){
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return false;
  if(same(snapshot,last))return false;
  const now=clock();
  const delta=Math.max(Math.abs(Number(snapshot.contextTokens??0)-Number(last?.contextTokens??0)),
   Math.abs(Number(snapshot.understandingTokens??0)-Number(last?.understandingTokens??0)));
  const material=!last||snapshot.estimated!==last.estimated||snapshot.windowTokens!==last.windowTokens||
   snapshot.windowSource!==last.windowSource||snapshot.round!==last.round||snapshot.phase!==last.phase||
   snapshot.provider!==last.provider||snapshot.model!==last.model;
  if(!force&&last&&now-lastAt<interval&&delta<tokenDelta&&!material)return false;
  if(persist(snapshot)===false)return false;
  lastAt=now;last={...snapshot};
  return true;
 }
 return {publish:snapshot=>write(snapshot,false),flush:snapshot=>write(snapshot,true)};
}
