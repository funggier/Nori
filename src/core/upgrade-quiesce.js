// Core-side quiesce admission gate for future A/B handoff.
// Fences Core mutations while in-process work drains and durable receipts are checked.
const now=()=>new Date().toISOString();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const integer=x=>Number.isInteger(x)&&x>=0?x:0;
export function createUpgradeQuiesce({getBusy=()=>({}),checkReceipts=()=>0,pollMs=30}={}){
 let phase='accepting',revision=0,since=null;
 const inFlight=new Set();
 function isDraining(){return phase==='draining'}
 function status(){
  const raw=getBusy();
  const busy={};
  for(const [name,value] of Object.entries(raw??{}))busy[name]=integer(value);
  const mutationRequests=inFlight.size;
  const totalBusy=mutationRequests+Object.values(busy).reduce((a,b)=>a+b,0);
  return {phase,revision,since,mutationRequests,busy,totalBusy,
   idle:totalBusy===0,
   // Database consistency and external activity outside the Task ledger
   // require additional handoff checks.
   snapshotCertified:false,productionSwitchCertified:false};
 }
 function begin(){
  if(phase!=='accepting')throw new Error('Core is already draining');
  phase='draining';revision++;since=now();
  return status();
 }
 function resume(){
  if(phase!=='draining')throw new Error('Core is not draining');
  phase='accepting';revision++;since=null;
  return status();
 }
 function admitMutation({allowDuringDrain=false}={}){
  if(isDraining()&&!allowDuringDrain)return null;
  const token=Symbol('mutation');
  inFlight.add(token);
  return ()=>inFlight.delete(token);
 }
 async function waitIdle({timeoutMs=5000}={}){
  if(!isDraining())throw new Error('Must drain before checking idle state');
  if(!Number.isInteger(timeoutMs)||timeoutMs<0||timeoutMs>120000)
   throw new Error('Invalid drain timeout');
  const drainRevision=revision;
  const deadline=Date.now()+timeoutMs;
  for(;;){
   const current=status();
   if(!isDraining()||revision!==drainRevision)throw new Error('Drain was interrupted');
   if(current.idle){
    // Once mutations have drained, only an operator can reconcile these receipts.
    // Resume before accepting another reconciliation request.
    const unresolvedToolReceipts=await checkReceipts();
    if(!isDraining()||revision!==drainRevision)throw new Error('Drain was interrupted');
    if(!Number.isSafeInteger(unresolvedToolReceipts)||unresolvedToolReceipts<0)
     throw new Error('Tool receipt status unavailable');
    return {...current,unresolvedToolReceipts,drained:unresolvedToolReceipts===0,timedOut:false};
   }
   if(Date.now()>=deadline)return {...current,drained:false,timedOut:true};
   await delay(Math.min(pollMs,Math.max(1,deadline-Date.now())));
  }
 }
 return {begin,resume,isDraining,admitMutation,status,waitIdle};
}
