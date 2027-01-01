import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createSharedAliasLease} from './localpython-host/drive-alias.mjs';
import {attachLocalPythonResident} from './resident-provider.js';
import {once} from 'node:events';

const HOST=path.join(path.dirname(fileURLToPath(import.meta.url)),'localpython-host','tts','host.py');
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const abort=()=>Object.assign(new Error('LocalPython TTS aborted'),{name:'AbortError',status:499});
const modelArgs=id=>{const m=/^([a-z][a-z0-9-]{1,39})@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(id);if(!m)throw fail('Invalid TTS model ID');return ['--id',m[1],'--version',m[2]];};
async function localFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||!file.toLowerCase().endsWith('.lpmodel'))throw fail('Choose a local .lpmodel file');
 const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||!s.size||s.size>12_000_000_000)throw fail('Invalid archive');
 return path.resolve(file);
}
function environment(root){
 const env={};for(const k of ['SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','SystemDrive','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'])if(process.env[k])env[k]=process.env[k];
 const sys=process.env.SystemRoot||'C:\\Windows';env.PATH=[path.join(sys,'System32'),sys].join(path.delimiter);
 return Object.assign(env,{TEMP:path.join(root,'cache','temp'),TMP:path.join(root,'cache','temp'),HOME:path.join(root,'data'),USERPROFILE:path.join(root,'data'),HF_HOME:path.join(root,'cache','huggingface'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PIP_NO_INDEX:'1',UV_OFFLINE:'1',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'});
}
async function* lines(stream,limit){
 let chunks=[],size=0;
 for await(const b of stream){
  let i=0;while(i<b.length){const n=b.indexOf(10,i),end=n<0?b.length:n;const part=b.subarray(i,end);size+=part.length;if(size>limit)throw fail('TTS protocol response exceeds limit',502);chunks.push(part);i=end+1;if(n>=0){yield Buffer.concat(chunks,size).toString('utf8');chunks=[];size=0;}}
 }
 if(size)throw fail('TTS truncated response',502);
}
export function createLocalPythonTTS({dataDir,runtimeProvider}={}){
 if(!dataDir||!runtimeProvider?.describe)throw new TypeError('Shared LocalPython runtime provider required');
 const root=path.resolve(dataDir,'ModelPackages','LocalPython'),alias=createSharedAliasLease({dataDir:root});
 const children=new Set();let operation=null,mutationPromise=null,closed=false;
 const assertOpen=()=>{if(closed)throw fail('LocalPython TTS closed',503);};
 async function readiness(){return (await runtimeProvider.describe()).runtimeReady===true;}
 async function ensure(){assertOpen();if(!await readiness())throw fail('Provision shared LocalPython runtime first',503);await fs.mkdir(path.join(root,'cache','temp'),{recursive:true});await fs.mkdir(path.join(root,'data'),{recursive:true});}
 function launch(op,args,base,signal){
  if(signal?.aborted)throw abort();
  const child=spawn(path.join(base,'runtime','python','python.exe'),['-I','-S','-B','-X','utf8','-u',HOST,'--root',base,op,...args],{cwd:base,env:environment(base),windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
  let killed=false,killPromise=Promise.resolve(),spawnError=null;
  child.stdin.on('error',()=>{});child.on('error',e=>{spawnError=e});
  const done=new Promise(resolve=>child.once('close',code=>resolve(code)));
  const terminate=()=>{
   if(killed)return killPromise;killed=true;
   if(child.exitCode===null&&child.pid&&process.platform==='win32'){
    killPromise=new Promise(resolve=>{const k=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});k.once('error',()=>{child.kill();resolve()});k.once('close',()=>{if(child.exitCode===null)child.kill();resolve()});});
   }else if(child.exitCode===null)child.kill();
   return killPromise;
  };
  signal?.addEventListener('abort',terminate,{once:true});if(signal?.aborted)terminate();
  const handle={child,done,terminate,async cleanup(){signal?.removeEventListener('abort',terminate);await terminate();await done;children.delete(handle)},error:()=>spawnError};
  children.add(handle);return handle;
 }
 async function single(op,args,signal){
  await ensure();const h=launch(op,args,root,signal);const timeout=setTimeout(()=>h.terminate(),900000);
  try{h.child.stdin.end();const input=[];for await(const line of lines(h.child.stdout,2*1024*1024)){if(input.length)throw fail('Invalid host response',502);input.push(line);}
   const code=await h.done;if(signal?.aborted)throw abort();if(h.error())throw fail('TTS runtime launch failed',503);let r;try{r=JSON.parse(input[0]);}catch{throw fail('TTS invalid host response',502);}
   if(code!==0||r.ok!==true)throw fail(String(r.error||'TTS host failed').slice(0,500),422);return r.result;
  }finally{clearTimeout(timeout);await h.cleanup();}
 }
 function claim(){assertOpen();if(operation)throw fail('LocalPython TTS is busy',409);const ctl=new AbortController();operation=ctl;return ctl;}
 function release(ctl){if(operation===ctl)operation=null;}
 async function exclusive(fn){const ctl=claim();try{mutationPromise=fn(ctl.signal);return await mutationPromise;}finally{mutationPromise=null;release(ctl)}}
 const provider={
  async describe(){assertOpen();if(!await readiness())return {id:'localpython',label:'LocalPython',runtimeReady:false,models:[],reason:'Provision shared LocalPython runtime first'};
   try{return {id:'localpython',label:'LocalPython',runtimeReady:true,models:(await single('list',[])).models};}catch(e){return {id:'localpython',label:'LocalPython',runtimeReady:true,models:[],reason:e.message};}},
  async inspect(file){return single('inspect',['--archive',await localFile(file)]);},
  async install(file,{sha256,trustExternalCode}={}){
   if(trustExternalCode!==true||!(/^[a-f0-9]{64}$/i.test(sha256||'')))throw fail('Approve exact package SHA-256 and external code trust');
   return exclusive(async signal=>{await ensure();const src=await localFile(file),stage=await fs.mkdtemp(path.join(root,'.tts-stage-'));try{const copy=path.join(stage,'package.lpmodel');await fs.copyFile(src,copy);if(signal.aborted)throw abort();return await single('install',['--archive',copy,'--sha256',sha256.toLowerCase()],signal);}finally{await fs.rm(stage,{recursive:true,force:true})}});
  },
  async uninstall(model){return exclusive(signal=>single('uninstall',modelArgs(model),signal));},
  async *synthesizeChunks({model,voice,textSegments,speed=1,seed=100,controlsForSegment,signal}={}){
   if(typeof speed!=='number'||!Number.isFinite(speed)||speed<0.5||speed>5)throw fail('TTS speed must be between 0.5 and 5.0');
   if(!Number.isSafeInteger(seed)||seed<0||seed>2147483647)throw fail('Invalid TTS seed');
   const args=modelArgs(model);if(typeof voice!=='string'||!(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(voice)))throw fail('Select a valid voice');
   const ctl=claim(),combined=signal?AbortSignal.any([signal,ctl.signal]):ctl.signal;let h=null,acquired=false,cleanupPromise;
   const cleanup=()=>cleanupPromise??=(async()=>{if(h)await h.cleanup();if(acquired){alias.release();acquired=false;}release(ctl);})();
   // Cancel also when the iterator is suspended after a yielded chunk.
   const onAbort=()=>{cleanup().catch(()=>{});};
   try{
    await ensure();if(combined.aborted)throw abort();
    // STT and TTS use the same installation-owned alias record. If STT owns
    // the alias, TTS fails busy instead of stealing or unmapping its drive.
    const base=process.platform==='win32'?alias.acquire():root;acquired=process.platform==='win32';
    h=launch('synthesize',[...args,'--voice',voice],base,combined);
    combined.addEventListener('abort',onAbort,{once:true});if(combined.aborted)onAbort();
    const reader=lines(h.child.stdout,44_000_000)[Symbol.asyncIterator]();
    for await(const segment of textSegments){
      if(combined.aborted)throw abort();if(typeof segment!=='string'||!segment.trim()||Array.from(segment).length>5000)throw fail('Invalid speech segment');
      const controls=controlsForSegment?.(),effectiveSpeed=controls?.speed??speed,effectiveSeed=controls?.seed??seed;
      if(!Number.isFinite(effectiveSpeed)||effectiveSpeed<.5||effectiveSpeed>5||!Number.isSafeInteger(effectiveSeed)||effectiveSeed<0||effectiveSeed>2147483647)throw fail('Invalid TTS speed or seed');
      const req=JSON.stringify({text:segment,speed:effectiveSpeed,seed:effectiveSeed})+'\n';if(Buffer.byteLength(req)>19000)throw fail('Speech segment exceeds worker protocol bound');
      if(!h.child.stdin.write(req,'utf8'))await once(h.child.stdin,'drain',{signal:combined});
      const timer=setTimeout(()=>h.terminate(),600000);let next;try{next=await reader.next()}finally{clearTimeout(timer)}
      if(combined.aborted)throw abort();if(next.done)throw fail('TTS worker ended unexpectedly',502);const res=JSON.parse(next.value);
      if(res.ok!==true)throw fail(String(res.error||'TTS failed').slice(0,500),422);
      const pcm=Buffer.from(res.pcm,'base64');if(!Number.isInteger(res.sampleRate)||res.sampleRate<8000||res.sampleRate>96000||!pcm.length||pcm.length%2||pcm.length>32_000_000)throw fail('Invalid TTS audio',502);
      yield {sampleRate:res.sampleRate,pcm,...(controls?{speechControls:controls}:{})};
    }
    h.child.stdin.end();const timer=setTimeout(()=>h.terminate(),10000);try{const code=await h.done;if(code!==0)throw fail('TTS worker shutdown failed',502)}finally{clearTimeout(timer)}
   }finally{combined.removeEventListener('abort',onAbort);await cleanup();}
  },
  async close(){closed=true;operation?.abort();await Promise.allSettled([...children].map(c=>c.cleanup()).concat(mutationPromise?[mutationPromise]:[]));alias.release();}
 };
 return attachLocalPythonResident(provider,{dataDir,kind:'tts'});
}
