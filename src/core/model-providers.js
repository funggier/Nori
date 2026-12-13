import {createOllama} from './ollama.js';
import {createOpenRouter} from './openrouter.js';
import {createOpenCode} from './opencode.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const defaultOllamaUrl='http://127.0.0.1:11434';
const definitions={
  ollama:{label:'Ollama',prefix:''},
  'ollama-remote':{label:'Ollama Remote',prefix:'ollama-remote://'},
  openrouter:{label:'OpenRouter',prefix:'openrouter://',key:'openrouterKey',create:createOpenRouter},
  opencode:{label:'OpenCode',prefix:'opencode://',key:'opencodeKey',create:createOpenCode}
};
const ids=Object.keys(definitions);
const hosted=ids.filter(id=>definitions[id].key);

export const providerForModel=model=>ids.find(id=>definitions[id].prefix&&
  typeof model==='string'&&model.startsWith(definitions[id].prefix))||'ollama';
export const providerLabel=id=>definitions[id]?.label||id;
export const isOllamaProvider=id=>id==='ollama'||id==='ollama-remote';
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

function validateManualModels(value){
  if(!Array.isArray(value)||value.some(name=>typeof name!=='string'))
    throw error('ระบุชื่อโมเดล Ollama Remote ทีละบรรทัด');
  const models=[...new Set(value.map(name=>name.trim()).filter(Boolean))];
  if(models.some(name=>name.length>200-definitions['ollama-remote'].prefix.length||/[\s\x00-\x1f\x7f]/u.test(name)))
    throw error('ชื่อโมเดล Ollama Remote ต้องตรงกับชื่อบนเครื่องปลายทาง');
  return models;
}

export function createModelProviders({
  store,ollama,ollamaUrl,openRouterKey,openRouterFetch,openCodeKey,openCodeFetch
}){
  const environment={
    ollamaUrl:ollamaUrl||process.env.NORI_OLLAMA_URL||defaultOllamaUrl,
    openrouterKey:safeText(openRouterKey??process.env.NORI_OPENROUTER_API_KEY),
    opencodeKey:safeText(openCodeKey??process.env.NORI_OPENCODE_API_KEY)
  };
  const fetchers={openrouter:openRouterFetch,opencode:openCodeFetch};
  let settings=store.readModelProviderSettings(),adapters;
  function load(){
    const customOllama=settings.ollamaUrl;
    adapters={ollama:customOllama?createOllama(customOllama):ollama||createOllama(environment.ollamaUrl)};
    if(settings.ollamaRemoteUrl)adapters['ollama-remote']=createOllama(settings.ollamaRemoteUrl);
    for(const id of hosted){
      const {key,create}=definitions[id];
      adapters[id]=create({apiKey:settings[key]??environment[key],fetchImpl:fetchers[id]});
    }
  }
  load();
  const definitionsForUi=()=>ids.map(id=>{
    const available=isOllamaProvider(id)?!!adapters[id]:adapters[id].configured;
    const reason=id==='ollama-remote'?'ตั้ง URL ใน Settings → Ollama Remote':'ตั้ง API key ใน Settings';
    return {id,label:providerLabel(id),available,...(!available?{reason}:{})};
  });
  function visible(){
    const credentials=Object.fromEntries(hosted.map(id=>{
      const {key}=definitions[id],configured=adapters[id].configured;
      return [id,{configured,environmentConfigured:!!environment[key],
        source:configured?(settings[key]===undefined?'environment':'settings'):'none'}];
    }));
    return {revision:settings.revision,providers:definitionsForUi(),
      ollama:{url:settings.ollamaUrl||environment.ollamaUrl},
      'ollama-remote':{url:settings.ollamaRemoteUrl||'',manualModels:settings.ollamaRemoteModels||[]},
      ...credentials};
  }
  function update({expectedRevision,provider,url,apiKey,manualModels}={}){
    if(expectedRevision!==settings.revision)throw error('การตั้งค่าถูกเปลี่ยน กรุณาเปิด Settings อีกครั้ง',409);
    const next={...settings,revision:settings.revision+1};
    if(provider==='ollama'){
      if(url===null)delete next.ollamaUrl;
      else next.ollamaUrl=validateOllamaUrl(url);
    }else if(provider==='ollama-remote'){
      if(url===null){
        delete next.ollamaRemoteUrl;
        delete next.ollamaRemoteModels;
      }else{
        next.ollamaRemoteUrl=validateOllamaUrl(url);
        if(manualModels!==undefined)next.ollamaRemoteModels=validateManualModels(manualModels);
      }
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

  async function inspect(id,{refresh=false}={}){
    const definition=definitionsForUi().find(item=>item.id===id);
    if(!definition)throw error('ไม่พบผู้ให้บริการโมเดล',404);
    if(!definition.available)return {...definition,online:false,models:[],unavailableModels:[]};
    const adapter=adapters[id];
    const manual=id==='ollama-remote'?(settings.ollamaRemoteModels||[]).map(name=>({
      id:definitions[id].prefix+name,name,provider:id,manual:true
    })):[];
    try{
      const result=adapter.catalog?await adapter.catalog({refresh}):
        {models:await adapter.models({refresh}),unavailableModels:[]};
      const toPublic=({parameters,route,slug,protocol,...item})=>({...item,
        id:definitions[id].prefix+item.id,provider:id});
      const models=result.models.map(toPublic);
      const unavailableModels=result.unavailableModels.map(toPublic);
      const discovered=new Set(models.map(model=>model.id));
      const reason=!models.length?({
        'ollama-remote':'Ollama ปลายทางไม่ส่งรายชื่อโมเดล สามารถเพิ่มชื่อเองใน Settings',
        opencode:'ยืนยันคีย์ได้ แต่ไม่มีโมเดลแชทที่ Nori เรียกได้ใน Workspace นี้'
      })[id]:undefined;
      return {...definition,online:true,models:[...models,...manual.filter(model=>!discovered.has(model.id))],
        unavailableModels,...(reason?{reason}:{})};
    }catch(e){return {...definition,online:false,models:manual,unavailableModels:[],error:e.message};}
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
      const {id,adapter,name}=adapterFor(model);
      return isOllamaProvider(id)?null:await adapter.modelInfo(name,options);
    },
    visionAvailable(model,signal){
      const {id,adapter,name}=adapterFor(model);
      return isOllamaProvider(id)?adapter?.visionAvailable?.(name,signal)??false:false;
    },
    activeContextWindow(model){
      const {id,adapter,name}=adapterFor(model);
      return isOllamaProvider(id)?adapter?.activeContextWindow?.(name)??null:null;
    },
    chat(options){
      const {adapter,name}=adapterFor(options.model);
      if(!adapter)throw error('ตั้ง URL ใน Settings → Ollama Remote ก่อนเริ่มแชท',503);
      return adapter.chat({...options,model:name});
    }
  };
}
