import {randomUUID} from 'node:crypto';
import {createChatCompletions,providerError as fail} from './chat-completions.js';

const base='https://opencode.ai';
const tiers=[
  {id:'console',namespace:'opencode',label:'Console',path:'/inference/openai/v1/chat/completions'},
  {id:'go',namespace:'opencode-go',label:'Go',path:'/inference/go/openai/v1/chat/completions'}
];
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

function consoleFreeModel(model){
  const {input,output}=model.cost?.text||{};
  const zero=price=>price===0||price==='0';
  return /(?:[:.-]free)$/i.test(model.id)||(zero(input?.price)&&zero(output?.price));
}

function fromCatalog(tier,models){
  return Object.values(models||{}).filter(model=>canChat(model)&&
    (tier.id==='go'||!consoleFreeModel(model))).map(model=>({
    id:tier.id+'/'+model.id,slug:model.id,route:tier.path,
    name:tier.label+' · '+(typeof model.name==='string'&&model.name?model.name.slice(0,180):model.id),
    contextLength:Number.isInteger(model.limit?.context)&&model.limit.context>=1024?model.limit.context:null,
    toolsAvailable:model.capabilities?.tools?.supported??null,
    reasoningAvailable:false
  }));
}

export function createOpenCode({apiKey,fetchImpl}={}){
  const {configured,request,chat}=createChatCompletions({base,label:'OpenCode',apiKey,fetchImpl,statusMessages});
  let catalog=null,expiresAt=0;

  async function models({signal,refresh=false}={}){
    if(catalog&&Date.now()<expiresAt&&!refresh)return [...catalog.values()];
    const payload=await request('/console/api/v1/models',{signal});
    if(!payload||typeof payload!=='object'||Array.isArray(payload))
      throw fail('OpenCode ส่งรายการโมเดลไม่ถูกต้อง');
    const entries=tiers.flatMap(tier=>fromCatalog(tier,payload[tier.namespace]?.models));
    catalog=new Map(entries.map(model=>[model.id,model]));
    expiresAt=Date.now()+60000;
    return [...catalog.values()];
  }

  async function modelInfo(id,options){
    const entries=await models(options);
    const selected=entries.find(model=>model.id===id);
    if(!selected)throw fail('โมเดลนี้ไม่อยู่ในรายการ OpenCode ของบัญชี',404);
    return selected;
  }

  return {base,configured,models,modelInfo,async chat(options){
    const {model,sessionId,signal,tools}=options;
    const selected=await modelInfo(model,{signal});
    if(tools?.length&&selected.toolsAvailable===false)throw fail('โมเดล OpenCode นี้ไม่รองรับ Tools',400);
    // Go requires a session header. Only use Nori session UUIDs in the header.
    const id=typeof sessionId==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(sessionId)?
      sessionId:randomUUID();
    return chat(selected.route,{...options,model:selected.slug},{
      headers:{'x-opencode-session':'ses_'+id.replaceAll('-','')}
    });
  }};
}
