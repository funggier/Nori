// Core-side quiesce admission gate for future A/B handoff.
// An in-memory, testable primitive. Not a production checkpoint or a control API.
const now=()=>new Date().toISOString();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const integer=x=>Number.isInteger(x)&&x>=0?x:0;
export function createUpgradeQuiesce({getBusy=()=>({}),pollMs=30}={}){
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
   // Read-only route requests, OS-side effects, pending transactional WAL writes
   // and durable-tool outcome reconciliation are not certified by this gate.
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
 function admitMutation(res,{allowDuringDrain=false}={}){
  if(isDraining()&&!allowDuringDrain)return false;
  const token=Symbol('mutation');
  inFlight.add(token);
  let done=false;
  const release=()=>{
   if(done)return;done=true;
   inFlight.delete(token);
   res.off('finish',release);res.off('close',release);
  };
  res.once('finish',release);
  res.once('close',release);
  return true;
 }
 async function waitIdle({timeoutMs=5000}={}){
  if(!isDraining())throw new Error('Must drain before checking idle state');
  if(!Number.isInteger(timeoutMs)||timeoutMs<0||timeoutMs>120000)
   throw new Error('Invalid drain timeout');
  const deadline=Date.now()+timeoutMs;
  for(;;){
   const current=status();
   if(current.idle)return {...current,drained:true,timedOut:false};
   if(Date.now()>=deadline)return {...current,drained:false,timedOut:true};
   await delay(Math.min(pollMs,Math.max(1,deadline-Date.now())));
  }
 }
 return {begin,resume,isDraining,admitMutation,status,waitIdle};
}
