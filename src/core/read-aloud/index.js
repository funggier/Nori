import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {voiceSettings,processVoicePCM} from './voice-controls.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const READ_ALOUD_DEFAULTS=Object.freeze({enabled:false,autoRead:false,keepLoaded:false,provider:'localpython',model:'',voice:'',...voiceSettings()});
function validateSettings(patch,old,options={}){
 if(!patch||typeof patch!=='object'||Array.isArray(patch))throw fail('Invalid Read Aloud settings');
 const next={...old};for(const k of ['enabled','autoRead','keepLoaded'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='boolean')throw fail('Invalid '+k);next[k]=patch[k];}
 if(Object.hasOwn(patch,'provider')){if(patch.provider!=='localpython')throw fail('Unsupported speech provider');next.provider=patch.provider;}
 for(const k of ['model','voice'])if(Object.hasOwn(patch,k)){if(typeof patch[k]!=='string'||patch[k].length>200||/[\u0000-\u001f]/.test(patch[k]))throw fail('Invalid '+k);next[k]=patch[k];}
 return voiceSettings(patch,next,options);
}
export function speechSegments(value,max=260){
 const cleaned=String(value||'').replace(/\x60{3}[\s\S]*?\x60{3}/g,' ').replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/https?:\/\/\S+/g,' ').replace(/^[\s]*[>#*-]+\s*/gm,'').replace(/[\x60*_~]/g,'').replace(/\s+/g,' ').trim();
 if(!cleaned)return [];
 const sentences=Array.from(new Intl.Segmenter('th',{granularity:'sentence'}).segment(cleaned),x=>x.segment.trim()),out=[];
 for(let sentence of sentences){if(sentence.length<=max){if(sentence)out.push(sentence);continue;}let current='';for(const {segment} of new Intl.Segmenter('th',{granularity:'word'}).segment(sentence)){if(current.length+segment.length>max&&current.trim()){out.push(current.trim());current='';}if(segment.length>max){const chars=Array.from(segment);let part='';for(const ch of chars){if(part.length+ch.length>max){out.push(part);part='';}part+=ch;}current+=part;}else current+=segment;}if(current.trim())out.push(current.trim());}
 return out;
}
export function createReadAloud({dataDir,provider}={}){
 const file=path.join(dataDir,'Global','read-aloud.json');let settings={...READ_ALOUD_DEFAULTS};try{settings=validateSettings(JSON.parse(fs.readFileSync(file,'utf8')),settings,{migrate:true});}catch(e){if(e.code!=='ENOENT')throw fail('Invalid persisted Read Aloud configuration',500);}
 const subscribers=new Map(),seen=new Set(),queue=[];let active=null,pump=null,closed=false,liveResident=null,residencyDirty=false;
 const configured=()=>settings.enabled&&!!settings.model&&!!settings.voice;
 let residencyChain=Promise.resolve(),residencyRevision=0,residencyError=null;
 function syncResidency(){if(active){residencyDirty=true;return;}residencyDirty=false;const revision=++residencyRevision,wanted={...(liveResident||settings)};residencyError=null;residencyChain=residencyChain.catch(()=>{}).then(async()=>{if(closed||revision!==residencyRevision||!provider.setKeepLoaded)return;await provider.setKeepLoaded(!!(wanted.enabled&&wanted.keepLoaded&&wanted.model&&wanted.voice),{model:wanted.model,voice:wanted.voice});}).catch(e=>{if(!closed&&revision===residencyRevision)residencyError=e.message;});}
 if(settings.enabled&&settings.keepLoaded)syncResidency();
 function emit(job,event){for(const [key,sub] of job.receivers){if(subscribers.get(key)!==sub)continue;try{if(sub.send({...event,jobId:job.id,messageId:job.message.id,groupId:job.message.gid,sessionId:job.message.sid})===false)subscribers.delete(key);}catch{subscribers.delete(key);}}}
 function stopAll(){queue.length=0;active?.controller.abort();}
 function stopNormal(){for(let i=queue.length-1;i>=0;i--)if(!queue[i].live)queue.splice(i,1);if(active&&!active.live)active.controller.abort();}
 function launch(){if(pump||closed)return;pump=Promise.resolve().then(async()=>{
  while(queue.length&&!closed){const job=queue.shift();active=job;const ctl=job.controller;let started=false;
   try{
    if(!job.live&&!settings.enabled)continue;
    await residencyChain;if(ctl.signal.aborted)continue;
    if(job.settings.keepLoaded&&provider.setKeepLoaded)await provider.setKeepLoaded(true,{model:job.settings.model,voice:job.settings.voice});if(ctl.signal.aborted)continue;
    emit(job,{type:'start',manual:job.manual,speed:job.settings.speed,volume:job.settings.volume});started=true;
    let index=0;for await(const {sampleRate,pcm,speechControls} of provider.synthesizeChunks({model:job.settings.model,voice:job.settings.voice,textSegments:job.segments,speed:job.settings.speed,seed:job.settings.seed,controlsForSegment:()=>({... (job.live?job.settings:settings)}),signal:ctl.signal})){
      if(ctl.signal.aborted)break;
      if(!Number.isSafeInteger(sampleRate)||sampleRate<8000||sampleRate>96000||!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>32_000_000)throw fail('Invalid TTS PCM frame',502);
      // Adjust the whole sentence before dividing it into stream frames. The
      // provider supplies the settings sampled when it began that sentence.
      // Legacy/custom providers can keep the original job-wide snapshot.
      const processed=processVoicePCM(pcm,sampleRate,speechControls?voiceSettings(speechControls,job.settings,{migrate:true}):job.settings);
      if(job.receivers.size)for(let off=0;off<processed.length;off+=65536)emit(job,{type:'chunk',index:index++,sampleRate,pcm:processed.subarray(off,off+65536)});
    }
    emit(job,{type:'end',cancelled:ctl.signal.aborted});
   }catch(e){if(ctl.signal.aborted){if(started)emit(job,{type:'end',cancelled:true});}else emit(job,{type:'error',message:String(e.message||'Speech synthesis failed').slice(0,300)});}
   finally{active=null;if(residencyDirty||job.live||liveResident)syncResidency();}
  }
 }).finally(()=>{pump=null;if(queue.length&&!closed)launch();});}
 function add(message,manual,receivers,override=null,live=null){const segments=speechSegments(message.content);if(!segments.length)return null;const job={id:crypto.randomUUID(),message:{id:message.id,gid:message.gid,sid:message.sid},segments,settings:{...(override||settings)},manual,live,receivers,controller:new AbortController()};queue.push(job);launch();return job.id;}
 return {
  getSettings:()=>({...settings}),
  updateSettings(patch){if(closed)throw fail('Read Aloud is closed',503);const next=validateSettings(patch,settings);fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
    if(!next.enabled||next.model!==settings.model||next.voice!==settings.voice||next.provider!==settings.provider)stopNormal();else if(settings.autoRead&&!next.autoRead){for(let i=queue.length-1;i>=0;i--)if(!queue[i].manual&&!queue[i].live)queue.splice(i,1);if(active&&!active.manual&&!active.live)active.controller.abort();}const changed=['enabled','keepLoaded','model','voice','provider'].some(k=>next[k]!==settings[k]);if(changed&&next.keepLoaded!==settings.keepLoaded&&active)stopNormal();settings=next;if(changed)syncResidency();return {...settings};},
  subscribe(clientId,send){if(closed||typeof clientId!=='string'||!clientId||clientId.length>120||typeof send!=='function')throw fail('Invalid audio receiver');const sub={send};subscribers.set(clientId,sub);return ()=>{if(subscribers.get(clientId)===sub)subscribers.delete(clientId);};},
  enqueueAuto(message){if(closed||!configured()||!settings.autoRead||message?.role!=='assistant'||!['complete','milestone'].includes(message.status)||!message.id||seen.has(message.id))return null;seen.add(message.id);if(seen.size>2048)seen.delete(seen.values().next().value);return add(message,false,new Map(subscribers));},
  enqueueManual(message,clientId){if(closed||!configured())throw fail('Enable Read Aloud and choose an installed voice',409);const sub=subscribers.get(clientId);if(!sub)throw fail('No connected audio receiver',409);if(message?.role!=='assistant'||!message.id||!message.content)throw fail('Assistant message not found',404);return add(message,true,new Map([[clientId,sub]]));},
  enqueueLive(message,clientId,opts){
   const sub=subscribers.get(clientId);if(closed||!sub||message?.role!=='assistant'||!['complete','milestone'].includes(message.status)||!message.id||!opts?.ttsModel||!opts.ttsVoice)return null;
   const key='live:'+clientId+':'+message.id;if(seen.has(key))return null;seen.add(key);if(seen.size>2048)seen.delete(seen.values().next().value);
   const override=validateSettings({...opts,enabled:true,model:opts.ttsModel,voice:opts.ttsVoice,provider:opts.ttsProvider||'localpython',keepLoaded:!!opts.ttsKeepLoaded},READ_ALOUD_DEFAULTS);
   return add(message,false,new Map([[clientId,sub]]),override,clientId);
  },
  cancelLive(clientId){let count=0;for(let i=queue.length-1;i>=0;i--)if(queue[i].live===clientId){queue.splice(i,1);count++;}if(active?.live===clientId){active.controller.abort();count++;}return count;},
  configureLive(opts){liveResident=opts?.enabled&&opts.ttsKeepLoaded&&opts.ttsModel&&opts.ttsVoice?{...opts,enabled:true,keepLoaded:true,model:opts.ttsModel,voice:opts.ttsVoice}:null;syncResidency();},
  cancel(jobId,clientId){if(active?.id===jobId&&active.receivers.has(clientId)){active.controller.abort();return true;}const idx=queue.findIndex(j=>j.id===jobId&&j.receivers.has(clientId));if(idx>=0){queue.splice(idx,1);return true;}return false;},
  async whenIdle(){while(pump)await pump;},
  async whenResidencyReady(){await residencyChain;},
  async residencyStatus(){const d=provider.residency?provider.residency():provider.describe?await provider.describe():{};return {...(d.resident||{state:'unloaded'}),keepLoaded:settings.keepLoaded,supported:typeof provider.setKeepLoaded==='function',...(residencyError?{error:residencyError}:{})};},
  status(){return {active:active?{jobId:active.id,messageId:active.message.id,manual:active.manual}:null,queued:queue.length,receivers:subscribers.size};},
  async close(){closed=true;residencyRevision++;stopAll();const closing=provider.close?.();await Promise.allSettled([pump,residencyChain,closing]);subscribers.clear();}
 };
}
