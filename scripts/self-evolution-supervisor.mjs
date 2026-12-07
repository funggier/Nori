// Nori Self-Evolution P3 experimental A/B supervisor.
// A single controller owns child processes and is explicitly isolated from
// the production launcher. Do not use for live upgrades until crash recovery,
// data-migration rollback, authentication and quiescing are fully integrated.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {experimentalUpgradeIpcKind} from '../src/core/upgrade-ipc.js';
import {stageOfflineData} from './self-evolution-backup.mjs';

const slotName=/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const sleep=n=>new Promise(r=>setTimeout(r,n));
const stamp=()=>new Date().toISOString();
function writeJsonAtomic(filename,body){
 fs.mkdirSync(path.dirname(filename),{recursive:true});
 const temporary=filename+'.'+crypto.randomUUID()+'.tmp';
 try{
  fs.writeFileSync(temporary,JSON.stringify(body,null,2)+'\n',{encoding:'utf8',flag:'wx'});
  fs.renameSync(temporary,filename);
 }finally{fs.rmSync(temporary,{force:true})}
}
function readJson(filename){return JSON.parse(fs.readFileSync(filename,'utf8'))}
function inRoot(parent,child){return child.startsWith(parent+path.sep)}
function safeSlot(root,name){
 if(typeof name!=='string'||!slotName.test(name))throw new Error('Invalid slot ID');
 const target=path.resolve(root,'Slots',name);
 if(!inRoot(path.resolve(root,'Slots'),target))throw new Error('Slot outside root');
 if(fs.existsSync(target)&&fs.lstatSync(target).isSymbolicLink())throw new Error('Slot cannot be a symlink');
 return target;
}
function probeHealth({port,expectedRoot,expectedPid,timeoutMs=700}){
 return new Promise(resolve=>{
  let finished=false;
  const done=value=>{if(finished)return;finished=true;clearTimeout(timeout);req.destroy();resolve(value)};
  const req=http.request({hostname:'127.0.0.1',port,path:'/api/health',method:'GET',timeout:timeoutMs},res=>{
   let body='';
   res.setEncoding('utf8');
   res.on('data',part=>{body+=part;if(body.length>8192)done(false)});
   res.on('end',()=>{
    if(finished)return;
    try{
     const parsed=JSON.parse(body);
     const sameRoot=path.resolve(parsed.instanceRoot||'')===path.resolve(expectedRoot);
     done(res.statusCode===200&&parsed.ok===true&&sameRoot&&Number(parsed.processId)===expectedPid);
    }catch{done(false)}
   });
  });
  const timeout=setTimeout(()=>done(false),timeoutMs+100);
  req.on('error',()=>done(false));
  req.on('timeout',()=>done(false));
  req.end();
 });
}
function ended(child){return child.exitCode!==null||child.signalCode!==null}
function sendUpgradeCommand(child,action,timeoutMs=3500){
 return new Promise((resolve,reject)=>{
  if(!child?.connected||ended(child))return reject(new Error('Core has no live private Manager IPC; refusing to switch'));
  const requestId=crypto.randomUUID();
  let done=false;
  const finish=(error,value)=>{
   if(done)return;done=true;clearTimeout(timer);
   child.off('message',onMessage);child.off('exit',onExit);child.off('error',onExit);
   if(error)reject(error);else resolve(value);
  };
  const onMessage=message=>{
   if(message?.kind!==experimentalUpgradeIpcKind||!message.reply||
      message.requestId!==requestId||message.action!==action)return;
   if(message.ok!==true)finish(new Error('Core '+action+' rejected: '+String(message.error||'unknown')));
   else finish(null,message.result);
  };
  const onExit=()=>finish(new Error('Core exited during '+action));
  const timer=setTimeout(()=>finish(new Error('Core '+action+' timed out without IPC confirmation')),timeoutMs+500);
  child.on('message',onMessage);child.once('exit',onExit);child.once('error',onExit);
  try{child.send({kind:experimentalUpgradeIpcKind,requestId,action,
    ...(action==='drain'?{timeoutMs}:{} )},error=>{if(error)finish(error)})}
  catch(error){finish(error)}
 });
}
async function stopOwned(child){
 if(!child?.pid||ended(child))return;
 const exited=new Promise(resolve=>{
  child.once('exit',resolve);
  child.once('error',resolve);
 });
 child.kill(); // experimental; production requires graceful checkpoint + drain
 await Promise.race([exited,sleep(3000)]);
 if(!ended(child)){
  try{child.kill('SIGKILL')}catch{}
  await Promise.race([exited,sleep(2000)]);
 }
 if(!ended(child))throw new Error('Child remains alive after stop; switching is unsafe');
}
function prepareHandoff(directory,data){
 const original=path.join(directory,'OriginalData'),candidate=path.join(directory,'CandidateData');
 let originalMoved=false,candidateActive=false;
 return {
  async stage(){
   fs.mkdirSync(directory);
   await stageOfflineData({source:data,copied:candidate,staging:directory});
  },
  activate(){
   fs.renameSync(data,original);
   originalMoved=true;
   fs.renameSync(candidate,data);
   candidateActive=true;
  },
  restore(){
   if(!originalMoved)return;
   if(candidateActive){
    fs.renameSync(data,path.join(directory,'RejectedData'));
    candidateActive=false;
   }
   fs.renameSync(original,data);
   originalMoved=false;
  },
  cleanup(){
   try{fs.rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:40});return null;}
   catch{return path.basename(directory);}
  }
 };
}
export function createSlotSupervisor({root,port,node=process.execPath,startupTimeoutMs=5000,drainTimeoutMs=3500}={}){
 if(typeof root!=='string'||!path.isAbsolute(root))throw new Error('Explicit absolute isolated root required');
 root=path.resolve(root);
 if(fs.lstatSync(root,{throwIfNoEntry:false})?.isSymbolicLink()||
    fs.lstatSync(path.join(root,'Manager'),{throwIfNoEntry:false})?.isSymbolicLink())
  throw new Error('Experimental Supervisor does not support linked roots');
 if(!fs.statSync(path.join(root,'Manager','experimental-manager.marker'),{throwIfNoEntry:false})?.isFile())
  throw new Error('Experimental Supervisor refuses an unmarked root; production Core must not be controlled by this prototype');
 if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid test port');
 const slots=path.join(root,'Slots'),data=path.join(root,'Data'),manifestFile=path.join(root,'Manager','state.json');
 const leaseDir=path.join(root,'Manager','controller.lock');
 const leaseFile=path.join(leaseDir,'owner.json');
 fs.mkdirSync(slots,{recursive:true});
 fs.mkdirSync(data,{recursive:true});
 fs.mkdirSync(path.dirname(manifestFile),{recursive:true});
 if(!fs.existsSync(manifestFile)){
  writeJsonAtomic(manifestFile,{schema:1,generation:0,activeSlot:null,previousSlot:null,
   phase:'stopped',updatedAt:stamp(),lastFailure:null});
 }
 let child=null,currentSlot=null,leaseToken=null,operating=false;
 function acquireLease(){
  if(leaseToken)throw new Error('Controller already owns the lease');
  try{fs.mkdirSync(leaseDir)}catch(error){
   if(error.code==='EEXIST')throw new Error('Another controller lease exists; inspect rather than taking over a possibly live Core');
   throw error;
  }
  const id=crypto.randomUUID();
  try{
   writeJsonAtomic(leaseFile,{schema:1,token:id,controllerPid:process.pid,createdAt:stamp()});
   leaseToken=id;
  }catch(error){fs.rmSync(leaseDir,{recursive:true,force:true});throw error}
 }
 function requireLease(){
  if(!leaseToken||!fs.existsSync(leaseFile))throw new Error('This controller does not own the active lease');
  const actual=readJson(leaseFile);
  if(actual.schema!==1||actual.token!==leaseToken||actual.controllerPid!==process.pid)
   throw new Error('Controller lease identity changed; refusing to modify Core');
 }
 function releaseLease(){
  if(!leaseToken)return;
  requireLease();
  fs.rmSync(leaseDir,{recursive:true,force:true});
  leaseToken=null;
 }
 function inspectRecovery(){
  const state=getState();
  let lock=null;
  if(fs.existsSync(leaseDir)){
   try{
    const record=readJson(leaseFile);
    lock={present:true,controllerPid:record.controllerPid,createdAt:record.createdAt};
   }catch{lock={present:true,unreadable:true}}
  }
  return {state,controllerLock:lock,hasOwnedChild:!!child&&!ended(child),
   requiresReconciliation:state.phase!=='stopped'||!!lock,
   note:state.phase==='stopped'&&!lock?'No active controller recorded':'No automatic takeover or Tool replay; inspect OS process identity and pending side effects before reconciliation'};
 }
 function getState(){
  const state=readJson(manifestFile);
  if(state.schema!==1)throw new Error('Unknown state schema');
  return state;
 }
 function save(state){writeJsonAtomic(manifestFile,{...state,updatedAt:stamp()})}
 function validate(name,{verification=false}={}){
  const folder=safeSlot(root,name);
  if(!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())throw new Error('Slot does not exist');
  if(!fs.statSync(path.join(folder,'src','server.js'),{throwIfNoEntry:false})?.isFile())
   throw new Error('Slot requires src/server.js');
  if(verification){
   const receipt=path.join(folder,'Verification','last-result.json');
   if(!fs.existsSync(receipt)||readJson(receipt).success!==true)
    throw new Error('Candidate has no successful Verification receipt');
  }
  return folder;
 }
 async function run(name){
  const folder=validate(name);
  if(child&&!ended(child))throw new Error('A Core process is already managed');
  const env={...process.env,NORI_LAUNCH_SELF_EVO_EXPERIMENTAL:'1',NORI_HOST:'127.0.0.1',NORI_PORT:String(port),
   NORI_DATA_DIR:data,
   // Candidate process does not inherit broad host access during the test.
   NORI_TRUSTED_AGENT:'0',NORI_LOCAL_COMPUTER_FULL_ACCESS:'false'};
  const next=spawn(node,[path.join(folder,'src','server.js')],{
   cwd:folder,env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  child=next;
  currentSlot=name;
  let error=null;
  next.once('error',e=>{error=e});
  let stderr='';
  next.stderr?.on('data',part=>{stderr=(stderr+part.toString()).slice(-3000)});
  const start=Date.now();
  while(Date.now()-start<startupTimeoutMs){
   if(error||ended(next))break;
   if(await probeHealth({port,expectedRoot:folder,expectedPid:next.pid,timeoutMs:350})){
    return {slot:name,pid:next.pid,folder};
   }
   await sleep(65);
  }
  await stopOwned(next);
  throw new Error('Candidate health check failed: '+String(error?.message||stderr||'timeout').slice(-300));
 }
 async function start(name){
  if(child&&!ended(child))throw new Error('Controller already running a slot');
  const state=getState();
  if(state.phase!=='stopped')throw new Error('Saved state is not stopped; inspect before any restart');
  validate(name);
  acquireLease();
  try{
   const started=await run(name);
   save({...state,generation:state.generation+1,activeSlot:name,phase:'active',activePid:started.pid});
   return started;
  }catch(error){
   // If persisting the active state failed after the child was healthy,
   // NEVER release the lease while an untracked Core is still alive.
   if(child&&!ended(child))await stopOwned(child);
   child=null;currentSlot=null;
   releaseLease();
   throw error;
  }
 }
 async function switchTo(name){
  requireLease();
  if(!child||ended(child)||!currentSlot)throw new Error('Start an active slot first');
  const before=getState();
  if(before.phase!=='active'||before.activeSlot!==currentSlot)
   throw new Error('Supervisor state and owned process disagree');
  if(name===currentSlot)throw new Error('Candidate is already active');
  validate(name,{verification:true});
  // The old Core must confirm that it fenced new mutation requests and all
  // tracked work settled. If it cannot, do not terminate it or start B.
  let readiness;
  try{
   readiness=await sendUpgradeCommand(child,'drain',drainTimeoutMs);
   if(Number.isSafeInteger(readiness?.unresolvedToolReceipts)&&readiness.unresolvedToolReceipts>0)
    throw new Error(`Core has ${readiness.unresolvedToolReceipts} unresolved Task Tool receipt(s)`);
   if(readiness?.drained!==true||readiness?.idle!==true||
      readiness?.totalBusy!==0)throw new Error('Core still has pending or uncertain work');
  }catch(error){
   // Do not leave the active Core paused when the candidate is refused.
   try{await sendUpgradeCommand(child,'resume',drainTimeoutMs)}catch{}
   throw new Error('Promotion deferred; Core drain unconfirmed: '+error.message);
  }
  // Record the recovery location before stopping the old Core or moving Data.
  const handoffId='Handoff-'+crypto.randomUUID();
  const handoff=prepareHandoff(path.join(root,'Manager',handoffId),data);
  try{save({...before,phase:'switching',pendingSlot:name,activePid:child.pid,handoffId});}
  catch(error){
   try{await sendUpgradeCommand(child,'resume',drainTimeoutMs)}catch{}
   throw error;
  }
  const previous=currentSlot;
  await stopOwned(child);
  child=null;currentSlot=null;
  try{
   await handoff.stage();
   requireLease();
   handoff.activate();
   const started=await run(name);
   save({...before,generation:before.generation+1,activeSlot:name,previousSlot:previous,
    phase:'active',activePid:started.pid,pendingSlot:null,handoffId:null,lastFailure:null});
   return {promoted:true,previous,...started,retainedHandoff:handoff.cleanup()};
  }catch(failure){
   const message=String(failure.message||failure);
   // A candidate may already be running when persisting its promotion fails.
   // Stop it before re-launching the previous slot; keep the lease if stop fails.
   if(child&&currentSlot===name)await stopOwned(child);
   child=null;currentSlot=null;
   let dataRestored=false;
   try{
    requireLease();
    handoff.restore();
    dataRestored=true;
    const restored=await run(previous);
    save({...before,generation:before.generation+1,activeSlot:previous,previousSlot:before.previousSlot,
      phase:'active',activePid:restored.pid,pendingSlot:null,handoffId:null,
      lastFailure:{at:stamp(),candidate:name,error:message,rolledBack:true}});
    return {promoted:false,rolledBack:true,reason:message,restored,retainedHandoff:handoff.cleanup()};
   }catch(rollbackFailure){
    if(child)await stopOwned(child);
    child=null;currentSlot=null;
    save({...before,generation:before.generation+1,activeSlot:null,activePid:null,phase:'failed',
      pendingSlot:null,handoffId,lastFailure:{at:stamp(),candidate:name,error:message,
      rollbackError:String(rollbackFailure.message||rollbackFailure),dataRestoreFailed:!dataRestored,rolledBack:false}});
    throw new Error('Candidate and rollback failed: '+message+' / '+rollbackFailure.message);
   }
  }
 }
 async function stop(){
  if(!leaseToken)return; // Never clear the state of another controller.
  requireLease();
  if(child)await stopOwned(child);
  child=null;currentSlot=null;
  const state=getState();
  if(state.handoffId)throw new Error('Incomplete Data handoff; inspect Manager/'+state.handoffId+' before restarting');
  save({...state,activeSlot:null,activePid:null,pendingSlot:null,phase:'stopped'});
  releaseLease();
 }
 const exclusive=operation=>async(...args)=>{
  if(operating)throw new Error('Supervisor operation already in progress');
  operating=true;
  try{return await operation(...args);}
  finally{operating=false;}
 };
 return{getState,inspectRecovery,start:exclusive(start),switchTo:exclusive(switchTo),
  stop:exclusive(stop),slotPath:name=>safeSlot(root,name),dataRoot:data,
  getActiveProcess:()=>child&&!ended(child)?{pid:child.pid,slot:currentSlot}:null};
}
