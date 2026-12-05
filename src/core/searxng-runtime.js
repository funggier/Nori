import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

const docker=promisify(execFile);
const image='ghcr.io/searxng/searxng:2026.12.3-e4b326b57@sha256:b88c464ac3ed3d4345461c2bc2b9f5552c7ecd2dc5b09ca062e4ea7bbf9ca69b';
const label='io.nori.searxng';
const runtimeError=(message,status=503)=>Object.assign(new Error(message),{status});

export const searxngDefaultEngines=Object.freeze(['bing','brave','wikipedia']);
const managedEngineOverrides=[...searxngDefaultEngines,'duckduckgo','google'];

export function createSearxngRuntime(dataDir){
  const id=crypto.createHash('sha256').update(dataDir.toLowerCase()).digest('hex').slice(0,16);
  const name='nori-searxng-'+id;
  const runtimeDir=path.join(dataDir,'Plugins','SearXNG','Runtime');
  let starting=null,stopping=null;

  async function run(args,{timeout=7000,missing=false}={}){
    try{
      const {stdout}=await docker('docker.exe',['--context','desktop-linux',...args],{
        windowsHide:true,timeout,maxBuffer:512000
      });
      return stdout.trim();
    }catch(error){
      const detail=String(error.stderr||error.message);
      if(missing&&/no such (?:container|object)/i.test(detail))return null;
      const message=error.code==='ENOENT'||/dockerDesktopLinuxEngine|Cannot connect to the Docker daemon|context .* not found/i.test(detail)
        ? 'SearXNG ของ Nori ต้องใช้ Docker Desktop โหมด Linux ที่เปิดอยู่'
        : 'Docker จัดการ SearXNG ไม่สำเร็จ: '+detail.replace(/\s+/g,' ').slice(0,280);
      throw runtimeError(message);
    }
  }

  async function inspect(){
    const output=await run(['container','inspect','--format','{{json .}}',name],{missing:true});
    if(output===null)return {state:'stopped'};
    const container=JSON.parse(output);
    if(container.Config?.Labels?.[label]!==id||container.Config.Image!==image)
      throw runtimeError('ชื่อคอนเทนเนอร์ SearXNG ถูกใช้อยู่โดยอินสแตนซ์อื่น',409);
    if(!container.State?.Running)return {state:'stopped',id:container.Id};
    const ports=container.NetworkSettings?.Ports?.['8080/tcp']||[];
    const port=Number(ports[0]?.HostPort);
    if(ports.length!==1||ports[0].HostIp!=='127.0.0.1'||!Number.isInteger(port)||port<1||port>65535)
      throw runtimeError('พอร์ต SearXNG ที่ Nori ควบคุมต้องฟังบน 127.0.0.1 เท่านั้น',409);
    return {state:'running',id:container.Id,url:'http://127.0.0.1:'+port};
  }

  function folders(){
    const config=path.join(runtimeDir,'Config'),cache=path.join(runtimeDir,'Cache');
    for(const folder of [config,cache])fs.mkdirSync(folder,{recursive:true});
    const settings=path.join(config,'settings.yml');
    if(!fs.existsSync(settings)){
      const secret=crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(settings,[
        'use_default_settings: true',
        'general:',
        '  instance_name: "Nori SearXNG"',
        'search:',
        '  formats: [html, json]',
        'server:',
        '  secret_key: "'+secret+'"',
        '  limiter: false',
        '  image_proxy: false',
        'engines:',
        ...managedEngineOverrides.flatMap(engine=>['  - name: '+engine,'    disabled: false']),
        ''
      ].join('\n'),{flag:'wx',mode:0o600});
    }
    return {config,cache};
  }

  async function startContainer(){
    const host=await run(['context','inspect','desktop-linux','--format','{{.Endpoints.docker.Host}}']);
    if(host!=='npipe:////./pipe/dockerDesktopLinuxEngine')
      throw runtimeError('SearXNG ของ Nori ต้องใช้ Docker Linux Engine ในเครื่อง',409);
    let result=await inspect();
    if(result.state==='running')return result;
    if(result.id)await run(['container','start',result.id],{timeout:30000});
    else{
      const {config,cache}=folders();
      await run(['container','run','--detach','--name',name,'--label',label+'='+id,'--publish','127.0.0.1::8080',
        '--mount','type=bind,source='+config+',target=/etc/searxng',
        '--mount','type=bind,source='+cache+',target=/var/cache/searxng',
        '--env','FORCE_OWNERSHIP=false',image],{timeout:180000});
    }
    for(let attempt=0;attempt<24;attempt++){
      result=await inspect();
      if(result.state==='stopped')throw runtimeError('คอนเทนเนอร์ SearXNG หยุดก่อนพร้อมใช้งาน');
      try{
        const response=await fetch(result.url+'/config',{signal:AbortSignal.timeout(1200),redirect:'error'});
        await response.body?.cancel();
        if(response.ok)return result;
      }catch{/* Retry while the local service starts. */}
      await delay(300);
    }
    throw runtimeError('SearXNG เริ่มทำงานแล้ว แต่ยังตอบ API ไม่ได้');
  }

  return{
    async status(){
      if(starting)return {state:'starting'};
      if(stopping)return {state:'stopping'};
      try{const {state,url}=await inspect();return {state,url};}
      catch(error){return {state:'unavailable',reason:error.message};}
    },
    start(){
      if(stopping)throw runtimeError('SearXNG กำลังหยุด กรุณาลองอีกครั้ง',409);
      starting??=startContainer().finally(()=>{starting=null;});
      return starting;
    },
    stop(){
      if(starting)throw runtimeError('SearXNG กำลังเริ่ม กรุณาลองอีกครั้ง',409);
      stopping??=(async()=>{
        const state=await inspect();
        if(state.state==='running')await run(['container','stop','--time','8',state.id],{timeout:18000});
        return {state:'stopped'};
      })().finally(()=>{stopping=null;});
      return stopping;
    }
  };
}
