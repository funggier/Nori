import {createOllama} from './ollama.js';
import {createOpenRouter} from './openrouter.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const defaultOllamaUrl='http://127.0.0.1:11434';
const definitions={
  ollama:{label:'Ollama',prefix:''},
  openrouter:{label:'OpenRouter',prefix:'openrouter://'}
};
const ids=Object.keys(definitions);

export const providerForModel=model=>ids.find(id=>definitions[id].prefix&&
  typeof model==='string'&&model.startsWith(definitions[id].prefix))||'ollama';
export const providerLabel=id=>definitions[id]?.label||id;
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

export function createModelProviders({store,ollama,ollamaUrl,openRouterKey,openRouterFetch}){
  const environment={
    ollamaUrl:ollamaUrl||process.env.NORI_OLLAMA_URL||defaultOllamaUrl,
    openrouterKey:safeText(openRouterKey??process.env.NORI_OPENROUTER_API_KEY)
  };
  let settings=store.readModelProviderSettings(),adapters;
  function load(){
    const customOllama=settings.ollamaUrl;
    adapters={
      ollama:customOllama?createOllama(customOllama):ollama||createOllama(environment.ollamaUrl),
      openrouter:createOpenRouter({apiKey:settings.openrouterKey??environment.openrouterKey,fetchImpl:openRouterFetch})
    };
  }
  load();
  const definitionsForUi=()=>ids.map(id=>({id,label:providerLabel(id),available:id==='ollama'||adapters[id].configured,
    ...(id==='openrouter'&&!adapters[id].configured?{reason:'ตั้ง API key ใน Settings'}:{})}));
  function visible(){
    return {revision:settings.revision,providers:definitionsForUi(),
      ollama:{url:settings.ollamaUrl||environment.ollamaUrl},
      openrouter:{configured:adapters.openrouter.configured,environmentConfigured:!!environment.openrouterKey,
        source:settings.openrouterKey===undefined?(environment.openrouterKey?'environment':'none'):
          settings.openrouterKey?'settings':'none'}};
  }
  function update({expectedRevision,provider,url,apiKey}={}){
    if(expectedRevision!==settings.revision)throw error('การตั้งค่าถูกเปลี่ยน กรุณาเปิด Settings อีกครั้ง',409);
    const next={...settings,revision:settings.revision+1};
    if(provider==='ollama'){
      if(url===null)delete next.ollamaUrl;
      else next.ollamaUrl=validateOllamaUrl(url);
    }else if(provider==='openrouter'){
      if(apiKey===null)delete next.openrouterKey;
      else{
        if(typeof apiKey!=='string'||apiKey.length>512||/\s/.test(apiKey))
          throw error('API key ของ OpenRouter ไม่ถูกต้อง');
        next.openrouterKey=apiKey;
      }
    }else throw error('ไม่พบผู้ให้บริการโมเดล',404);
    store.writeModelProviderSettings(next);
    settings=next;
    load();
    return visible();
  }

  async function inspect(id,{refresh=false}={}){
    const definition=definitionsForUi().find(item=>item.id===id);
    if(!definition)throw error('ไม่พบผู้ให้บริการโมเดล',404);
    if(!definition.available)return {...definition,online:false,models:[]};
    const adapter=adapters[id];
    try{
      const items=await adapter.models({refresh});
      const models=items.map(({parameters,...item})=>({...item,
        id:definitions[id].prefix+item.id,provider:id}));
      return {...definition,online:true,models};
    }catch(e){return {...definition,online:false,models:[],error:e.message};}
  }

  async function catalog(options){
    const entries=await Promise.all(ids.map(id=>inspect(id,options)));
    const online=entries.some(item=>item.online);
    return {provider:'ollama',online,models:entries.flatMap(item=>item.models),
      providers:entries.map(({models,...item})=>({...item,modelCount:models.length})),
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
      const {id,adapter,name}=adapterFor(model);
      return id==='ollama'?null:await adapter.modelInfo(name,options);
    },
    activeContextWindow(model){
      return providerForModel(model)==='ollama'?adapters.ollama.activeContextWindow?.(model):null;
    },
    chat(options){
      const {adapter,name}=adapterFor(options.model);
      return adapter.chat({...options,model:name});
    }
  };
}
