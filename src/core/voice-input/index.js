import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {validateWav} from './wav.js';
import {createLocalONNX} from './localonnx.js';
import {createONNXPackages} from './onnx-packages.js';
import {createLocalPython} from './localpython.js';

export const VOICE_DEFAULTS=Object.freeze({enabled:false,provider:'localonnx',model:'paxa-poopeyasr-50m',autoStop:true,silenceSeconds:1.5,keepLoaded:false});
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function normalize(value,previous=VOICE_DEFAULTS){
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail('Invalid voice settings');
 const next={...previous};
 for(const name of ['enabled','autoStop','keepLoaded'])if(Object.hasOwn(value,name)){if(typeof value[name]!=='boolean')throw fail('Invalid '+name);next[name]=value[name];}
 if(Object.hasOwn(value,'provider')){if(!['localonnx','localpython','ollama'].includes(value.provider))throw fail('Invalid voice provider');if(value.provider!==next.provider){next.provider=value.provider;next.model=value.provider==='localonnx'?VOICE_DEFAULTS.model:'';}}
 if(Object.hasOwn(value,'model')){if(typeof value.model!=='string'||value.model.length>200||/[\u0000-\u001f]/.test(value.model))throw fail('Invalid voice model');next.model=value.model.trim();}
 if(Object.hasOwn(value,'silenceSeconds')){if(typeof value.silenceSeconds!=='number'||!Number.isFinite(value.silenceSeconds)||value.silenceSeconds<.5||value.silenceSeconds>5)throw fail('Silence timeout must be 0.5–5 seconds');next.silenceSeconds=value.silenceSeconds;}
 if(next.provider==='localonnx'&&next.model&&next.model!==VOICE_DEFAULTS.model&&!/^[a-z][a-z0-9-]{1,63}@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(next.model))throw fail('Select an installed LocalONNX model');
 return next;
}
function safeBase(ollamaBase){
 const str=typeof ollamaBase==='function'?ollamaBase():ollamaBase;
 if(!str)throw fail('Ollama endpoint not configured',503);
 const u=new URL(str);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw fail('Invalid Ollama endpoint');
 return u.href.replace(/\/+$/,'');
}
async function boundedJSON(response,max=1024*1024){
 if(!response.ok)throw fail('Ollama voice API returned HTTP '+response.status,502);
 const reader=response.body?.getReader();
 if(!reader)throw fail('Ollama voice API returned an empty response',502);
 const parts=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw fail('Ollama response exceeded limit',502);}parts.push(Buffer.from(value));}}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw fail('Invalid Ollama voice response',502);}
}
export function createVoiceInputService({dataDir,ollamaBase,fetchImpl=fetch}={}){
 if(!dataDir)throw new TypeError('Voice input dataDir is required');
 const file=path.join(dataDir,'Global','voice-input.json'), onnxPackages=createONNXPackages({dataDir}), local=createLocalONNX({dataDir,packages:onnxPackages}),python=createLocalPython({dataDir});
 let settings={...VOICE_DEFAULTS},closed=false,active=null;
 try{settings=normalize(JSON.parse(fs.readFileSync(file,'utf8')));}catch(error){if(error.code!=='ENOENT')throw fail('Invalid persisted voice input settings',500);}
 let residencyChain=Promise.resolve(),residencyRevision=0,residencyError=null;
 function syncResidency(){
  const revision=++residencyRevision,desired={...settings};residencyError=null;
  residencyChain=residencyChain.catch(()=>{}).then(async()=>{
   if(closed||revision!==residencyRevision)return;
   const target=desired.enabled&&desired.keepLoaded?desired.provider:null;
   if(target!=='localonnx')await local.setKeepLoaded(false);
   if(target!=='localpython'&&python.setKeepLoaded)await python.setKeepLoaded(false);
   if(closed||revision!==residencyRevision||!desired.model)return;
   if(target==='localonnx')await local.setKeepLoaded(true,{model:desired.model});
   if(target==='localpython'&&python.setKeepLoaded)await python.setKeepLoaded(true,{model:desired.model});
  }).catch(error=>{if(revision===residencyRevision&&!closed)residencyError=error.message;});
 }
 if(settings.enabled&&settings.keepLoaded)syncResidency();
 async function request(base,route,{signal,timeout=15000,...options}={}){
   const bounded=AbortSignal.timeout(timeout);const combined=signal?AbortSignal.any([signal,bounded]):bounded;
   try{return await boundedJSON(await fetchImpl(base+route,{signal:combined,redirect:'error',...options}));}
   catch(error){if(combined.aborted)throw combined.reason;if(error.status)throw error;throw fail('Ollama voice endpoint unavailable',503);}
 }
 async function capability(base,id,signal){
   const info=await request(base,'/api/show',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:id}),signal});
   return Array.isArray(info.capabilities)&&info.capabilities.includes('audio');
 }
 return {
  getSettings(){return {...settings};},
  updateSettings(patch){
    if(closed)throw fail('Voice input service closed',503);
    const next=normalize(patch,settings);
    fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
    if(active&&(next.enabled!==settings.enabled||next.provider!==settings.provider||next.model!==settings.model))active.abort();
    const changed=['enabled','provider','model','keepLoaded'].some(k=>next[k]!==settings[k]);settings=next;if(changed)syncResidency();return {...settings};
  },
  async residencyStatus(){const p=settings.provider;if(p==='localonnx')return {...local.residency(),supported:true,...(residencyError?{error:residencyError}:{})};if(p==='localpython'){const d=python.residency?python.residency():await python.describe();return {...(d.resident||{state:'unloaded'}),keepLoaded:settings.keepLoaded,supported:typeof python.setKeepLoaded==='function',...(residencyError?{error:residencyError}:{})};}return {state:'external',supported:false,reason:'Ollama residency is managed by its own server'};},
  modelPackages(provider){if(provider==='localonnx')return {describe:async()=>({id:'localonnx',label:'LocalONNX',runtimeReady:true,models:onnxPackages.list()}),inspect:onnxPackages.inspect,install:onnxPackages.install,uninstall:async id=>{if(active)throw fail('Stop Voice Input before removing a model',409);if(local.residency().model===id)await local.unload();return onnxPackages.uninstall(id);}};if(provider==='localpython')return python;throw fail('Unsupported model package provider',404);},
  async catalog(){
    const localModels=local.list();
    const remote={id:'ollama',label:'Ollama',models:[],keepLoadedSupported:false};
    try{
      const base=safeBase(ollamaBase), catalogSignal=AbortSignal.timeout(15000), tags=await request(base,'/api/tags',{signal:catalogSignal,timeout:5000});
      const names=[...new Set((Array.isArray(tags.models)?tags.models:[]).map(x=>x?.name||x?.model).filter(x=>typeof x==='string'&&x&&x.length<=200))].slice(0,256);
      for(let i=0;i<names.length;i+=4){
        const list=await Promise.all(names.slice(i,i+4).map(async id=>{
          try{const available=await capability(base,id,catalogSignal);return {id,label:id,available,...(!available?{reason:'Model does not advertise audio capability'}:{})};}
          catch{return {id,label:id,available:false,reason:'Could not verify audio capability'};}
        }));remote.models.push(...list);
      }
    }catch{remote.error='Ollama catalog unavailable';}
    return {providers:[{id:'localonnx',label:'LocalONNX',models:localModels,keepLoadedSupported:true},remote,{...await python.describe(),keepLoadedSupported:typeof python.setKeepLoaded==='function'}]};
  },
  async transcribe({wav,signal}={}){
    if(closed)throw fail('Voice input service closed',503);
    signal?.throwIfAborted();
    const selected={...settings};
    if(!selected.enabled)throw fail('Voice input is disabled',409);
    const data=validateWav(wav);
    if(!selected.model)throw fail('Select a voice transcription model');
    if(active)throw fail('A voice transcription is already in progress',409);
    const controller=new AbortController();active=controller;
    const combined=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
    try{
      let text;
      await residencyChain;combined.throwIfAborted();
      if(selected.keepLoaded&&selected.provider==='localonnx'&&local.residency().state!=='ready')await local.setKeepLoaded(true,{model:selected.model});
      if(selected.keepLoaded&&selected.provider==='localpython'&&python.setKeepLoaded)await python.setKeepLoaded(true,{model:selected.model});
      if(selected.provider==='localonnx')text=await local.transcribe(data,combined,selected.model);
      else if(selected.provider==='localpython')text=await python.transcribe({model:selected.model,wav:data.bytes,signal:combined});
      else{
        const base=safeBase(ollamaBase);
        if(!await capability(base,selected.model,combined))throw fail('Selected model does not advertise audio capability');
        combined.throwIfAborted();
        const form=new FormData();form.append('model',selected.model);form.append('file',new Blob([data.bytes],{type:'audio/wav'}),'dictation.wav');form.append('response_format','json');
        const result=await request(base,'/v1/audio/transcriptions',{method:'POST',body:form,signal:combined,timeout:180000});
        if(typeof result.text!=='string')throw fail('Ollama did not return transcription text',502);
        text=result.text.trim();
      }
      combined.throwIfAborted();
      return {text,provider:selected.provider,model:selected.model};
    }finally{if(active===controller)active=null;}
  },
  async close(){closed=true;residencyRevision++;active?.abort();await Promise.allSettled([local.close(),python.close(),residencyChain]);}
 };
}
