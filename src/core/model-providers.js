import {createOllama} from './ollama.js';
import {createOpenRouter} from './openrouter.js';
import {createOpenCode} from './opencode.js';
import {createChatGPT} from './chatgpt.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const defaultOllamaUrl='http://127.0.0.1:11434';
const definitions={
  ollama:{label:'Ollama',prefix:''},
  openrouter:{label:'OpenRouter',prefix:'openrouter://',key:'openrouterKey',create:createOpenRouter},
  opencode:{label:'OpenCode',prefix:'opencode://',key:'opencodeKey',create:createOpenCode},
  chatgpt:{label:'ChatGPT',prefix:'chatgpt://'}
};
const ids=Object.keys(definitions);
const hosted=ids.filter(id=>definitions[id].key);

export const providerForModel=model=>ids.find(id=>definitions[id].prefix&&
  typeof model==='string'&&model.startsWith(definitions[id].prefix))||'ollama';
export const providerLabel=id=>definitions[id]?.label||id;
export const toolCallingCapability=info=>info?.toolsAvailable===true?'supported':info?.toolsAvailable===false?'unsupported':'unknown';
export const shouldDisableToolCalling=info=>info?.toolsAvailable===false;
// Ollama's transport already applies the operator-configured idle timeout.
// A fixed outer wall-clock deadline can expire during healthy slow generation
// or while queued before the model even receives the request. Keep cancellation.
export function foregroundModelSignal(model,signal){
  if(providerForModel(model)==='ollama')return signal;
  const deadline=AbortSignal.timeout(120000);
  return signal?AbortSignal.any([signal,deadline]):deadline;
}
const providerModel=(model,id)=>typeof model==='string'?model.slice(definitions[id].prefix.length):model;
const safeText=value=>typeof value==='string'?value.trim():'';

function validateOllamaUrl(value){
  if(typeof value!=='string'||value.length>500)throw error('ระบุ URL ของ Ollama');
  let url;
  try{url=new URL(value);}catch{throw error('ระบุ URL ของ Ollama ที่ขึ้นต้นด้วย http:// หรือ https://');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)
    throw error('URL ของ Ollama ต้องเป็น HTTP(S) และใช้ได้โดยไม่ต้องแนบข้อมูลเข้าสู่ระบบ');
  return url.href.replace(/\/$/,'');
}

