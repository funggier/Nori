import path from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createSharedAliasLease} from './localpython-host/drive-alias.mjs';
import {validateWav} from './wav.js';

const HERE=path.dirname(fileURLToPath(import.meta.url));
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const abortError=()=>Object.assign(new Error('LocalPython operation aborted'),{name:'AbortError',status:499});
function selection(kind,{model,voice}={}){
 const m=/^([a-z][a-z0-9-]{1,39})@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(model);
 if(!m)throw fail('Select a valid LocalPython model',400);
 if(kind==='tts'&&(typeof voice!=='string'||!(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(voice))))throw fail('Select a valid TTS voice',400);
 return {model,args:['--id',m[1],'--version',m[2]],...(kind==='tts'?{voice}:{})};
}
function localEnv(root){
 const env={};for(const k of ['SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','SystemDrive','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'])if(process.env[k])env[k]=process.env[k];
 const sys=process.env.SystemRoot||'C:\\Windows';env.PATH=[path.join(sys,'System32'),sys].join(path.delimiter);
 return Object.assign(env,{TEMP:path.join(root,'cache','temp'),TMP:path.join(root,'cache','temp'),HOME:path.join(root,'data'),USERPROFILE:path.join(root,'data'),HF_HOME:path.join(root,'cache','huggingface'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PIP_NO_INDEX:'1',UV_OFFLINE:'1',UV_PYTHON_DOWNLOADS:'never',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'});
}
async function* lines(stream,limit){
 let chunks=[],size=0;
 for await(const b of stream){
  let i=0;while(i<b.length){const n=b.indexOf(10,i),end=n<0?b.length:n;const part=b.subarray(i,end);size+=part.length;if(size>limit)throw fail('Resident host response exceeds limit',502);chunks.push(part);i=end+1;if(n>=0){yield Buffer.concat(chunks,size).toString('utf8');chunks=[];size=0;}}
 }
 if(size)throw fail('Resident host returned truncated response',502);
}
function alive(pid){try{process.kill(pid,0);return true}catch{return false}}
function spawnResident(root,kind,selected){
 const lease=createSharedAliasLease({dataDir:root}),base=process.platform==='win32'?lease.acquire():root;
 const script=path.join(HERE,'localpython-host',kind==='stt'?'resident_stt.py':'tts/host.py');
 let child;
 try{
  child=spawn(path.join(base,'runtime','python','python.exe'),['-I','-S','-B','-X','utf8','-u',script,'--root',base,...(kind==='tts'?['resident','--voice',selected.voice]:[]),...selected.args],{cwd:base,env:localEnv(base),windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
 }catch(e){lease.release();throw e}
 let exited=false,spawnError=null,stopPromise,cleanupPromise,workerPid=null,ready=false;
 child.on('error',e=>{spawnError=e});child.stdin.on('error',()=>{});
 const done=new Promise(resolve=>child.once('close',code=>{exited=true;resolve(code)}));
 const reader=lines(child.stdout,kind==='tts'?44_000_000:1_000_000)[Symbol.asyncIterator]();
 const cleanup=()=>cleanupPromise??=(async()=>{await done;if(process.platform==='win32')lease.release();})();
 // A spontaneous child failure must release its lease, not leave a resident flag.
 done.then(()=>cleanup()).catch(()=>{});
 function stop(){
  return stopPromise??=(async()=>{
   ready=false;
   if(!exited){
    if(child.pid&&process.platform==='win32'){
     await new Promise(resolve=>{const k=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});k.once('error',()=>{try{child.kill()}catch{}resolve()});k.once('close',()=>{if(!exited)try{child.kill()}catch{}resolve()})});
    }else try{child.kill()}catch{}
   }
   await cleanup();
  })();
 }
 async function read(signal,timeout=600000){
  if(signal?.aborted){await stop();throw abortError()}
  let error=null;
  const onAbort=()=>{error=abortError();stop().catch(()=>{})};
  const timer=setTimeout(()=>{error=fail('Resident model request timed out',504);stop().catch(()=>{})},timeout);
  signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
  try{
   const row=await reader.next();if(error)throw error;
   if(row.done||spawnError)throw fail('Resident model worker closed unexpectedly',502);
   const value=JSON.parse(row.value);if(value.ok!==true)throw fail(String(value.error||'Resident model failed').slice(0,500),422);
   return value;
  }catch(e){await stop();throw error||e}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort)}
 }
 return {selected,
  async initialize(signal){
   const r=await read(signal);
   if(r.ready!==true||!Number.isSafeInteger(r.workerPid)||r.workerPid<1||!alive(r.workerPid)){await stop();throw fail('Worker did not confirm a live initialized model',502)}
   workerPid=r.workerPid;ready=true;
  },
  async request(payload,signal){
   if(!ready||exited||!alive(workerPid))throw fail('Resident model is not running',502);
   if(signal?.aborted){await stop();throw abortError()}
   const body=JSON.stringify(payload)+'\n';
   if(!child.stdin.write(body,'utf8'))try{await once(child.stdin,'drain',{signal})}catch(e){await stop();throw signal?.aborted?abortError():e}
   return read(signal);
  },
  status(){return {state:ready&&!exited&&alive(workerPid)?'ready':exited?'unloaded':ready?'failed':'loading',model:selected.model,...(selected.voice?{voice:selected.voice}:{}),hostPid:exited?null:child.pid,workerPid:ready&&!exited&&alive(workerPid)?workerPid:null}},
  get ready(){return ready&&!exited&&alive(workerPid)},stop
 };
}

/** Wrap lazy model provider with independent optional resident lifecycle. */
export function attachLocalPythonResident(base,{dataDir,kind,spawnSession=spawnResident}){
 const root=path.resolve(dataDir,'ModelPackages','LocalPython');let keep=false,current=null,desired=null,active=null,closed=false;
 function claim(){if(closed)throw fail('LocalPython provider closed',503);if(active)throw fail('LocalPython '+kind+' is busy');const ctl=new AbortController();active=ctl;return ctl}
 function release(ctl){if(active===ctl)active=null}
 async function retire(session=current){if(!session)return;await session.stop();if(current===session)current=null}
 async function ensure(selected,signal){
  if(signal?.aborted)throw abortError();
  // TTS voices are request-level settings; model identity—not voice—is
  // the resident worker identity. Keep the warm worker across voice changes.
  if(current?.ready&&current.selected.model===selected.model){
   if(kind==='tts'){
    if(!current.voiceIds.has(selected.voice))throw fail('Selected TTS voice is unavailable',422);
    current.selected.voice=selected.voice;
   }
   return current;
  }
  await retire();if(signal?.aborted)throw abortError();
  const inventory=await base.describe();
  const installed=inventory.models.find(m=>m.id===selected.model&&m.available&&m.trusted);
  if(!inventory.runtimeReady||!installed)throw fail('Selected approved LocalPython model is unavailable',422);
  const voiceIds=kind==='tts'?new Set((installed.voices||[]).map(v=>v.id)):null;
  if(voiceIds&&!voiceIds.has(selected.voice))throw fail('Selected TTS voice is unavailable',422);
  await fs.mkdir(path.join(root,'cache','temp'),{recursive:true});await fs.mkdir(path.join(root,'data'),{recursive:true});
  if(signal?.aborted)throw abortError();
  const session=spawnSession(root,kind,selected);session.voiceIds=voiceIds;current=session;
  try{await session.initialize(signal);return session}
  catch(e){await retire(session);throw e}
 }
 function report(){const state=current?.status();return {keepLoaded:keep,resident:state?.state==='ready'?state:state?.state==='loading'?state:{state:'unloaded',model:desired?.model??null,...(desired?.voice?{voice:desired.voice}:{}),hostPid:null,workerPid:null}}}
 const provider={
  ...base,
  residency(){return report()},
  async describe(){const d=await base.describe();if(current&&!current.ready&&['unloaded','failed'].includes(current.status().state))await retire();return {...d,...report()}},
  async preload(opts){const ctl=claim();try{desired=selection(kind,opts);keep=true;await ensure(desired,ctl.signal);return report()}finally{release(ctl)}},
  async setKeepLoaded(enabled,opts={}){
   if(closed)throw fail('LocalPython provider closed',503);
   if(enabled!==true){const was=keep;keep=false;desired=null;if(was)active?.abort();await retire();return report()}
   if(opts.model)return provider.preload(opts);
   keep=true;return report();
  },
  async unload(){return provider.setKeepLoaded(false)},
  async install(...args){const ctl=claim();try{return await base.install(...args)}finally{release(ctl)}},
  async uninstall(model){const ctl=claim();try{if(current?.selected.model===model)await retire();if(desired?.model===model)desired=null;return await base.uninstall(model)}finally{release(ctl)}},
  async close(){closed=true;keep=false;active?.abort();await Promise.all([retire(),base.close()]);}
 };
 if(kind==='stt')provider.transcribe=async opts=>{
  const ctl=claim(),signal=opts.signal?AbortSignal.any([ctl.signal,opts.signal]):ctl.signal;let session;
  try{
   if(!keep)return await base.transcribe({...opts,signal});
   const selected=selection(kind,opts);desired=selected;
   const bytes=validateWav(opts.wav).bytes;
   session=await ensure(selected,signal);
   const response=await session.request({wav:bytes.toString('base64')},signal);if(typeof response.text!=='string')throw fail('Invalid resident transcript',502);return response.text;
  }catch(e){if(session)await retire(session);throw e}
  finally{release(ctl)}
 };
 else provider.synthesizeChunks=async function* (opts){
  const speed=opts.speed===undefined?1:opts.speed,seed=opts.seed===undefined?100:opts.seed;if(typeof speed!=='number'||!Number.isFinite(speed)||speed<0.5||speed>5)throw fail('TTS speed must be between 0.5 and 5.0',400);
  if(!Number.isSafeInteger(seed)||seed<0||seed>2147483647)throw fail('Invalid TTS seed',400);
  const ctl=claim(),signal=opts.signal?AbortSignal.any([ctl.signal,opts.signal]):ctl.signal;let session,inFlight=false,detached=false;
  const onAbort=()=>{
   if(session&&inFlight)retire(session).then(()=>release(ctl)).catch(()=>{});
   else if(session&&session.ready){detached=true;release(ctl);}
  };signal.addEventListener('abort',onAbort,{once:true});
  try{
   if(!keep){yield* base.synthesizeChunks({...opts,signal});return}
   const selected=selection(kind,opts);desired=selected;session=await ensure(selected,signal);
   let newJob=true;
   for await(const text of opts.textSegments){
    if(signal.aborted)throw abortError();
    if(typeof text!=='string'||!text.trim()||Array.from(text).length>5000||Buffer.byteLength(JSON.stringify({text}))>19000)throw fail('Invalid speech segment',400);
    const controls=opts.controlsForSegment?.(),effectiveSpeed=controls?.speed??speed,effectiveSeed=controls?.seed??seed;
    if(!Number.isFinite(effectiveSpeed)||effectiveSpeed<.5||effectiveSpeed>5||!Number.isSafeInteger(effectiveSeed)||effectiveSeed<0||effectiveSeed>2147483647)throw fail('Invalid TTS speed or seed',400);
    inFlight=true;const r=await session.request({text,newJob,voice:selected.voice,speed:effectiveSpeed,seed:effectiveSeed},signal);inFlight=false;newJob=false;
    const pcm=Buffer.from(r.pcm,'base64');if(!Number.isInteger(r.sampleRate)||r.sampleRate<8000||r.sampleRate>96000||!pcm.length||pcm.length%2||pcm.length>32_000_000)throw fail('Invalid TTS audio',502);
    yield {sampleRate:r.sampleRate,pcm,...(controls?{speechControls:controls}:{})};
   }
  }catch(e){if(session&&!detached)await retire(session);throw e}
  finally{signal.removeEventListener('abort',onAbort);if(signal.aborted&&session&&inFlight&&!detached)await retire(session);release(ctl)}
 };
 return provider;
}
