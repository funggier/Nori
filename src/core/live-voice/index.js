import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {voiceSettings} from '../read-aloud/voice-controls.js';
import {nativeSTSEndpoint} from './native-sts.js';

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const RATE=16000,MAX_UTTERANCE=120*RATE,MAX_FRAME=3200,PREROLL=6400,IDLE_MS=30000;
export const LIVE_VOICE_DEFAULTS=Object.freeze({enabled:false,stsEnabled:false,sttEnabled:false,agentEnabled:false,mode:'cascade',stsProvider:'llamacpp',stsEndpoint:'http://127.0.0.1:8080',stsModel:'',stsKeepLoaded:false,stsLanguage:'th',stsSilenceSeconds:1,stsBargeIn:true,typhoonEndpoint:'http://127.0.0.1:11445',typhoonApiKey:'',typhoonModel:'',sttProvider:'localonnx',sttModel:'',language:'th',silenceSeconds:1,sttKeepLoaded:false,ttsProvider:'localpython',ttsModel:'',ttsVoice:'',ttsKeepLoaded:false,bargeIn:true,...voiceSettings()});
function normalize(patch,previous=LIVE_VOICE_DEFAULTS){
 if(!patch||typeof patch!=='object'||Array.isArray(patch))throw fail('Invalid LiveTalk settings');
 const next={...previous};
 if(Object.hasOwn(patch,'mode')){if(!['cascade','sts'].includes(patch.mode))throw fail('Invalid LiveTalk mode');next.mode=patch.mode;}
 if(Object.hasOwn(patch,'stsProvider')){if(!['llamacpp','typhoon'].includes(patch.stsProvider))throw fail('Unsupported native STS provider');next.stsProvider=patch.stsProvider;}
 if(Object.hasOwn(patch,'stsEndpoint'))next.stsEndpoint=nativeSTSEndpoint(patch.stsEndpoint);
 if(Object.hasOwn(patch,'typhoonEndpoint'))next.typhoonEndpoint=nativeSTSEndpoint(patch.typhoonEndpoint);
 if(Object.hasOwn(patch,'typhoonApiKey')){if(typeof patch.typhoonApiKey!=='string'||(patch.typhoonApiKey&&!/^[A-Za-z0-9_-]{32,128}$/.test(patch.typhoonApiKey)))throw fail('Invalid Typhoon API key');next.typhoonApiKey=patch.typhoonApiKey;}
 if(Object.hasOwn(patch,'typhoonModel')){if(typeof patch.typhoonModel!=='string'||patch.typhoonModel.length>240||/[\x00-\x1f]/.test(patch.typhoonModel))throw fail('Invalid Typhoon model');next.typhoonModel=patch.typhoonModel.trim();}
 if(Object.hasOwn(patch,'stsModel')){if(typeof patch.stsModel!=='string'||patch.stsModel.length>240||/[\x00-\x1f]/.test(patch.stsModel))throw fail('Invalid native STS model');next.stsModel=patch.stsModel.trim();}
 for(const k of ['enabled','stsEnabled','sttEnabled','stsKeepLoaded','stsBargeIn','agentEnabled','sttKeepLoaded','ttsKeepLoaded','bargeIn'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='boolean')throw fail('Invalid '+k);next[k]=patch[k];}
 if(Object.hasOwn(patch,'enabled')&&!Object.hasOwn(patch,'stsEnabled')&&!Object.hasOwn(patch,'sttEnabled'))next[next.mode==='sts'?'stsEnabled':'sttEnabled']=patch.enabled;
 for(const k of ['sttModel','ttsModel','ttsVoice'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='string'||patch[k].length>200||/[\x00-\x1f]/.test(patch[k]))throw fail('Invalid '+k);next[k]=patch[k].trim();}
 for(const [k,choices] of [['sttProvider',['localonnx','localpython','ollama']],['ttsProvider',['localpython']]])if(Object.hasOwn(patch,k)){if(!choices.includes(patch[k]))throw fail('Unsupported '+k);next[k]=patch[k];}
 if(Object.hasOwn(patch,'stsLanguage')){if(typeof patch.stsLanguage!=='string'||!/^(auto|[a-z]{2,3}(?:-[A-Za-z]{2,8})?)$/.test(patch.stsLanguage))throw fail('Invalid STS language');next.stsLanguage=patch.stsLanguage;}
 if(Object.hasOwn(patch,'stsSilenceSeconds')){if(typeof patch.stsSilenceSeconds!=='number'||!Number.isFinite(patch.stsSilenceSeconds)||patch.stsSilenceSeconds<.5||patch.stsSilenceSeconds>2)throw fail('Invalid STS silence delay');next.stsSilenceSeconds=patch.stsSilenceSeconds;}
 if(Object.hasOwn(patch,'language')){if(typeof patch.language!=='string'||!/^(auto|[a-z]{2,3}(?:-[A-Za-z]{2,8})?)$/.test(patch.language))throw fail('Invalid recognition language');next.language=patch.language;}
 if(Object.hasOwn(patch,'silenceSeconds')){if(typeof patch.silenceSeconds!=='number'||!Number.isFinite(patch.silenceSeconds)||patch.silenceSeconds<.5||patch.silenceSeconds>2)throw fail('Silence delay must be 0.5–2 seconds');next.silenceSeconds=patch.silenceSeconds;}
 if((patch.mode==='sts'||Object.hasOwn(patch,'agentEnabled')||previous===LIVE_VOICE_DEFAULTS)&&!Object.hasOwn(patch,'stsLanguage')&&Object.hasOwn(patch,'language'))next.stsLanguage=next.language;
 if((patch.mode==='sts'||Object.hasOwn(patch,'agentEnabled')||previous===LIVE_VOICE_DEFAULTS)&&!Object.hasOwn(patch,'stsSilenceSeconds')&&Object.hasOwn(patch,'silenceSeconds'))next.stsSilenceSeconds=next.silenceSeconds;
 if((patch.mode==='sts'||Object.hasOwn(patch,'agentEnabled')||previous===LIVE_VOICE_DEFAULTS)&&!Object.hasOwn(patch,'stsBargeIn')&&Object.hasOwn(patch,'bargeIn'))next.stsBargeIn=next.bargeIn;
 return voiceSettings(patch,next,{migrate:true});
}
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function speech(pcm){
 let energy=0;for(let i=0;i<pcm.length;i+=2){const x=pcm.readInt16LE(i)/32768;energy+=x*x;}
 return Math.sqrt(energy/(pcm.length/2))>=.012;
}
export function createLiveVoice({dataDir,validateScope,resolveAdapter,resolveNativeAdapter,resolveAgentAdapter,onNativeAudio=()=>{},onNativeTurn=()=>{},onBarge=()=>{},onClose=()=>{},keepLeaseAlive=()=>false,sharedTTS=()=>({}),now=Date.now}={}){
 if(!dataDir||typeof validateScope!=='function'||typeof resolveAdapter!=='function')throw TypeError('LiveTalk needs scope and streaming adapter');
 const file=path.join(dataDir,'Global','live-voice.json');let settings={...LIVE_VOICE_DEFAULTS},closed=false;
 try{settings=normalize(JSON.parse(fs.readFileSync(file,'utf8')));}catch(e){if(e.code!=='ENOENT')throw fail('Invalid persisted LiveTalk settings',500);}
 const leases=new Map(),groups=new Map();
 const nativeJobEnd=(r,job,cancelled=false)=>{if(job.started)onNativeAudio({type:'end',id:r.id,jobId:job.id,cancelled});};
 const cancelNative=async r=>{const job=r.nativeJob;if(!job)return;r.nativeJob=null;r.nativeTurn=null;nativeJobEnd(r,job,true);await job.stream.cancel?.();};
 const get=id=>{const r=leases.get(id);if(!r||r.stopped)throw fail('LiveTalk lease expired or not found',404);return r;};
 function reset(r){r.stream=null;r.utterance=0;r.quiet=0;r.pre=[];r.preSamples=0;r.partial='';r.carrySpeech=false;}
 async function stop(id){
  const r=leases.get(id);if(!r||r.stopped)return false;r.stopped=true;r.abort.abort();leases.delete(id);if(groups.get(r.gid)===id)groups.delete(r.gid);
  const stream=r.stream,job=r.nativeJob;reset(r);
  await Promise.allSettled([Promise.resolve().then(()=>stream?.cancel?.()),cancelNative(r),Promise.resolve().then(()=>r.adapter?.close?.()),Promise.resolve().then(()=>onClose({id:r.id,gid:r.gid,sid:r.sid})),job?.promise]);
  return true;
 }
 const expire=setInterval(()=>{for(const r of leases.values()){if(keepLeaseAlive({id:r.id,gid:r.gid,sid:r.sid,kind:r.kind})){r.lastAt=now();continue;}if(!r.busy&&!r.nativeJob&&now()-r.lastAt>IDLE_MS)void stop(r.id);}},5000);expire.unref?.();
 async function start({gid,sid,authContext,kind='talk',mode,model}={}){
  if(!['talk','agent'].includes(kind))throw fail('Invalid live conversation kind');
  const transport=mode??settings.mode;if(!['cascade','sts'].includes(transport))throw fail('Invalid LiveTalk transport');
  let provider=settings.stsProvider,nativeModel=provider==='typhoon'?settings.typhoonModel:settings.stsModel;
  if(typeof model==='string'&&/^(typhoon|llamacpp):\/\//.test(model)){const split=model.indexOf('://');provider=model.slice(0,split);nativeModel=model.slice(split+3);}
  const nativeSolo=kind==='agent'&&provider==='typhoon',effectiveMode=kind==='agent'?(nativeSolo?'sts':'agent'):transport;
  const enabled=()=>kind==='agent'?settings.agentEnabled:transport==='sts'?settings.stsEnabled:settings.sttEnabled;
  if(closed||!enabled())throw fail(kind==='agent'?'LiveAgent is disabled':'LiveTalk is disabled',409);
  const effective={...settings,...sharedTTS(),mode:effectiveMode,stsProvider:provider,stsModel:nativeModel,...(effectiveMode!=='cascade'?{language:settings.stsLanguage,silenceSeconds:settings.stsSilenceSeconds,bargeIn:settings.stsBargeIn}:{}),...(nativeSolo?{nativeSolo:true}:{}),...(provider==='typhoon'?{typhoonModel:nativeModel}:{})};
  if(kind==='agent'&&!nativeSolo){if(!nativeModel||typeof resolveAgentAdapter!=='function')throw fail('Select a verified native LiveAgent model',409);}
  else if(effectiveMode==='sts'){if(!nativeModel||typeof resolveNativeAdapter!=='function')throw fail('Select an available native STS model',409);}
  else if(!effective.sttModel||!effective.ttsModel||!effective.ttsVoice)throw fail('Select installed speech recognition and speech output models',409);
  await validateScope({gid,sid,kind});
  if(closed||!enabled())throw fail('Live conversation is disabled',409);
  if(groups.has(gid)||leases.size>=8)throw fail('A LiveTalk session is already active or capacity is reached',409);
  const id=crypto.randomUUID(),r={id,gid,sid,kind,authContext,settings:effective,nativeJob:null,nativeTurn:null,abort:new AbortController(),seq:-1,lastAck:null,lastHash:'',lastAt:now(),busy:true,stopped:false};reset(r);leases.set(id,r);groups.set(gid,id);
  try{const adapter=await (effectiveMode==='agent'?resolveAgentAdapter(r.settings,r.abort.signal,{gid,sid,authContext,kind}):effectiveMode==='sts'?resolveNativeAdapter(r.settings,r.abort.signal,{gid,sid,authContext,kind}):resolveAdapter(r.settings,r.abort.signal));if(r.stopped){await adapter?.close?.();throw fail('LiveTalk lease expired',409);}if(!adapter||typeof adapter.open!=='function')throw fail('Selected model has no voice adapter',409);r.adapter=adapter;r.busy=false;return {id,gid,sid,kind,mode:r.settings.mode,phase:'listening',maxFrameSamples:MAX_FRAME};}
  catch(e){await stop(id);throw e;}
 }
 async function frame(id,seq,pcm){
  const r=get(id);
  if(!Number.isSafeInteger(seq)||seq<0)throw fail('Invalid frame sequence');
  if(!Buffer.isBuffer(pcm)||pcm.length<2||pcm.length%2||pcm.length>MAX_FRAME*2)throw fail('Invalid PCM frame length');
  if(r.busy)throw fail('Wait for the previous frame acknowledgement',409);
  const hash=digest(pcm);
  if(seq===r.seq){if(hash!==r.lastHash)throw fail('Frame replay differs from accepted sequence',409);r.lastAt=now();return r.lastAck;}
  if(seq!==r.seq+1)throw fail('Out-of-order frame sequence',409);
  r.busy=true;r.lastAt=now();
  try{
   await validateScope({gid:r.gid,sid:r.sid,kind:r.kind});r.abort.signal.throwIfAborted();
   const samples=pcm.length/2,active=speech(pcm);let final,barge=false;
   if(r.settings.mode==='sts'&&r.nativeJob){
    if(active&&r.settings.bargeIn){await cancelNative(r);barge=true;}
    else{const ack={seq,phase:'thinking',partial:''};r.seq=seq;r.lastHash=hash;r.lastAck=ack;return ack;}
   }
   if(!r.stream){
    if(!active&&!r.carrySpeech){r.pre.push(Buffer.from(pcm));r.preSamples+=samples;while(r.preSamples>PREROLL&&r.pre.length){r.preSamples-=r.pre.shift().length/2;}}
    else{
     if(r.settings.bargeIn){barge=true;await onBarge({id:r.id,gid:r.gid,sid:r.sid});}
     let native=null;
     if(r.settings.mode==='sts'){native={id:crypto.randomUUID(),started:false,index:0,stream:null};r.nativeTurn=native;}
     const stream=await r.adapter.open({language:r.settings.language,signal:r.abort.signal,...(native?{onAudio:(pcm,sampleRate)=>{
       if(r.stopped||r.nativeTurn!==native)return;
       if(!native.started){native.started=true;onNativeAudio({type:'start',id:r.id,jobId:native.id,groupId:r.gid,sessionId:r.sid});}
       onNativeAudio({type:'chunk',id:r.id,jobId:native.id,index:native.index++,pcm,sampleRate,groupId:r.gid,sessionId:r.sid});
      }}:{})});
     if(native)native.stream=stream;
     if(r.stopped){await stream.cancel?.();throw fail('LiveTalk lease expired',409);}r.stream=stream;
     for(const pre of r.pre){await r.stream.push(pre);r.utterance+=pre.length/2;}
     r.pre=[];r.preSamples=0;r.carrySpeech=false;
    }
   }
   if(r.stream){
    const limit=r.settings.mode==='sts'&&r.settings.stsProvider==='typhoon'?30*RATE:MAX_UTTERANCE;
    const accepted=Math.min(samples,limit-r.utterance),spill=pcm.subarray(accepted*2);
    const result=await r.stream.push(Buffer.from(pcm.subarray(0,accepted*2)));r.abort.signal.throwIfAborted();
    if(typeof result?.text==='string')r.partial=result.text.slice(0,20000);
    r.utterance+=accepted;r.quiet=active?0:r.quiet+accepted;
    if(r.quiet>=RATE*r.settings.silenceSeconds||r.utterance>=limit){
     if(r.settings.mode==='sts'){
      const job=r.nativeTurn;r.nativeJob=job;reset(r);
      job.promise=Promise.resolve().then(()=>job.stream.finalize()).then(async result=>{
       if(r.stopped||r.nativeJob!==job)return;
       if(!result?.userText||!result?.assistantText||result.nativeResponseCount!==1)throw fail('Native STS turn lacks confirmed transcripts',502);
       await validateScope({gid:r.gid,sid:r.sid,kind:r.kind});if(r.stopped||r.nativeJob!==job)return;
       await onNativeTurn({id:r.id,turnId:job.id,gid:r.gid,sid:r.sid,authContext:r.authContext,kind:r.kind,settings:r.settings,...result});
       if(r.stopped||r.nativeJob!==job)return;
       onNativeAudio({type:'native-committed',id:r.id,jobId:job.id,groupId:r.gid,sessionId:r.sid});
      }).catch(e=>{if(!r.stopped&&r.nativeJob===job)onNativeAudio({type:'error',id:r.id,jobId:job.id,message:String(e.message||e).slice(0,300)});}).finally(()=>{
       if(r.nativeJob===job){nativeJobEnd(r,job);r.nativeJob=null;r.nativeTurn=null;r.lastAt=now();}
      });
     }else{
      const result=await r.stream.finalize();r.abort.signal.throwIfAborted();
      const text=typeof result?.text==='string'?result.text.trim().slice(0,20000):'';
      reset(r);if(spill.length){r.pre=[Buffer.from(spill)];r.preSamples=spill.length/2;r.carrySpeech=active;}if(text)final={id:crypto.randomUUID(),text,gid:r.gid,sid:r.sid,...(r.kind==='agent'?{model:'llamacpp://'+r.settings.stsModel,kind:'agent'}:{})};
     }
    }
   }
   r.abort.signal.throwIfAborted();const ack={seq,phase:r.nativeJob?'thinking':r.stream?'recognizing':'listening',partial:r.partial,...(barge?{barge:true}:{}),...(final?{final}:{})};r.seq=seq;r.lastHash=hash;r.lastAck=ack;return ack;
  }catch(e){await stop(id);throw e;}finally{r.busy=false;r.lastAt=now();}
 }
 return {
  getSettings:()=>({...settings}),
  updateSettings(patch){if(closed)throw fail('LiveTalk closed',503);const next=normalize(patch,settings);
   fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
   const changed=Object.keys(next).some(k=>next[k]!==settings[k]);settings=next;if(changed)for(const r of leases.values())void stop(r.id);return {...settings};},
  start,frame,stop,
  active(gid,sid){const r=leases.get(groups.get(gid));return r?.sid===sid&&!r.stopped?{id:r.id,gid:r.gid,sid:r.sid,kind:r.kind,settings:{...r.settings},nativeBusy:!!(r.nativeJob||r.stream)}:null;},
  assertLease(id){const r=get(id);return {id:r.id,gid:r.gid,sid:r.sid};},
  async close(){closed=true;clearInterval(expire);await Promise.allSettled([...leases.keys()].map(stop));}
 };
}
