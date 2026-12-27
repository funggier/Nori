import crypto from 'node:crypto';

const failure=(message,status=409)=>Object.assign(new Error(message),{status});
const MAX_BROWSER_FRAME=4_000_000,MAX_BROWSER_META=16_384;
export function encodeBrowserFrame(frame){
  const {image,width,height,timestamp,epoch,revision,owner,displayMode,cursor,url,open,enabled,busy,actionable}=frame;
  if(!Buffer.isBuffer(image)||image.length>MAX_BROWSER_FRAME)throw failure('Invalid browser image');
  const metadata=Buffer.from(JSON.stringify({width,height,timestamp,epoch,revision,owner,displayMode,cursor,url,open,enabled,busy,actionable}));
  if(metadata.length>MAX_BROWSER_META)throw failure('Invalid browser frame metadata');
  const head=Buffer.alloc(8);head.writeUInt32LE(metadata.length,0);head.writeUInt32LE(image.length,4);return Buffer.concat([head,metadata,image]);
}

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
    if(!groups.has(gid))groups.set(gid,{owner:'agent',epoch:0,revision:0,observedEpoch:null,observedRevision:null,lease:null,open:false,pending:0,tail:Promise.resolve(),frame:null,adapter:null,displayMode:'viewport-preview',nativeLatest:null,nativeGeometry:null,nativeMinTime:0,profileStatus:null,streams:new Set()});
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
    if(!s.adapter){s.adapter=await getBrowser();loadedBrowser=s.adapter;s.displayMode=s.adapter.displayMode||'viewport-preview'}
    return s.adapter;
  }
  async function refresh(gid,s){
    if(s.adapter?.operatorStatus){
      const observed=await s.adapter.operatorStatus(gid);
      s.open=observed.open===true;s.displayMode=observed.displayMode||s.adapter.displayMode||s.displayMode;if(observed.profileStatus)s.profileStatus=observed.profileStatus;
    }
  }
  function publicState(s){return {owner:s.owner,epoch:s.epoch,revision:s.revision,open:s.open,busy:s.pending>0,displayMode:s.displayMode,...(s.profileStatus?{profileStatus:s.profileStatus}:{})}}
  async function status(gid){
    const s=state(gid);await browser(s);await refresh(gid,s);return publicState(s);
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
        if(name!=='snapshot'){s.revision++;s.nativeMinTime=Date.now()}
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
        await refresh(gid,s);guard();if(!s.open&&s.profileStatus?.ready===false)throw failure(s.profileStatus.reason||'Browser Profile Path is blocked',409);
        if(!adapter.operatorStart)throw failure('NoriComputer operator browser is unavailable',503);
        const observed=await adapter.operatorStart(gid);
        if(shuttingDown||s.owner!=='taking-over'||s.epoch!==epoch)throw failure('Browser takeover was invalidated');
        s.open=observed.open===true;if(observed.profileStatus)s.profileStatus=observed.profileStatus;
        if(!s.open)throw failure('Browser did not open',503);
        s.owner='human';s.lease=crypto.randomUUID();notifyNative(s);
        return {lease:s.lease,state:publicState(s)};
      }catch(e){
        if(s.owner==='taking-over'&&s.epoch===epoch)advance(s,'agent');
        throw e;
      }
    });
  }
  async function release(gid,lease){
    const s=state(gid);checkHuman(s,lease);
    const epoch=s.epoch;s.owner='returning';
    return queue(s,async()=>{
      if(shuttingDown||s.owner!=='returning'||s.epoch!==epoch)throw failure('Browser return was invalidated');
      try{if(s.adapter?.operatorReturn)await s.adapter.operatorReturn(gid)}catch(e){s.owner='human';notifyNative(s);throw e}
      advance(s,'agent');notifyNative(s);return publicState(s);
    });
  }
  async function input(gid,lease,action,guard=()=>{},frameRevision=null){
    const s=state(gid),epoch=s.epoch;checkHuman(s,lease,epoch);
    return queue(s,async()=>{
      checkHuman(s,lease,epoch);guard();
      if(!s.adapter?.operatorInput)throw failure('NoriComputer input is unavailable',503);
      const native=s.displayMode==='native-window',pointer=['click','scroll','move','down','up','rightclick'].includes(action?.kind);
      if(pointer&&(!Number.isSafeInteger(frameRevision)||frameRevision!==s.revision||s.observedRevision!==s.revision||s.observedEpoch!==s.epoch))
        throw failure('Browser frame changed; wait for the refreshed view before using the pointer',412);
      if(!native)s.revision++;
      else if(pointer&&!s.nativeLatest)throw failure('No observed native window frame',412);
      return s.adapter.operatorInput(gid,action,native?s.nativeLatest:null);
    });
  }
  function deliverNative(s,entry,frame){
    if(entry.closed||shuttingDown||!s.open||!frame)return;
    try{
      entry.guard();
      const fresh=frame.timestamp>=s.nativeMinTime;
      const actionable=fresh&&s.owner==='human';
      const c=frame.cursor;const cursor=c&&Number.isFinite(c.x)&&Number.isFinite(c.y)?{x:c.x,y:c.y,owner:c.owner,phase:c.phase}:null;
      entry.listener({...frame,cursor,epoch:s.epoch,revision:s.revision,owner:s.owner,open:s.open,displayMode:'native-window',actionable});
      if(actionable){s.observedEpoch=s.epoch;s.observedRevision=s.revision}
    }catch(e){void endStream(s,entry,e)}
  }
  function notifyNative(s){if(s.nativeLatest)for(const e of [...s.streams])deliverNative(s,e,s.nativeLatest)}
  async function endStream(s,e,error){
    if(e.closed)return;e.closed=true;s.streams.delete(e);clearInterval(e.timer);
    if(error)try{e.onError?.(error)}catch{}
    if(e.unsubscribe)await e.unsubscribe();
  }
  async function closeStreams(s){await Promise.allSettled([...s.streams].map(e=>endStream(s,e,failure('Browser stream closed',404))));s.nativeLatest=null;s.nativeGeometry=null}
  async function stream(gid,listener,onError,guard=()=>{}){
    const s=state(gid);guard();await refresh(gid,s);
    if(!s.open||s.displayMode!=='native-window'||!s.adapter?.operatorSubscribe)throw failure('Native Browser Window is not open or available',404);
    const entry={listener,onError,guard,closed:false,unsubscribe:null,timer:null};s.streams.add(entry);
    try{
      entry.unsubscribe=await s.adapter.operatorSubscribe(gid,f=>{
        if(entry.closed)return;
        if(!f||!Buffer.isBuffer(f.image)||!Number.isSafeInteger(f.timestamp)||f.timestamp<0)return;
        const geometry=[f.x,f.y,f.width,f.height].join(':');
        if(s.nativeGeometry!==null&&s.nativeGeometry!==geometry)s.revision++;
        s.nativeGeometry=geometry;s.nativeLatest=f;deliverNative(s,entry,f);
      },e=>void endStream(s,entry,e));
      if(entry.closed){await entry.unsubscribe();return()=>{}}
      entry.timer=setInterval(()=>{try{guard();if(shuttingDown||!s.open)throw failure('Browser stream closed',404)}catch(e){void endStream(s,entry,e)}},1000);
      entry.timer.unref?.();
      return ()=>endStream(s,entry);
    }catch(e){await endStream(s,entry);throw e}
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
      try{await closeStreams(s);if(s.adapter)await s.adapter.close(gid);s.open=false}
      finally{if(s.epoch===epoch)s.owner='agent'}
      return publicState(s);
    });
  }
  async function closeGroup(gid){
    if(shuttingDown){await closePromise;return}
    const s=groups.get(gid);if(!s)return;
    const epoch=advance(s,'closing');
    return queue(s,async()=>{
      try{await closeStreams(s);if(s.adapter)await s.adapter.close(gid);s.open=false}
      finally{if(s.epoch===epoch)s.owner='agent'}
    });
  }
  function closeAll(){
    if(closePromise)return closePromise;
    shuttingDown=true;
    for(const s of groups.values())advance(s,'closing');
    closePromise=(async()=>{
      await Promise.allSettled([...groups.values()].map(s=>s.tail));
      await Promise.allSettled([...groups.values()].map(closeStreams));
      if(loadedBrowser)await loadedBrowser.closeAll();
      groups.clear();
    })();
    return closePromise;
  }
  const operatorCount=()=>[...groups.values()].filter(s=>s.owner!=='agent').length;
  return {status,prepare,model,takeover,release,input,frame,stream,closeOperator,closeGroup,closeAll,operatorCount};
}
