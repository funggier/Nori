import {validateImageRequest,readImageJson,singleImageResult,parseImageResult,providerImageUsage} from './provider-images.js';
import {randomUUID} from 'node:crypto';
import {createChatCompletions,providerError as fail} from './chat-completions.js';
import {chatResponses} from './responses.js';
import {defaultReasoningEffort,supportedReasoningEfforts,validateReasoningEffort} from './reasoning-effort.js';

const base='https://opencode.ai';
const tiers=[
  {id:'console',namespace:'opencode',label:'Console',path:'/inference/openai/v1'},
  {id:'go',namespace:'opencode-go',label:'Go',path:'/inference/go/openai/v1'}
];
const protocolPaths={'chat-completions':'chat/completions',responses:'responses'};
const statusMessages={
  400:'ตรวจสอบโมเดลและตัวเลือกของ OpenCode',
  401:'ตรวจสอบ API key ของ OpenCode ใน Settings',
  402:'เครดิตหรือวงเงิน OpenCode ไม่เพียงพอ',
  403:'บัญชี OpenCode ไม่อนุญาตโมเดลนี้ หรือคีย์ไม่มีสิทธิ์ที่จำเป็น',
  404:'ไม่พบโมเดลในแผน OpenCode ที่เลือก',
  429:'OpenCode จำกัดอัตราหรือปริมาณการใช้งาน กรุณาลองใหม่ภายหลัง'
};

function canChat(model){
  if(model?.type!=='chat'||typeof model.id!=='string'||!/^[\w.-]+(?:\/[\w.:-]+)*$/.test(model.id)||
     model.id.length>170)return false;
  const {input,output}=model.modalities||{};
  return (!Array.isArray(input)||input.includes('text'))&&(!Array.isArray(output)||output.includes('text'));
}

const freeModelReason='โมเดลฟรีนี้ใช้ได้ผ่านแอป OpenCode';

function consoleFreeModel(model){
  const {input,output}=model.cost?.text||{};
  const zero=price=>price===0||price==='0';
  return /(?:[:.-]free)$/i.test(model.id)||(zero(input?.price)&&zero(output?.price));
}

function chatRecord(id,label,model,route,protocol='chat-completions',reasoningChannel=null,capabilities=model.capabilities){
  const reasoning=capabilities?.reasoning;
  const reasoningEfforts=reasoningChannel&&reasoning?.supported===true
    ?supportedReasoningEfforts(reasoning.effort):[];
  return {id,slug:model.id,route,protocol,
    name:label+' · '+(typeof model.name==='string'&&model.name?model.name.slice(0,180):model.id),
    contextLength:Number.isInteger(model.limit?.context)&&model.limit.context>=1024?model.limit.context:null,
    toolsAvailable:model.capabilities?.tools?.supported??null,
    reasoningAvailable:reasoningEfforts.length>0,
    reasoningEfforts,reasoningChannel};
}

function nativeBuiltinChannel(tier,model){
  // The normal tier adapter still uses the translated Chat Completions route.
  // Only an explicit effort uses the native protocol advertised by this tier.
  for(const [protocol,suffix] of Object.entries(protocolPaths)){
    const advertised=model.api?.[protocol]?.base_url;
    if(advertised===base+tier.path||advertised===base+tier.path+'/')
      return {protocol,route:tier.path+'/'+suffix};
  }
  return null;
}

function fromCatalog(tier,models,workspaceModels){
  const workspaceById=new Map(Object.values(workspaceModels||{}).map(model=>[model?.id,model]));
  return Object.values(models||{}).filter(model=>canChat(model)&&
    (tier.id==='go'||!consoleFreeModel(model))).map(model=>{
    const metadata=workspaceById.get(model.id)||model;
    return chatRecord(tier.id+'/'+model.id,tier.label,model,tier.path+'/chat/completions',
      'chat-completions',nativeBuiltinChannel(tier,metadata),metadata.capabilities);
  });
}

