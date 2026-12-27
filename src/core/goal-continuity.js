import crypto from 'node:crypto';
import {normalizeStrategy} from './understanding/strategy.js';
import {safeExcerpt} from './understanding/structured.js';
const id=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const states=new Set(['scheduled','running','stopped','needs_strategy','result_reported']);
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
export function goalProposal(args){
 const strategy=normalizeStrategy(args);
 const delayMs=args?.delayMs,update=safeExcerpt(args?.update,600);
 if(!strategy||!Number.isSafeInteger(delayMs)||delayMs<1000||delayMs>7*86400000||!update)throw fail('Provide a distinct strategy, concrete next experiment, update and delay between 1 second and 7 days',400);
 return {...strategy,delayMs,update};
}
// One operational continuation record per Session; existing storage is the
// durable owner, Understanding/history remain canonical for goal and evidence.
// No extra inference, no global project time cap, and no replay of a claimed ticket.
export function createGoalContinuity({store,canRun,run,findTicket,onError=()=>{},now=()=>Date.now()}){
 let timer=null,closed=false,started=false,pumping=false;
 const launches=new Set();
 const stamp=()=>new Date(now()).toISOString();
 function read(gid,sid){
  const r=store.readGoalContinuity(gid,sid);
  if(r===null)return null;
  if(!r||r.groupId!==gid||r.sessionId!==sid||!id(r.goalId)||!id(r.sourceMessageId)||!id(r.nextRequestId)||!states.has(r.state)||!Number.isSafeInteger(r.sequence)||!Number.isFinite(r.wakeAt))throw fail('Invalid durable goal continuation record',503);
  return r;
 }
 const write=(gid,sid,r)=>store.writeGoalContinuity(gid,sid,{...r,updatedAt:stamp()});
 function schedule(gid,sid,{goal,sourceMessageId,sourceAttemptId,sourceRequestId,proposal,prior=null,checkpoint=null,model,hasNewEvidence=false}){
  const current=read(gid,sid),p=goalProposal(proposal);
  if(!id(sourceMessageId)||!id(sourceAttemptId)||!id(sourceRequestId)||!safeExcerpt(goal,600)||typeof model!=='string'||!model)throw fail('Invalid goal source',400);
  if(prior&&(!current||current.goalId!==prior.goalId||current.state!=='running'||current.nextRequestId!==prior.nextRequestId))throw fail('Goal owner changed before scheduling');
  if(!prior&&current&&['scheduled','running'].includes(current.state))throw fail('This Session already has an open continuation');
  const keys=prior?.strategyKeys??[];
  if(keys.includes(p.key)&&!hasNewEvidence)throw fail('Same experiment already proposed without new observed evidence');
  const r=write(gid,sid,{groupId:gid,sessionId:sid,goalId:prior?.goalId??crypto.randomUUID(),sourceMessageId:prior?.sourceMessageId??sourceMessageId,sourceAttemptId:prior?.sourceAttemptId??sourceAttemptId,sourceRequestId:prior?.sourceRequestId??sourceRequestId,
   goal:safeExcerpt(goal,600)||prior?.goal,latestUserMessageId:prior?.latestUserMessageId??sourceMessageId,model,sequence:(prior?.sequence??0)+1,state:'scheduled',nextRequestId:crypto.randomUUID(),wakeAt:now()+p.delayMs,method:p.method,reason:p.reason,experiment:p.experiment,update:p.update,
   strategyKeys:[...new Set([...keys,p.key])].slice(-256),checkpoint,previousRequestId:prior?.nextRequestId??null,createdAt:prior?.createdAt??stamp()});
  kick();return r;
 }
 // An explicit update/resumption of a waiting goal takes ownership of it
 // in the real interactive ticket. The old scheduled attempt will never run.
 function adopt(gid,sid,goalId,requestId,latestUserMessageId,goal){
  const r=read(gid,sid);
  if(!r||r.goalId!==goalId||r.state!=='scheduled'||!id(requestId)||!id(latestUserMessageId))throw fail('Goal is no longer waiting');
  const current=write(gid,sid,{...r,state:'running',previousRequestId:r.nextRequestId,nextRequestId:requestId,latestUserMessageId,goal:safeExcerpt(goal,600)||r.goal,claimedAt:stamp()});
  // A manual request is already owned by Core's active Chat. Do not
  // treat it as a crashed scheduler-created claim during the timer scan.
  return current;
 }
 function stop(gid,sid,goalId,reason='user_stop'){
  const r=read(gid,sid);if(!r||r.goalId!==goalId)throw fail('Goal continuation not found',404);
  if(!['scheduled','running'].includes(r.state))return r;
  const next=write(gid,sid,{...r,state:'stopped',terminalReason:reason});kick();return next;
 }
 function settle(gid,sid,execution,status,reason=null){
  const r=read(gid,sid);
  if(!r||r.goalId!==execution.goalId||r.nextRequestId!==execution.nextRequestId||r.state!=='running')return r;
  if(status==='not_admitted')return write(gid,sid,{...r,state:'scheduled',wakeAt:now()+1000});
  const resolved=status==='completed'?'result_reported':status==='cancelled'||reason==='user_pause'||reason==='user_stop'||reason==='user_finished'?'stopped':'needs_strategy';
  return write(gid,sid,{...r,state:resolved,terminalReason:reason??status});
 }
 function records(){
  const out=[];
  for(const group of store.listGroups())for(const s of store.listSessions(group.id))try{const r=read(group.id,s.id);if(r)out.push(r)}catch(e){onError(e)}
  return out;
 }
 function kick(delay=0){
  if(!started||closed)return;
  if(timer)clearTimeout(timer);
  timer=setTimeout(()=>{timer=null;void pump()},Math.max(0,delay));timer.unref?.();
 }
 async function pump(){
  if(closed||pumping)return;
  pumping=true;
  let nextWake=Infinity;
  try{
   for(const r of records()){
    if(closed)break;
    const key=r.groupId+':'+r.sessionId;
    if(r.state==='running'){
     if(launches.has(key)||!canRun(r)){nextWake=Math.min(nextWake,now()+1000);continue;}
     // Startup recovery. No admitted Ticket means no action was admitted;
     // the reserved exact request ID may be scheduled again. Otherwise never replay.
     try{const t=findTicket(r.groupId,r.nextRequestId);if(t)settle(r.groupId,r.sessionId,r,t.status,t.reason);else{settle(r.groupId,r.sessionId,r,'not_admitted');nextWake=Math.min(nextWake,now()+1000)}}catch(e){onError(e)}
     continue;
    }
    if(r.state!=='scheduled')continue;
    if(r.wakeAt>now()){nextWake=Math.min(nextWake,r.wakeAt);continue;}
    if(launches.has(key)||!canRun(r)){nextWake=Math.min(nextWake,now()+1000);continue;}
    const current=read(r.groupId,r.sessionId);
    if(!current||current.state!=='scheduled'||current.nextRequestId!==r.nextRequestId)continue;
    const claimed=write(r.groupId,r.sessionId,{...r,state:'running',claimedAt:stamp()});
    launches.add(key);
    Promise.resolve().then(()=>run(claimed)).then(result=>{
     if(closed)return;settle(r.groupId,r.sessionId,claimed,result?.status??'failed',result?.reason??null);
    },e=>{onError(e);if(!closed)try{const t=findTicket(r.groupId,r.nextRequestId);settle(r.groupId,r.sessionId,claimed,t?.status??'not_admitted',t?.reason??null)}catch(error){onError(error)}}).finally(()=>{launches.delete(key);kick()});
   }
  }catch(e){onError(e);nextWake=Math.min(nextWake,now()+1000)}finally{
   pumping=false;
   if(!closed&&Number.isFinite(nextWake))kick(Math.max(0,Math.min(0x7fffffff,nextWake-now())));
  }
 }
 return {read,schedule,adopt,stop,settle,kick,start(){if(!started&&!closed){started=true;kick()}},close(){closed=true;if(timer)clearTimeout(timer);timer=null},activeCount:()=>launches.size};
}