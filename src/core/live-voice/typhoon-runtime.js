import {nativeSTSEndpoint} from './native-sts.js';
import {setTimeout as delay} from 'node:timers/promises';
const fail=(message,status=502)=>Object.assign(Error(message),{status});
const MODEL_MAX=30*16000*2,OUTPUT_MAX=120*16000*2,KEY=/^[A-Za-z0-9_-]{32,128}$/;
function selected(s){const endpoint=nativeSTSEndpoint(s.typhoonEndpoint||s.stsEndpoint),key=s.typhoonApiKey||s.stsApiKey||'',model=String(s.typhoonModel||s.stsModel||'');if(!KEY.test(key))throw fail('Configure the Typhoon Runtime API key',401);return {endpoint,key,model};}
function validModel(model){if(typeof model!=='string'||!model||model.length>240||/[\x00-\x1f]/.test(model))throw fail('Select an installed Typhoon model',400);return model;}
function wave(pcm){if(!Buffer.isBuffer(pcm)||pcm.length<12800||pcm.length>MODEL_MAX||pcm.length%2)throw fail('Typhoon accepts 0.4–30 seconds of PCM16 16 kHz mono',400);const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm]);}
function pcmFromWav(b){if(!Buffer.isBuffer(b)||b.length<44||b.length>OUTPUT_MAX+4096||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE'||b.readUInt32LE(4)+8!==b.length)throw fail('Invalid Typhoon WAV');
 let fmt=null,pcm=null;for(let p=12;p+8<=b.length;){const kind=b.toString('ascii',p,p+4),len=b.readUInt32LE(p+4),start=p+8;if(start+len>b.length)throw fail('Truncated Typhoon WAV');if(kind==='fmt '&&len>=16)fmt=b.subarray(start,start+len);if(kind==='data')pcm=b.subarray(start,start+len);p=start+len+(len%2);}
 if(!fmt||fmt.readUInt16LE(0)!==1||fmt.readUInt16LE(2)!==1||fmt.readUInt32LE(4)!==16000||fmt.readUInt16LE(14)!==16||!pcm?.length||pcm.length%2||pcm.length>OUTPUT_MAX)throw fail('Unsupported Typhoon WAV encoding');return pcm;
}
const nonempty=(s,label)=>{if(typeof s!=='string'||!s.trim()||s.length>16000)throw fail('Missing or invalid '+label);return s.trim()};
export function createTyphoonRuntime({fetchImpl=fetch,pollMs=750}={}){
 async function request(settings,path,{body,signal,audio=false,timeout=10000}={}){
  const {endpoint,key}=selected(settings);signal?.throwIfAborted();const limit=AbortSignal.timeout(timeout),sig=signal?AbortSignal.any([signal,limit]):limit;
  try{const res=await fetchImpl(endpoint+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+key,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:sig,redirect:'error'});
   if(!res.ok){await res.body?.cancel().catch(()=>{});throw fail('Typhoon Runtime HTTP '+res.status,res.status);}
   return audio?Buffer.from(await res.arrayBuffer()):await res.json();
  }catch(e){signal?.throwIfAborted();if(e.status)throw e;throw fail(limit.aborted?'Typhoon Runtime request timed out':'Typhoon Runtime connection failed');}
 }
 async function catalog(settings){
  try{const c=await request(settings,'/api/models');if(!Array.isArray(c.models))throw fail('Invalid Typhoon model list');
   const models=c.models.filter(m=>m.checkpoint_present===true&&typeof m.id==='string'&&m.native_audio_input===true&&m.native_speech_output===true).map(m=>({id:validModel(m.id),label:m.id,name:m.id,available:true,audioInput:true,audioOutput:true,textInput:m.text_input===true,textOutput:m.text_output===true,nativeAudio:true,streaming:m.streaming===true,toolsAvailable:false,reasoningAvailable:false,reasoningEfforts:[],visionAvailable:false,transcript:'same-model-asr',mode:'native-sts',conversationOnly:true,agentQualified:true}));
   return {id:'typhoon',label:'Typhoon Runtime',endpoint:selected(settings).endpoint,available:models.length>0,models,...(!models.length?{reason:'No installed Typhoon model'}:{})};
  }catch(e){return {id:'typhoon',label:'Typhoon Runtime',available:false,models:[],reason:String(e.message||e).slice(0,160)};}
 }
 const status=(settings,signal)=>request(settings,'/api/status',{signal});
 async function control(settings,action,signal){if(!['load','unload'].includes(action))throw fail('Unsupported Typhoon control',400);return request(settings,'/api/model/'+action,{body:{model:validModel(selected(settings).model)},signal});}
 async function turn(settings,{text='',system='',pcm,speech=false,maxNewTokens=64,signal}){
  const model=validModel(selected(settings).model);if(typeof text!=='string'||typeof system!=='string'||text.length+system.length>16000)throw fail('Typhoon input exceeds 16000 characters',400);
  if(!Number.isInteger(maxNewTokens)||maxNewTokens<1||maxNewTokens>64)throw fail('Typhoon output token limit is 1–64',400);
  signal?.throwIfAborted();let jid=null,complete=false;
  try{
   // Let admission return its ID even if the caller aborts during POST;
   // cancellation can then address exactly that accepted job.
   const job=await request(settings,'/api/turns',{body:{model,text,system,speech,max_new_tokens:maxNewTokens,...(pcm?{audio_wav_base64:wave(pcm).toString('base64')}:{})}});
   if(typeof job.id!=='string'||!(/^[0-9a-f]{32}$/).test(job.id))throw fail('No valid Typhoon turn ID');jid=job.id;
   for(;;){signal?.throwIfAborted();const d=await request(settings,'/api/turns/'+jid,{signal});
    if(d.id!==jid)throw fail('Typhoon returned the wrong turn');
    if(d.status==='complete'){complete=true;const text=nonempty(d.text,'Typhoon response');const usage=Number.isInteger(d.tokens)?{completionTokens:d.tokens}:null;
      let audio=null;if(speech){if(d.audio_url!=='/api/turns/'+jid+'/audio')throw fail('Missing Typhoon audio result');audio=pcmFromWav(await request(settings,d.audio_url,{signal,audio:true}));}
      return {text,audio,usage,tokens:d.tokens,phases:d.phases??null};}
    if(['failed','cancelled','interrupted'].includes(d.status))throw fail('Typhoon turn '+d.status,409);
    if(!['queued','running'].includes(d.status))throw fail('Unknown Typhoon turn state');
    await delay(pollMs,undefined,{signal});
   }
  }catch(e){if(jid&&!complete)try{await request(settings,'/api/turns/'+jid+'/cancel',{body:{},timeout:5000});}catch{}signal?.throwIfAborted();throw e;}
 }
 async function transcribe(settings,pcm,signal){const r=await turn(settings,{pcm,text:'Transcribe this audio verbatim in its spoken language. Do not answer the question.',system:'Return only the exact transcription of the speech.',speech:false,signal});return {text:r.text,usage:r.usage};}
 async function open(settings,{instructions='',signal,onAudio=()=>{}}={}){
  const ctl=new AbortController(),sig=signal?AbortSignal.any([signal,ctl.signal]):ctl.signal;let buffers=[],length=0,finalized=false;
  return {async push(pcm){sig.throwIfAborted();if(finalized||!Buffer.isBuffer(pcm)||pcm.length%2||!pcm.length||length+pcm.length>MODEL_MAX)throw fail('Typhoon native turn exceeds 30 seconds',400);buffers.push(Buffer.from(pcm));length+=pcm.length;return {};},
   async finalize(){if(finalized)throw fail('Typhoon turn already finalized');finalized=true;const pcm=Buffer.concat(buffers,length);buffers=[];sig.throwIfAborted();
    const response=await turn(settings,{pcm,text:'Answer the spoken request in its language. Be concise.',system:String(instructions).slice(0,15000),speech:true,signal:sig});
    for(let p=0;p<response.audio.length;p+=16000){sig.throwIfAborted();onAudio(response.audio.subarray(p,p+16000),16000);}
    const t=await transcribe(settings,pcm,sig);return {userText:t.text,assistantText:response.text,transcriptSource:'same-model-asr',nativeResponseCount:1,audioBytes:response.audio.length,sampleRate:16000,usage:response.usage,transcriptUsage:t.usage,phaseMetrics:response.phases};},
   async cancel(){ctl.abort(fail('Typhoon native turn interrupted',409));buffers=[];}
  };
 }
 async function chat(settings,options){if(options.tools?.length)throw fail('Typhoon tool calling is not verified',400);if(options.format)throw fail('Typhoon structured output is not verified',400);
  const messages=options.messages||[],last=messages.at(-1);if(last?.role!=='user')throw fail('Typhoon text chat requires a user message',400);
  const system=messages.slice(0,-1).map(m=>m.role+': '+String(m.content||'')).join('\n');
  const r=await turn({...settings,typhoonModel:options.model||selected(settings).model},{text:String(last.content||''),system,speech:false,maxNewTokens:Number.isInteger(options.numPredict)&&options.numPredict>0?Math.min(64,options.numPredict):64,signal:options.signal});
  options.onUsage?.(r.usage??{});if(r.tokens<64)options.onFinish?.('stop');if(options.returnMessage)return {role:'assistant',content:r.text,tool_calls:[]};options.onToken?.(r.text);return r.text;
 }
 return {catalog,status,control,open,transcribe,chat};
}

export function createTyphoonProvider({readSettings,runtime=createTyphoonRuntime()}={}){
 const config=()=>readSettings?.()??{};
 async function catalog(){const result=await runtime.catalog(config());if(!result.available&&result.reason!=='No installed Typhoon model')throw fail(result.reason||'Typhoon unavailable',503);
  return {models:result.models.map(m=>({id:m.id,name:m.label,toolsAvailable:false,reasoningAvailable:false,reasoningEfforts:[],visionAvailable:false,nativeAudio:true,conversationOnly:true,contextLength:null})),unavailableModels:[]};}
 async function modelInfo(model){const info=(await catalog()).models.find(m=>m.id===model);if(!info)throw fail('Typhoon model not installed or unavailable',409);return info;}
 return {get configured(){return KEY.test(config().typhoonApiKey||'');},catalog,modelInfo,reasoningEfforts:async()=>[],async chat(options){await modelInfo(options.model);return runtime.chat(config(),options);}};
}