function freeConsoleCatalog(...sources){
  const entries=sources.flatMap(source=>Object.values(source||{}))
    .filter(model=>canChat(model)&&consoleFreeModel(model));
  return [...new Map(entries.map(model=>['console/'+model.id,{
    id:'console/'+model.id,
    name:typeof model.name==='string'&&model.name?model.name.slice(0,180):model.id,
    reason:freeModelReason
  }])).values()];
}

function workspaceRoute(value,suffix){
  let url;
  try{url=new URL(value);}catch{return null;}
  if(url.origin!==base||url.username||url.password||url.search||url.hash||
    !/^\/inference\/custom\/conn_[a-zA-Z0-9_-]+\/?$/.test(url.pathname))return null;
  return url.pathname.replace(/\/$/,'')+'/'+suffix;
}

function workspaceCatalog(namespace,provider){
  if(!/^[\w.-]{1,40}$/.test(namespace))return [];
  const label='Workspace · '+(namespace==='openai'?'OpenAI':namespace.replace(/^console-/,''));
  const result=[];
  for(const model of Object.values(provider?.models||{})){
    if(!canChat(model))continue;
    const id='connected/'+namespace+'/'+model.id;
    if(id.length>189)continue;
    const preference=[model.recommended_api,'chat-completions','responses'];
    for(const protocol of new Set(preference)){
      if(!Object.hasOwn(protocolPaths,protocol))continue;
      const route=workspaceRoute(model.api?.[protocol]?.base_url,protocolPaths[protocol]);
      if(!route)continue;
      result.push(chatRecord(id,label,model,route,protocol,{protocol,route}));
      break;
    }
  }
  return result;
}

