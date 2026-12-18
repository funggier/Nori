import {isIP} from 'node:net';
import {isPublicIPAddress,parsePublicURL} from './web-security.js';
import {createSearxngRuntime,searxngDefaultEngines} from './searxng-runtime.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});

export function createSearxngSettings(store,{runtime=createSearxngRuntime(store.baseDir)}={}){
  function read(){
    const saved=store.readSearxngSettings();
    return {revision:saved.revision,mode:saved.mode||'managed',url:saved.url||'',engines:saved.engines||[...searxngDefaultEngines]};
  }
  function validate(value){
    if(!value||typeof value!=='object'||Array.isArray(value))throw error('รูปแบบการตั้งค่า SearXNG ไม่ถูกต้อง');
    const {mode,engines}=value;
    let {url=''}=value;
    if(!['managed','custom'].includes(mode))throw error('เลือก SearXNG ของ Nori หรือเซิร์ฟเวอร์ของตัวเอง');
    if(typeof url!=='string'||url.length>1000)throw error('URL ของ SearXNG ไม่ถูกต้อง');
    url=url.trim();
    if(mode==='custom'&&!url)throw error('กรอก URL ของ SearXNG');
    if(url){
      let parsed;
      try{parsed=new URL(url);}catch{throw error('URL ของ SearXNG ไม่ถูกต้อง');}
      if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.hash||parsed.search)
        throw error('ใช้ URL ฐาน HTTP(S) ของ SearXNG');
      if(parsed.hostname==='localhost'&&parsed.protocol==='http:')parsed.hostname='127.0.0.1';
      if(!['127.0.0.1','[::1]'].includes(parsed.hostname)){
        parsePublicURL(parsed.href);
        const host=parsed.hostname.replace(/^\[|\]$/g,'');
        if(isIP(host)&&!isPublicIPAddress(host))throw error('URL SearXNG ต้องเป็นบริการบน loopback หรือ IP สาธารณะ',403);
      }
      url=parsed.href.replace(/\/$/,'');
    }
    if(!Array.isArray(engines)||engines.length<1||engines.length>12||
      engines.some(item=>typeof item!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,48}$/u.test(item.trim())))
      throw error('ระบุชื่อแหล่งค้นหา 1–12 แหล่ง คั่นด้วยจุลภาค');
    return {mode,url,engines:[...new Set(engines.map(item=>item.trim().toLowerCase()))]};
  }
  async function searchOptions(settings=read()){
    const url=settings.mode==='custom'?settings.url:(await runtime.start()).url;
    if(!url)throw error('กรอก URL ของ SearXNG ในหน้า Plugins',503);
    return {provider:'searxng',searxngURL:url,engines:settings.engines};
  }
  return{
    read,validate,searchOptions,defaultEngines:[...searxngDefaultEngines],
    update(body){
      const next=validate(body);
      const current=read();
      if(body.expectedRevision!==current.revision)throw error('ค่าตั้ง SearXNG เปลี่ยนแล้ว เปิดหน้าตั้งค่าอีกครั้ง',409);
      const saved={...next,revision:current.revision+1};
      store.writeSearxngSettings(saved);
      return saved;
    },
    status:()=>runtime.status(),
    start:()=>runtime.start(),
    stop:()=>runtime.stop(),
    close:()=>runtime.stop?.()
  };
}
