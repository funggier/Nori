import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {voiceSettings} from '../read-aloud/voice-controls.js';

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const RATE=16000,MAX_UTTERANCE=120*RATE,MAX_FRAME=3200,PREROLL=6400,IDLE_MS=30000;
export const LIVE_VOICE_DEFAULTS=Object.freeze({enabled:false,sttProvider:'localonnx',sttModel:'',language:'th',silenceSeconds:1,sttKeepLoaded:false,ttsProvider:'localpython',ttsModel:'',ttsVoice:'',ttsKeepLoaded:false,bargeIn:true,...voiceSettings()});
function normalize(patch,previous=LIVE_VOICE_DEFAULTS){
 if(!patch||typeof patch!=='object'||Array.isArray(patch))throw fail('Invalid Live Voice settings');
 const next={...previous};
 for(const k of ['enabled','sttKeepLoaded','ttsKeepLoaded','bargeIn'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='boolean')throw fail('Invalid '+k);next[k]=patch[k];}
 for(const k of ['sttModel','ttsModel','ttsVoice'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='string'||patch[k].length>200||/[\x00-\x1f]/.test(patch[k]))throw fail('Invalid '+k);next[k]=patch[k].trim();}
 for(const [k,choices] of [['sttProvider',['localonnx','localpython','ollama']],['ttsProvider',['localpython']]])if(Object.hasOwn(patch,k)){if(!choices.includes(patch[k]))throw fail('Unsupported '+k);next[k]=patch[k];}
 if(Object.hasOwn(patch,'language')){if(typeof patch.language!=='string'||!/^(auto|[a-z]{2,3}(?:-[A-Za-z]{2,8})?)$/.test(patch.language))throw fail('Invalid recognition language');next.language=patch.language;}
 if(Object.hasOwn(patch,'silenceSeconds')){if(typeof patch.silenceSeconds!=='number'||!Number.isFinite(patch.silenceSeconds)||patch.silenceSeconds<.5||patch.silenceSeconds>2)throw fail('Silence delay must be 0.5–2 seconds');next.silenceSeconds=patch.silenceSeconds;}
 return voiceSettings(patch,next,{migrate:true});
}
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function speech(pcm){
 let energy=0;for(let i=0;i<pcm.length;i+=2){const x=pcm.readInt16LE(i)/32768;energy+=x*x;}
 return Math.sqrt(energy/(pcm.length/2))>=.012;
}
export function createLiveVoice({dataDir,validateScope,resolveAdapter,onBarge=()=>{},onClose=()=>{},now=Date.now}={}){
 if(!dataDir||typeof validateScope!=='function'||typeof resolveAdapter!=='function')throw TypeError('Live Voice needs scope and streaming adapter');
 const file=path.join(dataDir,'Global','live-voice.json');let settings={...LIVE_VOICE_DEFAULTS},closed=false;
 try{settings=normalize(JSON.parse(fs.readFileSync(file,'utf8')));}catch(e){if(e.code!=='ENOENT')throw fail('Invalid persisted Live Voice settings',500);}
 const leases=new Map(),groups=new Map();
 const get=id=>{const r=leases.get(id);if(!r||r.stopped)throw fail('Live Voice lease expired or not found',404);return r;};
 function reset(r){r.stream=null;r.utterance=0;r.quiet=0;r.pre=[];r.preSamples=0;r.partial='';r.carrySpeech=false;}
 async function stop(id){
  const r=leases.get(id);if(!r||r.stopped)return false;r.stopped=true;r.abort.abort();leases.delete(id);if(groups.get(r.gid)===id)groups.delete(r.gid);
  const stream=r.stream;reset(r);
  await Promise.allSettled([Promise.resolve().then(()=>stream?.cancel?.()),Promise.resolve().then(()=>r.adapter?.close?.()),Promise.resolve().then(()=>onClose({id:r.id,gid:r.gid,sid:r.sid}))]);
  return true;
 }
 const expire=setInterval(()=>{for(const r of leases.values())if(!r.busy&&now()-r.lastAt>IDLE_MS)void stop(r.id);},5000);expire.unref?.();
 async function start({gid,sid}={}){
  if(closed||!settings.enabled)throw fail('Live Voice is disabled',409);
  if(!settings.sttModel||!settings.ttsModel||!settings.ttsVoice)throw fail('Select installed speech recognition and speech output models',409);
  await validateScope({gid,sid});
  if(closed||!settings.enabled)throw fail('Live Voice is disabled',409);
  if(groups.has(gid)||leases.size>=8)throw fail('A Live Voice session is already active or capacity is reached',409);
  const id=crypto.randomUUID(),r={id,gid,sid,settings:{...settings},abort:new AbortController(),seq:-1,lastAck:null,lastHash:'',lastAt:now(),busy:true,stopped:false};reset(r);leases.set(id,r);groups.set(gid,id);
  try{const adapter=await resolveAdapter(r.settings,r.abort.signal);if(r.stopped){await adapter?.close?.();throw fail('Live Voice lease expired',409);}if(!adapter||typeof adapter.open!=='function')throw fail('Selected model has no streaming adapter',409);r.adapter=adapter;r.busy=false;return {id,gid,sid,phase:'listening',maxFrameSamples:MAX_FRAME};}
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
   await validateScope({gid:r.gid,sid:r.sid});r.abort.signal.throwIfAborted();
   const samples=pcm.length/2,active=speech(pcm);let final,barge=false;
   if(!r.stream){
    if(!active&&!r.carrySpeech){r.pre.push(Buffer.from(pcm));r.preSamples+=samples;while(r.preSamples>PREROLL&&r.pre.length){r.preSamples-=r.pre.shift().length/2;}}
    else{
     if(r.settings.bargeIn){barge=true;await onBarge({id:r.id,gid:r.gid,sid:r.sid});}
     const stream=await r.adapter.open({language:r.settings.language,signal:r.abort.signal});
     if(r.stopped){await stream.cancel?.();throw fail('Live Voice lease expired',409);}r.stream=stream;
     for(const pre of r.pre){await r.stream.push(pre);r.utterance+=pre.length/2;}
     r.pre=[];r.preSamples=0;r.carrySpeech=false;
    }
   }
   if(r.stream){
    const accepted=Math.min(samples,MAX_UTTERANCE-r.utterance),spill=pcm.subarray(accepted*2);
    const result=await r.stream.push(Buffer.from(pcm.subarray(0,accepted*2)));r.abort.signal.throwIfAborted();
    if(typeof result?.text==='string')r.partial=result.text.slice(0,20000);
    r.utterance+=accepted;r.quiet=active?0:r.quiet+accepted;
    if(r.quiet>=RATE*r.settings.silenceSeconds||r.utterance>=MAX_UTTERANCE){
     const result=await r.stream.finalize();r.abort.signal.throwIfAborted();
     const text=typeof result?.text==='string'?result.text.trim().slice(0,20000):'';
     reset(r);if(spill.length){r.pre=[Buffer.from(spill)];r.preSamples=spill.length/2;r.carrySpeech=active;}if(text)final={id:crypto.randomUUID(),text,gid:r.gid,sid:r.sid};
    }
   }
   r.abort.signal.throwIfAborted();const ack={seq,phase:r.stream?'recognizing':'listening',partial:r.partial,...(barge?{barge:true}:{}),...(final?{final}:{})};r.seq=seq;r.lastHash=hash;r.lastAck=ack;return ack;
  }catch(e){await stop(id);throw e;}finally{r.busy=false;r.lastAt=now();}
 }
 return {
  getSettings:()=>({...settings}),
  updateSettings(patch){if(closed)throw fail('Live Voice closed',503);const next=normalize(patch,settings);
   fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
   const changed=Object.keys(next).some(k=>next[k]!==settings[k]);settings=next;if(changed)for(const r of leases.values())void stop(r.id);return {...settings};},
  start,frame,stop,
  active(gid,sid){const r=leases.get(groups.get(gid));return r?.sid===sid&&!r.stopped?{id:r.id,gid:r.gid,sid:r.sid,settings:{...r.settings}}:null;},
  assertLease(id){const r=get(id);return {id:r.id,gid:r.gid,sid:r.sid};},
  async close(){closed=true;clearInterval(expire);await Promise.allSettled([...leases.keys()].map(stop));}
 };
}
