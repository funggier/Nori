// Parent-owned Node IPC for experimental Core drain. No HTTP control surface.
// The Manager must spawn this Core with stdio 'ipc' and an internal launch flag.
// This protocol proves that HTTP/API work drained; it is NOT a Data snapshot gate.
const KIND='nori:self-evolution:experimental';
const maxTimeout=30000;
const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id);

export function attachExperimentalUpgradeIpc({control,processRef=process,launchEnv=process.env}={}){
 if(!processRef?.send||typeof processRef.on!=='function'||
    launchEnv.NORI_LAUNCH_SELF_EVO_EXPERIMENTAL!=='1')return ()=>{};
 let queue=Promise.resolve(),attached=true;
 const send=(requestId,action,body)=>new Promise(resolve=>{
  if(!processRef.connected)return resolve();
  processRef.send({kind:KIND,reply:true,requestId,action,...body},()=>resolve());
 });
 const onMessage=message=>{
  if(!attached||message?.kind!==KIND||message?.reply||!validId(message?.requestId))return;
  const {requestId,action}=message;
  queue=queue.then(async()=>{
   try{
    if(action==='drain'){
     const timeoutMs=Number(message.timeoutMs);
     if(!Number.isInteger(timeoutMs)||timeoutMs<0||timeoutMs>maxTimeout)
      throw new Error('Invalid drain timeout');
     control.begin(); // Fence new mutations before any asynchronous waiting.
     const observed=await control.waitIdle({timeoutMs});
     await send(requestId,action,{ok:true,result:observed});
    }else if(action==='resume'){
     const observed=control.resume();
     await send(requestId,action,{ok:true,result:observed});
    }else if(action==='status'){
     await send(requestId,action,{ok:true,result:control.status()});
    }else throw new Error('Unknown experimental manager action');
   }catch(error){
    await send(requestId,action,{ok:false,error:String(error.message||error).slice(0,350)});
   }
  }).catch(()=>{});
 };
 processRef.on('message',onMessage);
 return ()=>{attached=false;processRef.off('message',onMessage)};
}
export const experimentalUpgradeIpcKind=KIND;
