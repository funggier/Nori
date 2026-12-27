import crypto from 'node:crypto';

const failure=(message,status=409)=>Object.assign(new Error(message),{status});
const MODEL_ACTIONS=new Set(['open','snapshot','click','fill','close']);
// This error is generated only before the browser adapter is invoked.
export class BrowserActionNotDispatched extends Error {
  constructor(message,status=409,code='BROWSER_CONTROL_BLOCKED'){super(message);this.status=status;this.code=code}
}

// One coordinator per WebAccess broker, one serialized queue per SessionGroup.
// Tickets carry an epoch: a proposal made before takeover never becomes valid
// again just because the operator has returned control.
export function createNoriComputer({getBrowser}){
  const groups=new Map();let shuttingDown=false,loadedBrowser=null,closePromise;
  function state(gid){
    if(shuttingDown)throw failure('NoriComputer is shutting down',503);
    if(!groups.has(gid))groups.set(gid,{owner:'agent',epoch:0,revision:0,observedEpoch:null,observedRevision:null,lease:null,open:false,pending:0,tail:Promise.resolve(),frame:null,adapter:null});
    return groups.get(gid);
  }
  function advance(s,owner){s.epoch++;s.owner=owner;s.lease=null;return s.epoch}
  function queue(s,action){
    s.pending++;
    const task=s.tail.then(action);
    s.tail=task.then(()=>{},()=>{});
    return task.finally(()=>{s.pending--});
  }
  function checkAgent(s,epoch){
    if(shuttingDown)throw new BrowserActionNotDispatched('NoriComputer is shutting down',503);
    if(s.owner!=='agent'||s.epoch!==epoch)throw new BrowserActionNotDispatched('Browser control changed or belongs to the human operator. Do not replay the old browser action; recheck status after control is returned.');
  }
  function checkHuman(s,lease,epoch=s.epoch){
    if(shuttingDown)throw failure('NoriComputer is shutting down',503);
    if(s.owner!=='human'||s.epoch!==epoch||typeof lease!=='string'||s.lease!==lease)
      throw failure('Browser control lease expired or belongs to another operator');
  }
  async function browser(s){
    if(!s.adapter){s.adapter=await getBrowser();loadedBrowser=s.adapter}
    return s.adapter;
  }
  async function refresh(gid,s){
    if(s.adapter?.operatorStatus){
      const observed=await s.adapter.operatorStatus(gid);
      s.open=observed.open===true;
    }
  }
  function publicState(s){return {owner:s.owner,epoch:s.epoch,revision:s.revision,open:s.open,busy:s.pending>0}}
  async function status(gid){
    const s=state(gid);await refresh(gid,s);return publicState(s);
  }
  function prepare(gid){const s=state(gid);checkAgent(s,s.epoch);return s.epoch}
  async function model(gid,epoch,name,args={},guard=()=>{}){
    if(!MODEL_ACTIONS.has(name))throw failure('Invalid model browser action',400);
    const s=state(gid);checkAgent(s,epoch);
    return queue(s,async()=>{
      checkAgent(s,epoch);
      const adapter=await browser(s);
      checkAgent(s,epoch);
      try{guard()}catch(e){throw new BrowserActionNotDispatched(e.message||'Browser authorization changed',e.status||403,'BROWSER_PERMISSION_BLOCKED')}
      try{
        if(name!=='snapshot')s.revision++;
        let result;
        if(name==='open'){result=await adapter.open(gid,args.url);s.open=true}
        else if(name==='snapshot')result=await adapter.snapshot(gid);
        else if(name==='click')result=await adapter.click(gid,args.selector);
        else if(name==='fill')result=await adapter.fill(gid,args.selector,args.value);
        else {result=await adapter.close(gid);s.open=false}
        return result;
      }finally{await refresh(gid,s).catch(()=>{})}
    });
  }
  async function takeover(gid,guard=()=>{}){
    const s=state(gid);
    if(s.owner!=='agent'&&s.owner!=='human')throw failure('Browser control is transitioning; retry when ready');
    const epoch=advance(s,'taking-over');
    return queue(s,async()=>{
      try{
        if(shuttingDown||s.owner!=='taking-over'||s.epoch!==epoch)throw failure('Browser takeover was invalidated');
        const adapter=await browser(s);
        if(shuttingDown||s.owner!=='taking-over'||s.epoch!==epoch)throw failure('Browser takeover was invalidated');
        guard();
        if(!adapter.operatorStart)throw failure('NoriComputer operator browser is unavailable',503);
        const observed=await adapter.operatorStart(gid);
        if(shuttingDown||s.owner!=='taking-over'||s.epoch!==epoch)throw failure('Browser takeover was invalidated');
        s.open=observed.open===true;
        if(!s.open)throw failure('Browser did not open',503);
        s.owner='human';s.lease=crypto.randomUUID();
        return {lease:s.lease,state:publicState(s)};
      }catch(e){
        if(s.owner==='taking-over'&&s.epoch===epoch)advance(s,'agent');
        throw e;
      }
    });
  }
  async function release(gid,lease){
    const s=state(gid);checkHuman(s,lease);
    const epoch=advance(s,'returning');
    return queue(s,async()=>{
      if(shuttingDown||s.owner!=='returning'||s.epoch!==epoch)throw failure('Browser return was invalidated');
      s.owner='agent';return publicState(s);
    });
  }
  async function input(gid,lease,action,guard=()=>{},frameRevision=null){
    const s=state(gid),epoch=s.epoch;checkHuman(s,lease,epoch);
    return queue(s,async()=>{
      checkHuman(s,lease,epoch);guard();
      if(!s.adapter?.operatorInput)throw failure('NoriComputer input is unavailable',503);
      if(['click','scroll'].includes(action?.kind)&&(!Number.isSafeInteger(frameRevision)||frameRevision!==s.revision||s.observedRevision!==s.revision||s.observedEpoch!==s.epoch))
        throw failure('Browser frame changed; wait for the refreshed view before using the pointer',412);
      s.revision++;
      return s.adapter.operatorInput(gid,action);
    });
  }
  async function frame(gid,guard=()=>{}){
    const s=state(gid);
    guard();if(s.frame)return s.frame;
    const task=queue(s,async()=>{
      if(shuttingDown||s.owner==='closing')throw failure('Browser is closing',503);
      await refresh(gid,s);
      if(!s.open||!s.adapter)throw failure('Browser is not open for this SessionGroup',404);
      guard();if(!s.adapter.operatorFrame)throw failure('NoriComputer frame is unavailable',503);
      const epoch=s.epoch,revision=s.revision,shot=await s.adapter.operatorFrame(gid);
      if(epoch!==s.epoch||revision!==s.revision)throw failure('Browser frame changed; refresh the view',412);
      s.observedEpoch=epoch;s.observedRevision=revision;
      return {...shot,epoch,revision};
    });
    s.frame=task;
    try{return await task}finally{if(s.frame===task)s.frame=null}
  }
  async function closeOperator(gid,lease){
    const s=state(gid);checkHuman(s,lease);
    const epoch=advance(s,'closing');
    return queue(s,async()=>{
      if(shuttingDown||s.owner!=='closing'||s.epoch!==epoch)throw failure('Browser close was invalidated');
      try{if(s.adapter)await s.adapter.close(gid);s.open=false}
      finally{if(s.epoch===epoch)s.owner='agent'}
      return publicState(s);
    });
  }
  async function closeGroup(gid){
    if(shuttingDown){await closePromise;return}
    const s=groups.get(gid);if(!s)return;
    const epoch=advance(s,'closing');
    return queue(s,async()=>{
      try{if(s.adapter)await s.adapter.close(gid);s.open=false}
      finally{if(s.epoch===epoch)s.owner='agent'}
    });
  }
  function closeAll(){
    if(closePromise)return closePromise;
    shuttingDown=true;
    for(const s of groups.values())advance(s,'closing');
    closePromise=(async()=>{
      await Promise.allSettled([...groups.values()].map(s=>s.tail));
      if(loadedBrowser)await loadedBrowser.closeAll();
      groups.clear();
    })();
    return closePromise;
  }
  const operatorCount=()=>[...groups.values()].filter(s=>s.owner!=='agent').length;
  return {status,prepare,model,takeover,release,input,frame,closeOperator,closeGroup,closeAll,operatorCount};
}
