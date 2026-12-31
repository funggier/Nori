import {providerError,readServerEvents} from './chat-completions.js';
import {validateImageRequest,parseImageResult,providerImageUsage,maxImageBytes} from './provider-images.js';
import {chatGPTResource} from './chatgpt-auth.js';
import {chatResponses} from './responses.js';
import {supportedReasoningEfforts,validateReasoningEffort} from './reasoning-effort.js';

const knownErrors={
  subscription_sharing_user_not_eligible:[403,'บัญชีหรือ Workspace นี้ยังใช้แพ็กเกจ ChatGPT กับ Nori ไม่ได้'],
  subscription_sharing_usage_limit_exceeded:[429,'ถึงขีดจำกัดการใช้แพ็กเกจ ChatGPT ตรวจโควตาที่ Manage usage'],
  subscription_sharing_usage_unavailable:[503,'ตรวจโควตา ChatGPT ไม่สำเร็จ กรุณาลองอีกครั้งภายหลัง'],
  subscription_sharing_unsupported_capability:[400,'โมเดล ChatGPT ไม่รองรับข้อมูลหรือความสามารถที่ส่งไป'],
  subscription_sharing_invalid_user:[401,'ตรวจสอบบัญชี ChatGPT ที่เชื่อมไว้ใน Settings'],
  chatpass_v2_scope_not_authorized:[403,'ตรวจสิทธิ์ใช้แพ็กเกจ ChatGPT ใน Settings']
};
const messagesByStatus={
  401:'ตรวจสอบการเชื่อมบัญชี ChatGPT ใน Settings',
  403:'บัญชีหรือสิทธิ์ปัจจุบันยังใช้ ChatGPT สำหรับคำขอนี้ไม่ได้',
  429:'ถึงขีดจำกัดการใช้แพ็กเกจ ChatGPT ตรวจโควตาที่ Manage usage'
};

function chatGPTError(status,detail,requestId){
  const match=typeof detail?.code==='string'&&Object.hasOwn(knownErrors,detail.code)?knownErrors[detail.code]:null;
  const [http,message]=match||[status,messagesByStatus[status]||'ChatGPT ส่งคำตอบไม่สำเร็จ (HTTP '+status+')'];
  const reference=/^[A-Za-z0-9_-]{1,120}$/.test(requestId||'')?' · '+requestId:'';
  return Object.assign(providerError(message+reference,http),{providerCode:match?detail.code:null});
}

function modelEntry(item){
  if(item?.visibility!=='list'||typeof item.slug!=='string'||
    item.slug.length<1||item.slug.length>190||/[\s\x00-\x1f\x7f]/.test(item.slug))return null;
  const levels=Array.isArray(item.supported_reasoning_levels)
    ?item.supported_reasoning_levels.map(level=>level?.effort):[];
  return {id:item.slug,name:typeof item.display_name==='string'&&item.display_name.trim()
    ?item.display_name.slice(0,200):item.slug,
    contextLength:Number.isInteger(item.context_window)&&item.context_window>=1024?item.context_window:null,
    toolsAvailable:typeof item.supports_tools==='boolean'?item.supports_tools:null,
    reasoningAvailable:typeof item.supports_reasoning==='boolean'?item.supports_reasoning:null,
    reasoningEfforts:item.supports_reasoning===false?[]:supportedReasoningEfforts(levels),
    visionAvailable:Array.isArray(item.input_modalities)?item.input_modalities.includes('image'):true,
    ...(typeof item.supports_image_generation==='boolean'?{imageGeneration:item.supports_image_generation}:{}),
  };
}

