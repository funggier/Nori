import {validateImageRequest,readImageJson,singleImageResult} from './provider-images.js';
import {createChatCompletions,providerError as fail} from './chat-completions.js';
import {defaultReasoningEffort,supportedReasoningEfforts,validateReasoningEffort} from './reasoning-effort.js';

const base = 'https://openrouter.ai/api/v1';
const validModel = id => typeof id === 'string' && id.length <= 187 &&
  /^[\w.-]+(?:\/[\w.:-]+)+$/.test(id);
const statusMessages = {
  400:'ตรวจสอบรุ่นโมเดลและตัวเลือกที่ส่งไป',
  401:'ตรวจสอบ API key ของ OpenRouter ใน Settings',
  402:'เครดิตหรือวงเงิน OpenRouter ไม่เพียงพอ',
  403:'OpenRouter ปฏิเสธสิทธิ์ของคำขอนี้',
  404:'ไม่พบโมเดลหรือช่องทางที่รองรับตัวเลือกนี้',
  429:'OpenRouter จำกัดอัตราคำขอ กรุณาลองใหม่ภายหลัง'
};
const asText = value => typeof value === 'string' ? value : '';

function modelRecord(item) {
  if(!validModel(item?.id))return null;
  const architecture=item.architecture;
  if(architecture?.input_modalities && !architecture.input_modalities.includes('text'))return null;
  if(architecture?.output_modalities && !architecture.output_modalities.includes('text'))return null;
  const parameters=Array.isArray(item.supported_parameters)?item.supported_parameters:null;
  const advertised=item.reasoning?.supported_efforts;
  // An explicitly null list means OpenRouter accepts all gateway effort levels.
  const reasoningEfforts=supportedReasoningEfforts(advertised===null?['low','medium','high','xhigh']:advertised);
  return {id:item.id,name:asText(item.name).slice(0,200)||item.id,
    contextLength:Number.isInteger(item.context_length)&&item.context_length>=1024?item.context_length:null,
    toolsAvailable:parameters?.includes('tools')??null,
    reasoningAvailable:parameters?.includes('reasoning')??null,
    reasoningEfforts,
    parameters:parameters||[]};
}

export function createOpenRouter({apiKey,fetchImpl}={}){
  const {configured,request,chat}=createChatCompletions({base,label:'OpenRouter',apiKey,fetchImpl,statusMessages});
  let catalog=null,expiresAt=0;

  async function models({signal,refresh=false}={}){
    if(catalog&&Date.now()<expiresAt&&!refresh)return [...catalog.values()];
    const [auth,response]=await Promise.all([request('/key',{signal}),request('/models',{signal})]);
    if(!auth?.data||!Array.isArray(response?.data))throw fail('OpenRouter ส่งข้อมูลบัญชีหรือโมเดลไม่ครบ');
    const entries=response.data.map(modelRecord).filter(Boolean);
    catalog=new Map(entries.map(model=>[model.id,model]));
    expiresAt=Date.now()+60000;
    return [...catalog.values()];
  }

  async function modelInfo(id,options){
    if(!validModel(id))throw fail('เลือกโมเดล OpenRouter',400);
    const entries=await models(options);
    const selected=entries.find(model=>model.id===id);
    if(!selected)throw fail('โมเดลนี้ไม่อยู่ในรายการ OpenRouter',404);
    return selected;
  }

  let imageCatalog=null,imageExpires=0;
  async function imageModels({signal,refresh=false}={}){
    if(imageCatalog&&Date.now()<imageExpires&&!refresh)return [...imageCatalog];
    const response=await request('/images/models',{signal});
    if(!Array.isArray(response?.data))throw fail('Invalid OpenRouter image model catalog',502);
    imageCatalog=response.data.filter(m=>validModel(m?.id)&&
      (!Array.isArray(m.architecture?.output_modalities)||m.architecture.output_modalities.includes('image'))&&
      (!Array.isArray(m.architecture?.input_modalities)||m.architecture.input_modalities.includes('text')))
      .map(m=>({id:m.id,name:asText(m.name).slice(0,200)||m.id,capability:'image-generation'}));
    imageExpires=Date.now()+60000;return [...imageCatalog];
  }
  async function generateImage({model,prompt,signal,onDispatch}={}){
    const input=validateImageRequest({prompt});
    if(!(await imageModels({signal})).some(m=>m.id===model))throw fail('Select an available OpenRouter image model',400);
    const payload=await request('/images',{body:{model,prompt:input.prompt,response_format:'b64_json'},signal,timeoutMs:300000,onRequest:onDispatch},readImageJson);
    return singleImageResult(payload);
  }
  return {base,configured,models,modelInfo,imageModels,generateImage,async chat(options){
    const {model,signal,think,tools,format}=options;
    const selected=await modelInfo(model,{signal});
    const hasTools=Array.isArray(tools)&&tools.length>0;
    if(hasTools&&selected.toolsAvailable===false)throw fail('โมเดล OpenRouter นี้ไม่รองรับ Tools',400);
    const extensions={};
    const effort=validateReasoningEffort(options.reasoningEffort,{think,supported:selected.reasoningEfforts});
    if(effort!==defaultReasoningEffort)extensions.reasoning={effort};
    else if(typeof think==='boolean'&&selected.reasoningAvailable)extensions.reasoning={enabled:think};
    if(format&&typeof format==='object'&&selected.parameters.includes('structured_outputs')){
      extensions.response_format={type:'json_schema',json_schema:{name:'nori_response',schema:format}};
    }else if(format&&selected.parameters.includes('response_format')){
      extensions.response_format={type:'json_object'};
    }
    if(hasTools||extensions.response_format||effort!==defaultReasoningEffort)extensions.provider={require_parameters:true};
    return chat('/chat/completions',options,{extensions});
  }};
}
