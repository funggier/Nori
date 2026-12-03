// Core-owned, bounded read-only follow-up for verified managed LocalComputer
// process receipts. This NEVER starts or reruns the underlying Test/Build.
// Only an already confirmed SessionGroup Allow permission permits automatic
// status reads; Ask groups retain explicit per-call approval.
export function createProcessKnowledgeObserver({
  store,tools,knowledge,pollIntervalMs=2000,maxIntervalMs=12000,maxPolls=40
}){
  const watches=new Map();
  let closed=false;
  const permitted=gid=>{
    try{
      const access=store.getPluginAccess(gid);
      return !closed&&knowledge.enabled(gid)&&access.enabled?.LocalComputer===true&&
        access.permissions?.LocalComputer==='allow';
    }catch{return false;}
  };
  const schedule=(key,watch)=>{
    if(closed||!permitted(watch.gid)||watch.attempts>=maxPolls){watches.delete(key);return;}
    const delay=Math.min(maxIntervalMs,pollIntervalMs*Math.max(1,watch.attempts));
    watch.timer=setTimeout(()=>{watch.timer=null;void poll(key,watch);},delay);
    watch.timer.unref?.();
  };
  async function poll(key,watch){
    if(closed||!permitted(watch.gid)){watches.delete(key);return;}
    const entry=knowledge.pendingForStart(watch.gid,watch.startActionId);
    if(!entry||entry.processSessionId!==watch.processSessionId){watches.delete(key);return;}
    let approval;
    watch.attempts++;
    try{
      approval=await tools.prepare(watch.gid,'read_process_events',{
        session_id:entry.processSessionId,after_seq:0,max_events:1
      });
      // Broker enforces the revision and single-use ticket at dispatch.
      // A tool whose risk changes to mutating is never silently executed.
      if(closed||!permitted(watch.gid)||approval.permission!=='allow'||
        approval.requiresConfirmation||approval.risk!=='read-only'){
        tools.discard(watch.gid,approval.ticketId);watches.delete(key);return;
      }
      const execution=await tools.execute(watch.gid,approval.ticketId,false);
      if(closed){watches.delete(key);return;}
      if(!execution.success){watches.delete(key);return;}
      const updated=knowledge.observe(watch.gid,{
        sessionId:entry.sessionId,taskId:entry.taskId,pluginId:'LocalComputer',execution,
        args:{session_id:entry.processSessionId}
      });
      if(updated){watches.delete(key);return;}
    }catch{
      if(approval?.ticketId)tools.discard(watch.gid,approval.ticketId);
      watches.delete(key);return; // No retry on authorization drift or unknown tool result.
    }
    if(watches.get(key)===watch)schedule(key,watch);
  }
  function track(gid,startActionId){
    if(!permitted(gid))return false;
    const entry=knowledge.pendingForStart(gid,startActionId);
    if(!entry)return false;
    const key=gid+'\0'+entry.processSessionId;
    if(watches.has(key))return false;
    const watch={gid,startActionId,processSessionId:entry.processSessionId,attempts:0,timer:null};
    watches.set(key,watch);schedule(key,watch);
    return true;
  }
  function close(){
    closed=true;
    for(const watch of watches.values())if(watch.timer)clearTimeout(watch.timer);
    watches.clear();
  }
  return {track,close,pendingCount:()=>watches.size};
}
