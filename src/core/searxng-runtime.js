import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const bundle=fileURLToPath(new URL('../../Runtime/SearXNG/',import.meta.url));
const python=path.join(bundle,'Python','python.exe');
const launcher=path.join(bundle,'serve.py');
const runtimeError=message=>Object.assign(new Error(message),{status:503});
const missingMessage='ไม่พบ SearXNG สำหรับ Windows ใน Runtime/SearXNG กรุณาใช้ชุด Nori Portable';

export const searxngDefaultEngines=Object.freeze(['yandex','yahoo','mwmbl','wikipedia']);
const priorEngineOverrides=['bing','brave','wikipedia','duckduckgo','google'];
const managedEngineOverrides=[...new Set([...searxngDefaultEngines,...priorEngineOverrides])];
function generatedSettings(secret,engines){
 return ['use_default_settings: true','general:','  instance_name: "Nori SearXNG"','search:','  formats: [html, json]','server:','  secret_key: "'+secret+'"','  limiter: false','  image_proxy: false','engines:',...engines.flatMap(engine=>['  - name: '+engine,'    disabled: false']),''].join('\n');
}
// Only migrate the exact earlier Nori-generated configuration; preserve its
// secret and never rewrite operator-edited YAML or external instances.
export function upgradeGeneratedSearxngConfig(value){
 const text=String(value).replace(/\r\n/g,'\n');
 const secret=/^  secret_key: "([a-f0-9]{64})"$/m.exec(text)?.[1];
 return secret&&text===generatedSettings(secret,priorEngineOverrides)?generatedSettings(secret,managedEngineOverrides):null;
}

function readConfiguredPort(env){
  const value=env.NORI_SEARXNG_PORT?.trim();
  if(!value)return 0;
  if(!/^\d{1,5}$/.test(value)||Number(value)>65535)
    throw runtimeError('NORI_SEARXNG_PORT ต้องเป็นจำนวนเต็ม 0–65535 (0 = เลือกอัตโนมัติ)');
  return Number(value);
}

export function createSearxngRuntime(dataDir,{env=process.env}={}){
  const runtimeDir=path.join(dataDir,'Plugins','SearXNG','Runtime');
  let current,starting,stopping;

  function installed(){
    return fs.existsSync(python)&&fs.existsSync(launcher);
  }

  function prepareFolders(){
    const config=path.join(runtimeDir,'Config'),cache=path.join(runtimeDir,'Cache');
    for(const folder of [config,cache])fs.mkdirSync(folder,{recursive:true});
    const settings=path.join(config,'settings.yml');
    if(!fs.existsSync(settings)){
      const secret=crypto.randomBytes(32).toString('hex');
      try{
        fs.writeFileSync(settings,generatedSettings(secret,managedEngineOverrides),{flag:'wx',mode:0o600});
      }catch(error){
        if(error.code!=='EEXIST')throw error;
      }
    }else{
      const existing=fs.readFileSync(settings,'utf8');
      const migrated=upgradeGeneratedSearxngConfig(existing);
      if(migrated){
        const temporary=settings+'.'+crypto.randomUUID()+'.tmp';
        try{
          fs.writeFileSync(temporary,migrated,{flag:'wx',mode:0o600});
          if(fs.readFileSync(settings,'utf8')===existing)fs.renameSync(temporary,settings);
        }finally{fs.rmSync(temporary,{force:true});}
      }
    }
    return {settings,cache};
  }

  async function launch(){
    const configuredPort=readConfiguredPort(env);
    if(!installed())throw runtimeError(missingMessage);
    const {settings,cache}=prepareFolders();
    const log=fs.openSync(path.join(runtimeDir,'searxng.log'),'a');
    const windows=process.env.SystemRoot||process.env.WINDIR;
    let child;
    try{
      child=spawn(python,['-I','-B','-u',launcher],{
        cwd:runtimeDir,windowsHide:true,stdio:['pipe','pipe',log],
        env:{SystemRoot:windows,PATH:windows?path.join(windows,'System32'):'',
          NORI_SEARXNG_PORT:String(configuredPort),
          SEARXNG_SETTINGS_PATH:settings,TEMP:cache,TMP:cache,
          APPDATA:cache,LOCALAPPDATA:cache,USERPROFILE:cache,XDG_CACHE_HOME:cache}
      });
    }finally{
      fs.closeSync(log);
    }
    const state={child};
    current=state;
    child.stdin.on('error',()=>{});
    state.closed=new Promise(resolve=>child.once('close',()=>{
      if(current===state)current=undefined;
      resolve();
    }));

    return new Promise((resolve,reject)=>{
      const lines=createInterface({input:child.stdout});
      const timer=setTimeout(()=>fail('SearXNG เริ่มทำงานเกินเวลา กรุณาดู searxng.log'),20000);
      function fail(message){
        clearTimeout(timer);
        child.kill();
        reject(runtimeError(message));
      }
      child.on('error',()=>fail('เปิด SearXNG ไม่สำเร็จ กรุณาดู searxng.log'));
      child.once('close',()=>{
        clearTimeout(timer);
        reject(runtimeError('SearXNG หยุดก่อนพร้อมใช้งาน กรุณาดู searxng.log'));
      });
      lines.on('line',line=>{
        if(state.url)return;
        if(line==='NORI_SEARXNG_BIND_ERROR'){
          const address=configuredPort?'127.0.0.1:'+configuredPort:'127.0.0.1';
          fail('SearXNG เปิดพอร์ตบน '+address+' ไม่สำเร็จ ตรวจว่าพอร์ตว่างแล้วลองใหม่');
          return;
        }
        const port=Number(/^NORI_SEARXNG (\d{1,5})$/.exec(line)?.[1]);
        if(!Number.isInteger(port)||port<1||port>65535)return;
        if(configuredPort&&port!==configuredPort){
          fail('SearXNG รายงานพอร์ต '+port+' แต่ NORI_SEARXNG_PORT กำหนด '+configuredPort);
          return;
        }
        clearTimeout(timer);
        state.url='http://127.0.0.1:'+port;
        resolve({state:'running',url:state.url});
      });
    });
  }

  async function stop(){
    const state=current;
    if(!state)return {state:'stopped'};
    state.child.stdin.end();
    const force=setTimeout(()=>state.child.kill(),4000);
    try{await state.closed;}
    finally{clearTimeout(force);}
    return {state:'stopped'};
  }

  return {
    async status(){
      if(stopping)return {state:'stopping'};
      if(starting)return {state:'starting'};
      if(current?.url)return {state:'running',url:current.url};
      return installed()?{state:'stopped'}:{state:'unavailable',reason:missingMessage};
    },
    async start(){
      if(stopping)await stopping;
      if(current?.url)return {state:'running',url:current.url};
      // A failed bind can reject before the child finishes closing.
      if(current&&!starting)await current.closed;
      starting??=launch().finally(()=>{starting=undefined;});
      return starting;
    },
    stop(){
      stopping??=stop().finally(()=>{stopping=undefined;});
      return stopping;
    }
  };
}
