import http from 'node:http';
import https from 'node:https';
import {configuredTimeoutMs} from './timeouts.js';
import {defaultReasoningEffort,supportedReasoningEfforts,validateReasoningEffort} from './reasoning-effort.js';

const limitError = (message, status = 502) => Object.assign(new Error(message), { status });
export const ollamaToolCallXmlError='OLLAMA_TOOL_CALL_XML';
const invalidToolCallXml=/^XML syntax error on line \d+: element <(?:function|parameter)> closed by <\/(?:function|parameter)>/i;

function chatResponseError(message,detail){
 const error=limitError(message);
 if(typeof detail==='string'&&invalidToolCallXml.test(detail.trim()))error.code=ollamaToolCallXmlError;
 return error;
}

export function createOllama(url = process.env.NORI_OLLAMA_URL || 'http://127.0.0.1:11434') {
  const base = url.replace(/\/$/, '');
  const endpoint = suffix => base + suffix;
  const thinkingByModel=new Map();
  const modelInfoByName=new Map();
  async function modelInfo(model,{signal,refresh=false}={}){
    signal?.throwIfAborted();
    if(typeof model!=='string'||!model)return null;
    const cached=modelInfoByName.get(model);
    if(!refresh&&cached?.expires>Date.now())return cached.value;
    try{
      const response=await request('/api/show',{model},6000,signal);
      const details=await response.json();
      const advertised=Array.isArray(details?.capabilities)?details.capabilities:null;
      const value={id:model,name:model,
        toolsAvailable:advertised?advertised.includes('tools'):null,
        visionAvailable:advertised?advertised.includes('vision'):null,
        capabilities:advertised?advertised.filter(item=>['completion','tools','vision','thinking','embedding'].includes(item)):null,
        reasoningEfforts:supportedReasoningEfforts(details?.thinking?.values)};
      modelInfoByName.set(model,{value,expires:Date.now()+60000});
      return value;
    }catch(error){
      signal?.throwIfAborted();
      return {id:model,name:model,toolsAvailable:null,visionAvailable:null,capabilities:null,reasoningEfforts:[]};
    }
  }
  async function request(path, body, timeout = 45000, signal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(endpoint(path), { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
      if (!res.ok) { const err = await res.text(); throw limitError('Ollama HTTP ' + res.status + ': ' + err.slice(0, 300)); }
      return res;
    } catch (e) {
      if (e.status) throw e;
      throw limitError('Cannot reach Ollama at ' + base + ': ' + e.message, 503);
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  }
  async function reasoningEfforts(model,{signal,refresh=false}={}){
    signal?.throwIfAborted();
    if(typeof model!=='string'||!model)return [];
    const cached=thinkingByModel.get(model);
    if(!refresh&&cached?.expires>Date.now())return cached.levels;
    const response=await request('/api/show',{model},6000,signal);
    const details=await response.json();
    // Named controls are explicit in /api/show. Boolean-only or unknown
    // models continue to use the existing Think switch and provider default.
    const levels=supportedReasoningEfforts(details?.thinking?.values);
    thinkingByModel.set(model,{levels,expires:Date.now()+60000});
    return levels;
  }
  return {
    base,
    modelInfo,
    reasoningEfforts,
    async models({refresh=false}={}) {
      if(refresh){thinkingByModel.clear();modelInfoByName.clear();}
      const res = await request('/api/tags', null, 6000);
      const out = await res.json();
      return (out.models || []).map(m => ({ id: m.name, name: m.name, size: m.size ?? null, details: m.details || {} }));
    },
    async visionAvailable(model,signal){
      const info=await modelInfo(model,{signal});
      return info?.visionAvailable??null;
    },
    // Runtime-resolved window of the *currently loaded* model. Unlike a model
    // card's advertised max context, /api/ps reports the actual allocation.
    async activeContextWindow(model) {
      if(typeof model!=='string'||!model)return null;
      try{
        const res=await request('/api/ps',null,6000);
        const payload=await res.json();
        const match=(payload.models||[]).find(m=>m.name===model||m.model===model);
        const length=match?.context_length;
        return Number.isInteger(length)&&length>=1024&&length<=1048576?length:null;
      }catch{return null;}
    },
    async chat({model,messages,onToken,onThinking,onUsage,onRequest,onProgress,onFinish,signal,stream=true,think,reasoningEffort,numPredict,numCtx,tools,returnMessage=false,streamToolRounds=false,format}){
      if(!model)throw limitError('Select an Ollama model',400);
      const effort=validateReasoningEffort(reasoningEffort,{think});
      if(effort!==defaultReasoningEffort){
        validateReasoningEffort(effort,{supported:await reasoningEfforts(model,{signal})});
        think=effort;
      }
      const streaming=returnMessage?streamToolRounds:stream;
      const rawThreads=String(process.env.NORI_OLLAMA_NUM_THREAD??'').trim();
      const numThread=rawThreads===''?0:Number(rawThreads);
      if(!Number.isSafeInteger(numThread)||numThread<0||rawThreads&&!/^\d+$/.test(rawThreads))throw limitError('NORI_OLLAMA_NUM_THREAD must be a non-negative integer (0 or unset = Ollama default)',400);
      const body={model,messages,stream:streaming,...(format?{format}:{}),...(Array.isArray(tools)?{tools}:{}),
        ...(typeof think==='boolean'||effort!==defaultReasoningEffort?{think}:{}),options:{
          ...(Number.isInteger(numPredict)&&numPredict>0?{num_predict:numPredict}:{}),
          ...(Number.isInteger(numCtx)&&numCtx>=1024?{num_ctx:numCtx}:{}),
          ...(numThread>0?{num_thread:numThread}:{})
        }};
      const timeout=configuredTimeoutMs(process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS);
      const response=await openChat(endpoint('/api/chat'),body,timeout,signal,onRequest);
      try{
        if(response.statusCode<200||response.statusCode>=300){
          let error='';
          for await(const chunk of response){
            error+=chunk;
            if(error.length>=500)break;
          }
          let detail=error;
          try{detail=JSON.parse(error)?.error;}catch{/* Some providers return a plain error body. */}
          throw chatResponseError('Ollama HTTP '+response.statusCode+': '+error.slice(0,500),detail);
        }
        if(!streaming){
          let raw='';
          response.setEncoding('utf8');
          for await(const chunk of response)raw+=chunk;
          const data=parseChat(raw);
          const message=data.message||{};
          reportUsage(data,onUsage);
          if(typeof data.done_reason==='string')onFinish?.(data.done_reason);
          if(returnMessage)return data.done_reason==='length'?{...assistantMessage(message),tool_calls:[],finishReason:'length'}:assistantMessage(message);
          if(typeof message.thinking==='string'&&message.thinking)onThinking?.(message.thinking);
          return message.content||'';
        }
        return await readChatStream(response,{onToken,onThinking,onUsage,onProgress,onFinish,returnMessage});
      }catch(error){
        throw chatError(error,signal);
      }finally{response.destroy();}
    }
  };
}

function chatError(error,signal){
 if(signal?.aborted)return signal.reason??error;
 if(error.status)return error;
 const code=error.code??error.cause?.code;
 return Object.assign(limitError('Ollama connection '+(code||'failed')+': '+error.message,503),{code,cause:error});
}

// Chat honors the configured idle timeout (zero = no Nori timer), including
// model load and prompt evaluation. Native transport errors and Stop remain.
async function openChat(address,body,timeout,signal,onRequest){
 signal?.throwIfAborted();
 const url=new URL(address);
 const transport=url.protocol==='http:'?http:url.protocol==='https:'?https:null;
 if(!transport)throw limitError('Ollama URL must use HTTP or HTTPS',400);
 const payload=JSON.stringify(body);
 try{
  return await new Promise((resolve,reject)=>{
   onRequest?.();
   const request=transport.request(url,{method:'POST',signal,headers:{
    'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),'Accept-Encoding':'identity'
   }},resolve);
   let timer;
   if(timeout>0){
    timer=setTimeout(()=>request.destroy(idleTimeout(timeout)),timeout);
    timer.unref?.();
   }else{
    // Explicitly clear any inherited socket timeout when reusing a connection.
    request.setTimeout(0);
   }
   request.on('response',response=>{
    clearTimeout(timer);
    if(timeout>0)response.setTimeout(timeout,()=>response.destroy(idleTimeout(timeout)));
    else response.setTimeout(0);
   });
   request.on('error',error=>{clearTimeout(timer);reject(error);});
   request.end(payload);
  });
 }catch(error){throw chatError(error,signal);}
}
function idleTimeout(timeout){
 return Object.assign(limitError('Ollama ส่งข้อมูลไม่ทันภายใน '+Math.ceil(timeout/1000)+' วินาที (OLLAMA_IDLE_TIMEOUT)',504),
  {code:'OLLAMA_IDLE_TIMEOUT'});
}
function parseChat(line){
 let item;
 try{item=JSON.parse(line);}
 catch{throw limitError('Malformed Ollama chat response');}
 if(!item||typeof item!=='object'||Array.isArray(item))throw limitError('Malformed Ollama chat response');
 if(item.error)throw chatResponseError('Ollama: '+String(item.error).slice(0,500),item.error);
 return item;
}
function reportUsage(data,onUsage){
 if(Number.isInteger(data.prompt_eval_count)&&data.prompt_eval_count>=0&&Number.isInteger(data.eval_count)&&data.eval_count>=0){
  const providerTimingMs={};
  for(const [source,target] of [['prompt_eval_duration','promptEvalMs'],['eval_duration','generationMs'],['load_duration','loadMs'],['total_duration','totalMs']])
   if(Number.isSafeInteger(data[source])&&data[source]>=0)providerTimingMs[target]=data[source]/1e6;
  onUsage?.({promptTokens:data.prompt_eval_count,completionTokens:data.eval_count,
   ...(Object.keys(providerTimingMs).length?{providerTimingMs}:{})});
 }
}
function assistantMessage(message){
 return {role:'assistant',content:message.content||'',thinking:message.thinking||'',
  tool_calls:Array.isArray(message.tool_calls)?message.tool_calls:[]};
}
async function readChatStream(response,{onToken,onThinking,onUsage,onProgress,onFinish,returnMessage}){
 const message=assistantMessage({});
 let pending='',done=false;
 const accept=line=>{
  if(!line.trim())return;
  const item=parseChat(line);
  if(done)throw limitError('Ollama sent data after the completion event');
  const data=item.message||{};
  if(typeof data.thinking==='string'&&data.thinking){
   if(returnMessage)message.thinking+=data.thinking;
   onThinking?.(data.thinking);
  }
  if(typeof data.content==='string'&&data.content){
   message.content+=data.content;
   if(!returnMessage)onToken?.(data.content);
   else onProgress?.(data.content);
  }
  if(returnMessage&&Array.isArray(data.tool_calls)){message.tool_calls.push(...data.tool_calls);onProgress?.(JSON.stringify(data.tool_calls));}
  if(item.done===true){done=true;if(item.done_reason==='length'){message.finishReason='length';message.tool_calls=[];}reportUsage(item,onUsage);if(typeof item.done_reason==='string')onFinish?.(item.done_reason);}
 };
 response.setEncoding('utf8');
 for await(const chunk of response){
  pending+=chunk;
  let newline;
  while((newline=pending.indexOf('\n'))!==-1){
   accept(pending.slice(0,newline));
   pending=pending.slice(newline+1);
  }
 }
 if(pending.trim())accept(pending);
 if(!done)throw limitError('Ollama stream ended without a completion event');
 return returnMessage?message:message.content;
}