export function createModelProviders({
  store,ollama,ollamaUrl,openRouterKey,openRouterFetch,openCodeKey,openCodeFetch,chatGPTAuth,chatGPTFetch
}){
  const environment={
    ollamaUrl:ollamaUrl||process.env.NORI_OLLAMA_URL||defaultOllamaUrl,
    openrouterKey:safeText(openRouterKey??process.env.NORI_OPENROUTER_API_KEY),
    opencodeKey:safeText(openCodeKey??process.env.NORI_OPENCODE_API_KEY)
  };
  const fetchers={openrouter:openRouterFetch,opencode:openCodeFetch};
  const chatgpt=createChatGPT({auth:chatGPTAuth,fetchImpl:chatGPTFetch});
  let settings=store.readModelProviderSettings(),adapters;
  function load(){
    const customOllama=settings.ollamaUrl;
    adapters={ollama:customOllama?createOllama(customOllama):ollama||createOllama(environment.ollamaUrl),chatgpt};
    for(const id of hosted){
      const {key,create}=definitions[id];
      adapters[id]=create({apiKey:settings[key]??environment[key],fetchImpl:fetchers[id]});
    }
  }
  load();
  const waiting=[];
  let generating=false;
  function startNext(){
    if(generating||!waiting.length)return;
    const next=waiting.shift();
    next.signal?.removeEventListener('abort',next.cancel);
    generating=true;
    Promise.resolve().then(next.run).then(next.resolve,next.reject).finally(()=>{
      generating=false;
      startNext();
    });
  }
  function generate(options){
    const {signal}=options;
    return new Promise((resolve,reject)=>{
      signal?.throwIfAborted();
      // Pin the adapter at admission. Settings changes apply to later chats.
      const {adapter,name}=adapterFor(options.model);
      const entry={signal,resolve,reject,run:()=>{
        signal?.throwIfAborted();
        return adapter.chat({...options,model:name});
      },cancel(){
        const index=waiting.indexOf(entry);
        if(index>=0)waiting.splice(index,1);
        reject(signal.reason);
      }};
      waiting.push(entry);
      signal?.addEventListener('abort',entry.cancel,{once:true});
      startNext();
    });
  }
  const definitionsForUi=({allowChatGPT=true}={})=>ids.map(id=>{
    const configured=id==='ollama'||adapters[id].configured;
    const available=configured&&(id!=='chatgpt'||allowChatGPT);
    const reason=id==='chatgpt'?(allowChatGPT?'เชื่อมบัญชี ChatGPT ใน Settings':
      'เปิดการใช้ผ่าน LAN ใน Settings บนเครื่องที่รัน Nori'):'ตั้ง API key ใน Settings';
    return {id,label:providerLabel(id),available,...(!available?{reason}:{})};
  });
  function visible(){
    const credentials=Object.fromEntries(hosted.map(id=>{
      const {key}=definitions[id],configured=adapters[id].configured;
      return [id,{configured,environmentConfigured:!!environment[key],
        source:configured?(settings[key]===undefined?'environment':'settings'):'none'}];
    }));
    return {revision:settings.revision,providers:definitionsForUi(),
      ollama:{url:settings.ollamaUrl||environment.ollamaUrl},...credentials};
  }
  function update({expectedRevision,provider,url,apiKey}={}){
    if(expectedRevision!==settings.revision)throw error('การตั้งค่าถูกเปลี่ยน กรุณาเปิด Settings อีกครั้ง',409);
    const next={...settings,revision:settings.revision+1};
    if(provider==='ollama'){
      if(url===null)delete next.ollamaUrl;
      else next.ollamaUrl=validateOllamaUrl(url);
    }else if(hosted.includes(provider)){
      const {key,label}=definitions[provider];
      if(apiKey===null)delete next[key];
      else{
        if(typeof apiKey!=='string'||apiKey.length>512||/[^\x21-\x7e]/.test(apiKey))
          throw error('API key ของ '+label+' ไม่ถูกต้อง');
        next[key]=apiKey;
      }
    }else throw error('ไม่พบผู้ให้บริการโมเดล',404);
    store.writeModelProviderSettings(next);
    settings=next;
    load();
    return visible();
  }

  async function inspect(id,{refresh=false,allowChatGPT=true}={}){
    const definition=definitionsForUi({allowChatGPT}).find(item=>item.id===id);
    if(!definition)throw error('ไม่พบผู้ให้บริการโมเดล',404);
    if(!definition.available)return {...definition,online:false,models:[],unavailableModels:[]};
    const adapter=adapters[id];
    try{
      const result=adapter.catalog?await adapter.catalog({refresh}):
        {models:await adapter.models({refresh}),unavailableModels:[]};
      const toPublic=({parameters,route,slug,protocol,reasoningChannel,...item})=>({...item,
        id:definitions[id].prefix+item.id,provider:id});
      const models=result.models.map(toPublic);
      const unavailableModels=result.unavailableModels.map(toPublic);
      const reason=id==='opencode'&&!models.length?'ยืนยันคีย์ได้ แต่ไม่มีโมเดลแชทที่ Nori เรียกได้ใน Workspace นี้':null;
      return {...definition,online:true,models,unavailableModels,...(reason?{reason}:{})};
    }catch(e){return {...definition,online:false,models:[],unavailableModels:[],error:e.message};}
  }

  async function catalog(options){
    const entries=await Promise.all(ids.map(id=>inspect(id,options)));
    const online=entries.some(item=>item.online);
    return {provider:'ollama',online,models:entries.flatMap(item=>item.models),
      unavailableModels:entries.flatMap(item=>item.unavailableModels),
      providers:entries.map(({models,unavailableModels,...item})=>({...item,modelCount:models.length,
        ...(unavailableModels.length?{unavailableModelCount:unavailableModels.length}:{})})),
      ...(!online?{error:entries.find(item=>item.error)?.error}:{})};
  }
  function adapterFor(model){
    const id=providerForModel(model);
    return {id,adapter:adapters[id],name:providerModel(model,id)};
  }

  return {
    get base(){return adapters.ollama.base;},
    visible,update,definitionsForUi,inspect,catalog,
    async models(){return (await catalog()).models;},
    async modelInfo(model,options){
      const {adapter,name}=adapterFor(model);
      return await adapter.modelInfo?.(name,options)??null;
    },
    async reasoningEfforts(model,options){
      const {id,adapter,name}=adapterFor(model);
      if(id==='ollama')return await adapter.reasoningEfforts?.(name,options)??[];
      return (await adapter.modelInfo(name,options)).reasoningEfforts??[];
    },
    visionAvailable(model,signal){
      const {id,adapter,name}=adapterFor(model);
      return id==='ollama'?adapter.visionAvailable?.(name,signal)??null:
        id==='chatgpt'?adapter.modelInfo(name,{signal}).then(info=>info?.visionAvailable??null):false;
    },
    activeContextWindow(model){
      return providerForModel(model)==='ollama'?adapters.ollama.activeContextWindow?.(model):null;
    },
    chat:generate
  };
}