// The public Responses image tool's documented mainline models. ChatGPT plan
// sharing entitlement is separate: an account-listed candidate without an
// explicit capability remains unverified, and errors are never bypassed.
const documentedImageToolModels=new Set(['chat-latest','gpt-5.2','gpt-5.2-pro','gpt-5.4','gpt-5.4-mini','gpt-5.4-pro','gpt-5.5','gpt-5.5-pro','gpt-5.6-cyber','gpt-5.6-luna','gpt-5.6-sol','gpt-5.6-terra','gpt-6-astra','gpt-6-cyber','gpt-6-luna','gpt-6-sol','gpt-6.1-sol','gpt-6.1-terra','gpt-6.2-astra','gpt-6.2-sol','gpt-6.3-astra']);
function imageCapability(model){
 return model.imageGeneration===false?null:model.imageGeneration===true?'advertised':documentedImageToolModels.has(model.id)?'unverified':null;
}
export function createChatGPT({auth,fetchImpl=fetch}){
  let catalog=null;
  const imageRejections=new Map();
  const imageRejectionKey=(profileId,model)=>JSON.stringify([profileId,model]);
  const imageRejection=(profileId,model)=>{
    const key=imageRejectionKey(profileId,model),expiry=imageRejections.get(key);
    if(expiry&&expiry>Date.now())return true;
    if(expiry)imageRejections.delete(key);
    return false;
  };
  const imageRejectionReason='The ChatGPT plan rejected the native image-generation capability for this model/account; no image was returned. Refresh the live catalog later to re-evaluate.';
  async function request(route,{credentials,body,signal,timeoutMs=10000,onRequest},
    read=response=>response.json()){
    signal?.throwIfAborted();
    const timeout=AbortSignal.timeout(timeoutMs);
    const combined=signal?AbortSignal.any([signal,timeout]):timeout;
    try{
      onRequest?.();
      const response=await fetchImpl(chatGPTResource+route,{
        method:body?'POST':'GET',redirect:'error',signal:combined,
        headers:{Authorization:'Bearer '+credentials.access,
          Accept:body?'text/event-stream':'application/json',...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      if(!response.ok){
        const problem=await response.json().catch(()=>null);
        throw chatGPTError(response.status,problem?.error,response.headers.get('x-request-id'));
      }
      return await read(response);
    }catch(error){
      signal?.throwIfAborted();
      if(timeout.aborted)throw providerError('หมดเวลารอคำตอบจาก ChatGPT',504);
      if(error.status)throw error;
      throw providerError('เชื่อมต่อ ChatGPT หรืออ่านคำตอบไม่ได้');
    }
  }
  async function list(credentials,{signal,refresh=false}={}){
    if(!refresh&&catalog?.profileId===credentials.profileId&&catalog.access===credentials.access&&
      catalog.expires>Date.now())return catalog.models;
    const payload=await request('/models',{credentials,signal});
    if(!Array.isArray(payload?.models))throw providerError('ChatGPT ส่งรายการโมเดลไม่ถูกต้อง');
    const entries=payload.models.map(modelEntry).filter(Boolean);
    const models=[...new Map(entries.map(model=>[model.id,model])).values()];
    catalog={profileId:credentials.profileId,access:credentials.access,expires:Date.now()+60000,models};
    return models;
  }
  async function selected(id,credentials,options){
    const entry=(await list(credentials,options)).find(model=>model.id===id);
    if(!entry)throw providerError('ไม่พบโมเดลในบัญชี ChatGPT ที่เลือก กรุณารีเฟรชรายชื่อโมเดล',404);
    return entry;
  }
  return {
    get configured(){return auth.visible().sharing;},
    async models(options){return list(await auth.credentials(),options);},
    async modelInfo(id,options){return selected(id,await auth.credentials(options?.chatGPTProfileId),options);},
    async imageModels({signal,refresh=false,chatGPTProfileId}={}){
      if(typeof chatGPTProfileId!=='string')throw providerError('Select an authorized ChatGPT account for image generation',403);
      const credentials=await auth.credentials(chatGPTProfileId);
      if(refresh)imageRejections.clear();
      return (await list(credentials,{signal,refresh})).flatMap(model=>{
        if(imageRejection(credentials.profileId,model.id))return [{id:model.id,name:model.name,capability:'unsupported',billing:'chatgpt-plan',reason:imageRejectionReason}];
        const capability=imageCapability(model);
        return capability?[{id:model.id,name:model.name,capability,billing:'chatgpt-plan'}]:[];
      });
    },
    async generateImage({model,prompt,signal,chatGPTProfileId,onDispatch}={}){
      const input=validateImageRequest({prompt});
      if(typeof chatGPTProfileId!=='string')throw providerError('Select an authorized ChatGPT account for image generation',403);
      const credentials=await auth.credentials(chatGPTProfileId);
      const selectedModel=await selected(model,credentials,{signal});
      if(!imageCapability(selectedModel))throw providerError('Select an available ChatGPT image model',400);
      if(imageRejection(credentials.profileId,model))throw Object.assign(providerError(imageRejectionReason,400),{providerCode:'subscription_sharing_unsupported_capability'});
      const body={model,input:[{role:'user',content:input.prompt}],store:false,stream:true,
        tools:[{type:'image_generation',action:'generate',output_format:'png'}],tool_choice:{type:'image_generation'}};
      try{return await request('/responses',{credentials,body,signal,timeoutMs:300000,onRequest:onDispatch},async response=>{
        for await(const data of readServerEvents(response,'ChatGPT image',Math.ceil(maxImageBytes/3)*4+1024*1024)){
          if(data==='[DONE]')break;
          let event;try{event=JSON.parse(data);}catch{throw providerError('Invalid ChatGPT image event',502);}
          if(['response.failed','response.incomplete','error'].includes(event.type))
            throw chatGPTError(502,event.response?.error||event.error||event,response.headers.get('x-request-id'));
          if(event.type==='response.completed'){
            const images=(event.response?.output??[]).filter(item=>item.type==='image_generation_call'&&typeof item.result==='string');
            if(event.response?.status!=='completed'||images.length!==1)throw providerError('ChatGPT did not return one completed image',502);
            return {...parseImageResult(images[0].result,{mime:'image/png'}),usage:providerImageUsage(event.response.usage)};
          }
        }
        throw providerError('ChatGPT image stream ended before response.completed',502);
      });}catch(error){
        if(error.status===400&&error.providerCode==='subscription_sharing_unsupported_capability')
          imageRejections.set(imageRejectionKey(credentials.profileId,model),Date.now()+10*60*1000);
        throw error;
      }
    },
    async chat(options){
      options.signal?.throwIfAborted();
      if(typeof options.chatGPTProfileId!=='string')
        throw providerError('การใช้แพ็กเกจ ChatGPT ต้องเริ่มจากคำขอใน Nori ของเจ้าของบัญชี',403);
      const credentials=await auth.credentials(options.chatGPTProfileId);
      const model=await selected(options.model,credentials,{signal:options.signal});
      validateReasoningEffort(options.reasoningEffort,{think:options.think,supported:model.reasoningEfforts});
      return chatResponses((route,requestOptions,read)=>request(route,{...requestOptions,credentials},read),
        '/responses',options,{},{
          label:'ChatGPT',chatGPTPlan:true,
          streamError:(event,response)=>chatGPTError(502,event.response?.error||event.error||event,
            response.headers.get('x-request-id'))
        });
    }
  };
}
