import {createChatCompletions,providerError as fail} from '../chat-completions.js';
import {createNativeSTS,nativeSTSEndpoint} from './native-sts.js';
import path from 'node:path';

// Model-level qualification is deliberately narrower than generic STS.
// LFM3 Audio 2B is the first model with a verified native speech tool round.
// Other audio models can be catalogued for LiveTalk but are not automatically
// granted Agent tool capabilities by a name or the presence of audio alone.
export const nativeAgentQualified=m=>!!m?.audioInput&&!!m?.audioOutput&&m.available===true&&/^LFM3-Audio-2B(?:-[A-Za-z0-9_.-]+)?(?:\.gguf)?$/i.test(path.win32.basename(m.id||''));
export function createNativeAgentProvider({readSettings,nativeSTS=createNativeSTS(),fetchImpl=fetch}={}){
 if(typeof readSettings!=='function')throw TypeError('Native Agent needs local model settings');
 const selected=()=>{const s=readSettings()||{};return {model:s.stsModel||'',endpoint:nativeSTSEndpoint(s.stsEndpoint||'http://127.0.0.1:8080')};};
 async function catalog(){const s=selected();if(!s.model)return {models:[],unavailableModels:[]};const result=await nativeSTS.catalog(s.endpoint);
  const matches=(result.models||[]).filter(m=>m.id===s.model);
  return {models:matches.filter(nativeAgentQualified).map(m=>({id:m.id,name:m.label||path.win32.basename(m.id),contextLength:m.context??null,toolsAvailable:true,reasoningAvailable:false,reasoningEfforts:[],visionAvailable:false,nativeAudio:true})),unavailableModels:matches.filter(m=>!nativeAgentQualified(m)).map(m=>({id:m.id,name:m.label||m.id,reason:'Native Agent tool capability is not verified'}))};
 }
 async function modelInfo(model){const s=selected();if(!s.model||model!==s.model)throw fail('Use the selected native STS model for LiveAgent',409);const result=await catalog(),m=result.models.find(x=>x.id===model);if(!m)throw fail('Native STS model is unavailable or Agent tool support is not verified',409);return m;}
 async function chat(options){const s=selected();await modelInfo(options.model);if(selected().endpoint!==s.endpoint||selected().model!==s.model)throw fail('Native Agent model changed before admission',409);
  const client=createChatCompletions({base:s.endpoint,label:'Native audio model',localNoAuth:true,fetchImpl});
  const response_format=options.format&&!(options.tools?.length)?(typeof options.format==='object'?{type:'json_schema',schema:options.format}:{type:'json_object'}):null;
  return client.chat('/v1/chat/completions',options,{extensions:{temperature:0,...(response_format?{response_format}:{})}});
 }
 async function audioSettings(model){const s=selected(),settings={...readSettings(),stsEndpoint:s.endpoint,stsModel:s.model};await modelInfo(model);if(selected().endpoint!==s.endpoint||selected().model!==s.model)throw fail('Native Agent model changed before admission',409);return settings;}
 async function transcribe({model,pcm,signal}){const settings=await audioSettings(model);return nativeSTS.transcribe(settings,pcm,signal);}
 async function speak({model,text,signal,onAudio}){const settings=await audioSettings(model);return nativeSTS.speak(settings,text,{signal,onAudio});}
 return {transcribe,speak,get configured(){return !!(readSettings()?.stsModel);},catalog,modelInfo,chat,reasoningEfforts:async()=>[]};
}