// Console's documented native routes. A model must be returned by the
// authenticated catalog and use one of these explicit image API families.
// Go is not a billing path for image generation.
function imageProtocol(model){
  const id=model?.id;
  if(typeof id!=='string'||!/^[\w.-]{1,170}$/.test(id)||!['image','image-generation'].includes(model.type)&&!model.modalities?.output?.includes('image'))return null;
  if(Array.isArray(model.modalities?.input)&&!model.modalities.input.includes('text'))return null;
  const known={
    'gpt-image-2.5-sunburst':'openai',
    'gemini-nano-banana-2.1':'google','gemini-nano-banana-3':'google',
    'grok-imagine-image-2.0':'xai','minimax-h3-image':'minimax','seedream-5.5':'openrouter'
  };
  return Object.hasOwn(known,id)?known[id]:null;
}
export function createOpenCode({apiKey,fetchImpl}={}){
  const {configured,request,chat}=createChatCompletions({base,label:'OpenCode',apiKey,fetchImpl,statusMessages});
  let cached=null,expiresAt=0;

  async function catalog({signal,refresh=false}={}){
    if(cached&&Date.now()<expiresAt&&!refresh)return cached;
    const [payload,inference]=await Promise.all([
      request('/console/api/v1/models',{signal}),
      request('/inference/v1/models',{signal}).catch(error=>({failure:error}))
    ]);
    signal?.throwIfAborted();
    if(!payload||typeof payload!=='object'||Array.isArray(payload))
      throw fail('OpenCode ส่งรายการโมเดลไม่ถูกต้อง');
    // Use the authenticated inference catalog for pay-as-you-go availability.
    const [consoleTier,goTier]=tiers;
    const hasInferenceCatalog=Array.isArray(inference?.data);
    const denied=[401,403].includes(inference?.failure?.status);
    const workspaceConsole=payload[consoleTier.namespace]?.models;
    const consoleModels=hasInferenceCatalog?inference.data:denied?[]:workspaceConsole;
    const builtin=new Set(tiers.map(tier=>tier.namespace));
    const entries=[
      ...fromCatalog(consoleTier,consoleModels,workspaceConsole),
      ...fromCatalog(goTier,payload[goTier.namespace]?.models),
      ...Object.entries(payload).filter(([id])=>!builtin.has(id)).flatMap(([id,provider])=>workspaceCatalog(id,provider))
    ];
    const unavailableModels=freeConsoleCatalog(workspaceConsole,consoleModels);
    const unavailableIds=new Set(unavailableModels.map(model=>model.id));
    cached={models:[...new Map(entries.filter(model=>!unavailableIds.has(model.id)).map(model=>[model.id,model])).values()],
      unavailableModels};
    expiresAt=Date.now()+(hasInferenceCatalog?60000:5000);
    return cached;
  }

  async function modelInfo(id,options){
    const {models,unavailableModels}=await catalog(options);
    const selected=models.find(model=>model.id===id);
    if(unavailableModels.some(model=>model.id===id))throw fail(freeModelReason,403);
    if(!selected)throw fail('โมเดลนี้ไม่อยู่ในรายการ OpenCode ของบัญชี',404);
    return selected;
  }

  let imageCatalog=null,imageExpires=0;
  async function imageModels({signal,refresh=false}={}){
    if(imageCatalog&&Date.now()<imageExpires&&!refresh)return imageCatalog.map(({slug,family,...m})=>m);
    const payload=await request('/inference/v1/models',{signal});
    if(!Array.isArray(payload?.data))throw fail('Invalid OpenCode Console image model catalog',502);
    imageCatalog=payload.data.flatMap(model=>{
      const family=imageProtocol(model);return family?[{id:'console/'+model.id,slug:model.id,family,
        name:typeof model.name==='string'?model.name.slice(0,200):model.id,capability:'image-generation',billing:'console-balance'}]:[];
    });
    imageExpires=Date.now()+60000;return imageCatalog.map(({slug,family,...m})=>m);
  }
  async function generateImage({model,prompt,signal,onDispatch}={}){
    const input=validateImageRequest({prompt});
    await imageModels({signal});
    const selected=imageCatalog.find(m=>m.id===model);
    if(!selected)throw fail('Select a supported OpenCode Console image model',400);
    const {family,slug}=selected;
    const route=family==='google'?'/inference/google/v1beta/models/'+slug+':generateContent':
      family==='openrouter'?'/inference/openrouter/api/v1/images':'/inference/'+family+'/v1/images/generations';
    const body=family==='google'?{contents:[{role:'user',parts:[{text:input.prompt}]}],generationConfig:{responseModalities:['IMAGE']}}:
      {model:slug,prompt:input.prompt,...(['openai','minimax'].includes(family)?{response_format:'b64_json'}:{})};
    const payload=await request(route,{body,signal,timeoutMs:300000,onRequest:onDispatch},readImageJson);
    if(family==='google'){
      const parts=(payload?.candidates??[]).flatMap(c=>c.content?.parts??[]).filter(p=>p.inlineData);
      if(parts.length!==1)throw fail('OpenCode Gemini did not return exactly one inline image',502);
      return {...parseImageResult(parts[0].inlineData.data,{mime:parts[0].inlineData.mimeType}),usage:providerImageUsage(payload.usageMetadata)};
    }
    return singleImageResult(payload);
  }
  return {base,configured,catalog,models:async options=>(await catalog(options)).models,modelInfo,imageModels,generateImage,async chat(options){
    const {model,sessionId,signal,tools}=options;
    const selected=await modelInfo(model,{signal});
    if(tools?.length&&selected.toolsAvailable===false)throw fail('โมเดล OpenCode นี้ไม่รองรับ Tools',400);
    const effort=validateReasoningEffort(options.reasoningEffort,{think:options.think,supported:selected.reasoningEfforts});
    // Go requires a session header. Only use Nori session UUIDs in the header.
    const id=typeof sessionId==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(sessionId)?
      sessionId:randomUUID();
    const headers={'x-opencode-session':'ses_'+id.replaceAll('-','')};
    const input={...options,model:selected.slug};
    const explicit=effort!==defaultReasoningEffort;
    const {protocol,route}=explicit?selected.reasoningChannel:selected;
    return protocol==='responses'?chatResponses(request,route,input,headers):
      chat(route,input,{headers,...(explicit?{extensions:{reasoning_effort:effort}}:{})});
  }};
}
