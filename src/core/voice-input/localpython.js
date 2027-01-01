import fs from 'node:fs/promises';
import {constants as FS,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {validateWav} from './wav.js';
import {createSharedAliasLease,releaseStaleAlias} from './localpython-host/drive-alias.mjs';
import {attachLocalPythonResident} from './resident-provider.js';
import {LOCALPYTHON_RUNTIME_TERMS} from './runtime-terms.js';

const HERE=path.dirname(fileURLToPath(import.meta.url));
const HOST=path.join(HERE,'localpython-host','host.py');
const BOOTSTRAP=path.join(HERE,'localpython-host','worker_bootstrap.py');
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const abortError=()=>Object.assign(new Error('LocalPython operation aborted'),{name:'AbortError',status:499});
const MODEL_ID=/^([a-z][a-z0-9-]{1,39})@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
function parseModel(value){const m=typeof value==='string'&&MODEL_ID.exec(value);if(!m)throw fail('Invalid LocalPython model id; expected package-id@version');return ['--id',m[1],'--version',m[2]];}
async function statRegular(file){try{const s=await fs.lstat(file);return s.isFile()&&!s.isSymbolicLink()?s:null;}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function requireLocalFile(file,extension=''){
 if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||(extension&&!file.toLowerCase().endsWith(extension)))throw fail('Choose an absolute local '+extension+' file');
 const s=await statRegular(file);if(!s||!s.size||s.size>12_000_000_000)throw fail('Selected local file is missing, unsafe or oversized');
 return path.resolve(file);
}
async function verifyTree(root,budget,signal){
 if(signal?.aborted)throw abortError();const st=await fs.lstat(root);
 if(st.isSymbolicLink())throw fail('Runtime source contains a link');
 if(st.isDirectory()){for(const name of await fs.readdir(root))await verifyTree(path.join(root,name),budget,signal);}
 else if(st.isFile()){budget.files++;budget.bytes+=st.size;if(budget.files>50000||budget.bytes>2_000_000_000)throw fail('Runtime copy exceeds safety bounds');}
 else throw fail('Runtime source contains an unsupported file type');
}
async function hashFile(file){
 const hash=createHash('sha256');for await(const block of createReadStream(file))hash.update(block);return hash.digest('hex');
}
async function runtimeManifest(source,{required=false,signal}={}){
 const manifestFile=path.join(source,'runtime-manifest.json'),stat=await statRegular(manifestFile);
 if(!stat){if(required)throw fail('Bundled runtime-manifest.json is required');return null;}
 if(stat.size>8*1024*1024)throw fail('Runtime manifest is too large');
 let m,manifestBytes;try{manifestBytes=await fs.readFile(manifestFile);m=JSON.parse(manifestBytes.toString('utf8'));}catch{throw fail('Invalid runtime-manifest.json');}
 if(m?.format!=='nori.localpython.runtime-source'||m.version!==1||!Array.isArray(m.files)||!m.files.length||m.files.length>50000)throw fail('Unsupported LocalPython runtime manifest');
 const rows=new Map();let total=0;
 for(const row of m.files){
   const name=row?.path;
   if(typeof name!=='string'||name.length>500||name.includes('\\')||name.includes(':')||name.split('/').some(p=>!p||p==='.'||p==='..')||
      !(/^(python|docs)\/.+/.test(name)||['tools/uv.exe','tools/RUNTIME_LICENSES_TH.md'].includes(name))||
      !Number.isSafeInteger(row.size)||row.size<0||!/^([a-f0-9]{64})$/.test(row.sha256)||rows.has(name.toLowerCase()))throw fail('Unsafe or duplicate runtime manifest entry');
   rows.set(name.toLowerCase(),row);total+=row.size;
 }
 if(total>2_000_000_000||!rows.has('python/python.exe')||!rows.has('tools/uv.exe'))throw fail('Runtime manifest missing required binaries or exceeds limits');
 const found=new Set();
 async function visit(folder,prefix=''){
   for(const name of await fs.readdir(folder)){
     if(signal?.aborted)throw abortError();const file=path.join(folder,name),rel=prefix+name;if(rel==='runtime-manifest.json')continue;
     const st=await fs.lstat(file);if(st.isSymbolicLink())throw fail('Runtime source contains a link');
     if(st.isDirectory()){await visit(file,rel+'/');continue;}
     const row=rows.get(rel.toLowerCase());if(!st.isFile()||!row||row.path!==rel||row.size!==st.size||found.has(rel.toLowerCase())||await hashFile(file)!==row.sha256)throw fail('Runtime manifest SHA-256 or file set mismatch: '+rel);
     found.add(rel.toLowerCase());
   }
 }
 await visit(source);if(found.size!==rows.size)throw fail('Runtime manifest references missing files');
 const sha256=createHash('sha256').update(manifestBytes).digest('hex');if(await hashFile(manifestFile)!==sha256)throw fail('Runtime manifest changed during verification');return {manifest:m,sha256};
}
export async function verifyLocalPythonRuntimeSource(sourceDir,{signal}={}){
 const source=path.resolve(sourceDir);const stat=await fs.lstat(source);if(!stat.isDirectory()||stat.isSymbolicLink())throw fail("Unsafe LocalPython runtime source");
 const r=await runtimeManifest(source,{required:true,signal});return {verified:true,files:r.manifest.files.length,bytes:r.manifest.files.reduce((n,row)=>n+row.size,0),manifestSha256:r.sha256,python:r.manifest.python,uv:r.manifest.uv,rights:r.manifest.rights};
}
async function verifyRuntimeCopy(stage,record,signal){
 if(!record)return;
 for(const row of record.manifest.files){if(signal?.aborted)throw abortError();const file=path.join(stage,...row.path.split('/')),st=await statRegular(file);
  if(!st||st.size!==row.size||await hashFile(file)!==row.sha256)throw fail('Copied runtime failed SHA-256 verification: '+row.path);}
}

function localEnv(root){
 const env={};
 for(const key of ['SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','SystemDrive','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'])if(process.env[key])env[key]=process.env[key];
 const system=process.env.SystemRoot||'C:\\Windows';env.PATH=[path.join(system,'System32'),system].join(path.delimiter);
 Object.assign(env,{TEMP:path.join(root,'cache','temp'),TMP:path.join(root,'cache','temp'),HOME:path.join(root,'data'),USERPROFILE:path.join(root,'data'),HF_HOME:path.join(root,'cache','huggingface'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PIP_NO_INDEX:'1',UV_OFFLINE:'1',UV_PYTHON_DOWNLOADS:'never',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'});
 return env;
}
export function releaseStaleLocalPythonAlias({dataDir}){return releaseStaleAlias({dataDir:path.resolve(dataDir,'ModelPackages','LocalPython')});}
export function createLocalPython({dataDir}={}){
 if(!dataDir)throw new TypeError('LocalPython dataDir required');
 const root=path.resolve(dataDir,'ModelPackages','LocalPython');
 const runtimeRoot=path.join(root,'runtime'),python=path.join(runtimeRoot,'python','python.exe'),uv=path.join(runtimeRoot,'tools','uv.exe'),marker=path.join(runtimeRoot,'.nori-localpython-runtime.json');
 const children=new Map();
 const alias=createSharedAliasLease({dataDir:root});
 let closed=false,mutation=null;
 const check=()=>{if(closed)throw fail('LocalPython is closed',503);};
 async function ensureRoot(){
   check();await fs.mkdir(root,{recursive:true});if((await fs.lstat(root)).isSymbolicLink())throw fail('Unsafe LocalPython data root');
   await fs.mkdir(path.join(root,'cache','temp'),{recursive:true});await fs.mkdir(path.join(root,'data'),{recursive:true});
 }
 function run(command,args,{signal,input,timeout=900000,maxOutput=2*1024*1024,executionRoot=root}={}){
   check();if(signal?.aborted)return Promise.reject(abortError());
   return new Promise((resolve,reject)=>{
     let stdout=[],stderr=[],bytes=0,errBytes=0,finalError=null,finished=false,killer=null;
     const child=spawn(command,args,{cwd:executionRoot,env:localEnv(executionRoot),shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
     const completion=new Promise(done=>{
       function terminate(error){
         if(finalError)return;finalError=error;
         if(child.pid&&process.platform==='win32'){
          const kill=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore'});
          killer=kill;kill.once('error',()=>{try{child.kill();}catch{}});kill.once('exit',()=>{if(child.exitCode===null)try{child.kill();}catch{}});
         }else try{child.kill();}catch{}
       }
       const onAbort=()=>terminate(abortError()),timer=setTimeout(()=>terminate(fail('LocalPython operation timed out',504)),timeout);
       signal?.addEventListener('abort',onAbort,{once:true});
       children.set(child,{terminate,completion:done});
       function finish(error,code){
         if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);children.delete(child);
         const deliver=()=>{done();const reason=finalError||error;if(reason)reject(reason);else resolve({code,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8')});};
         if(killer&&killer.exitCode===null&&killer.pid)killer.once('close',deliver);else deliver();
       }
       child.stdout.on('data',b=>{bytes+=b.length;if(bytes>maxOutput)terminate(fail('LocalPython response exceeds output limit',502));else stdout.push(b);});
       child.stderr.on('data',b=>{errBytes+=b.length;if(errBytes<=16384)stderr.push(b);});
       child.stdin.on('error',()=>{});child.once('error',e=>finish(fail('Could not start LocalPython runtime: '+e.code,503)));child.once('close',code=>finish(null,code));
       if(signal?.aborted)onAbort();
       child.stdin.end(input||undefined);
     });
     // Replace the map's completion signal with a promise for close().
     const item=children.get(child);if(item)item.completion=completion;
   });
 }
 async function runtimeReady(){
   try{if(!await statRegular(python)||!await statRegular(uv)||!await statRegular(marker))return false;
    if((await fs.lstat(runtimeRoot)).isSymbolicLink()||(await fs.lstat(path.dirname(python))).isSymbolicLink()||(await fs.lstat(path.dirname(uv))).isSymbolicLink())return false;
    const record=JSON.parse(await fs.readFile(marker,'utf8'));
    return record.format==='nori.localpython.runtime'&&record.python==='3.11:64';
   }catch{return false;}
 }
 async function host(operation,args=[],options={}){
   await ensureRoot();if(!await runtimeReady())throw fail('Provision the optional LocalPython runtime first',503);
   const needsAlias=operation==='transcribe'&&process.platform==='win32';
   const executionRoot=needsAlias?alias.acquire():root;
   let result;
   try{result=await run(path.join(executionRoot,'runtime','python','python.exe'),['-I','-S','-B','-X','utf8','-u',HOST,'--root',executionRoot,operation,...args],{...options,executionRoot});}
   finally{if(needsAlias)alias.release();}
   let reply;try{reply=JSON.parse(result.stdout);}catch{throw fail('LocalPython host returned invalid JSON (exit '+result.code+')',502);}
   if(reply.ok!==true||result.code!==0)throw fail(String(reply.error||'LocalPython host failed').slice(0,500),422);
   return reply.result;
 }
 async function exclusive(fn){
   check();if(mutation)throw fail('LocalPython is busy',409);
   const ctl=new AbortController();const state={ctl,promise:null};mutation=state;
   try{state.promise=fn(ctl.signal);return await state.promise;}finally{if(mutation===state)mutation=null;}
 }
 const provider={
  async describe(){
   check();const ready=await runtimeReady();
   if(!ready)return {id:'localpython',label:'LocalPython',runtimeReady:false,models:[],reason:'Optional portable CPython 3.11 x64 and uv runtime not provisioned'};
   try{return {id:'localpython',label:'LocalPython',runtimeReady:true,models:(await host('list')).models};}
   catch(error){return {id:'localpython',label:'LocalPython',runtimeReady:true,models:[],reason:error.message};}
  },
  async provisionRuntime(sourceDir,{verifyManifest=false,acceptedRuntimeTerms}={}){return exclusive(async signal=>{
   await ensureRoot();
   if(typeof sourceDir!=='string'||!path.isAbsolute(sourceDir)||sourceDir.startsWith('\\\\'))throw fail('Select an absolute local portable runtime folder');
   const source=path.resolve(sourceDir);if(source.toLowerCase()===root.toLowerCase()||source.toLowerCase().startsWith(root.toLowerCase()+path.sep))throw fail('Select a separate trusted portable runtime source directory');
   if(!await statRegular(path.join(source,'python','python.exe'))||!await statRegular(path.join(source,'tools','uv.exe')))throw fail('Source must contain python/python.exe and tools/uv.exe');
   if((await fs.lstat(source)).isSymbolicLink()||(await fs.lstat(path.join(source,'tools'))).isSymbolicLink())throw fail('Unsafe portable runtime source');
   if(await runtimeReady())return {runtimeReady:true,alreadyProvisioned:true};
   const verifiedSource=await runtimeManifest(source,{required:verifyManifest,signal});
   const termsVersion=verifiedSource?.manifest?.rights?.termsVersion??(verifyManifest?LOCALPYTHON_RUNTIME_TERMS.version:undefined);
   if(termsVersion!==undefined&&(termsVersion!==LOCALPYTHON_RUNTIME_TERMS.version||acceptedRuntimeTerms!==termsVersion))throw fail('Accept the current Microsoft runtime terms before provisioning the bundled LocalPython runtime',403);
   try{await fs.lstat(runtimeRoot);throw fail('Existing incomplete runtime folder; inspect it before provisioning');}catch(e){if(e.code!=='ENOENT')throw e;}
   const budget={files:0,bytes:0};await verifyTree(path.join(source,'python'),budget,signal);
   const stage=await fs.mkdtemp(path.join(root,'.runtime-stage-'));
   try{
     await fs.cp(path.join(source,'python'),path.join(stage,'python'),{recursive:true,errorOnExist:true,force:false,dereference:false});
     await fs.mkdir(path.join(stage,'tools'));await fs.copyFile(path.join(source,'tools','uv.exe'),path.join(stage,'tools','uv.exe'),FS.COPYFILE_EXCL);
     await fs.copyFile(BOOTSTRAP,path.join(stage,'tools','worker_bootstrap.py'),FS.COPYFILE_EXCL);
     const license=path.join(source,'tools','RUNTIME_LICENSES_TH.md');if(await statRegular(license))await fs.copyFile(license,path.join(stage,'tools','RUNTIME_LICENSES_TH.md'),FS.COPYFILE_EXCL);
     if(verifiedSource){if(verifiedSource.manifest.files.some(f=>f.path.startsWith('docs/')))await fs.cp(path.join(source,'docs'),path.join(stage,'docs'),{recursive:true,errorOnExist:true,force:false,dereference:false});await verifyRuntimeCopy(stage,verifiedSource,signal);await fs.copyFile(path.join(source,'runtime-manifest.json'),path.join(stage,'source-runtime-manifest.json'),FS.COPYFILE_EXCL);if(await hashFile(path.join(stage,'source-runtime-manifest.json'))!==verifiedSource.sha256)throw fail('Runtime manifest changed during copy');}
     await verifyTree(stage,{files:0,bytes:0},signal);
     if(signal.aborted)throw abortError();
     const p=await run(path.join(stage,'python','python.exe'),['-I','-S','-B','-c',"import sys,struct; print('%s.%s:%s' % (sys.version_info.major,sys.version_info.minor,struct.calcsize('P')*8))"],{signal,timeout:15000});
     if(p.code!==0||p.stdout.trim()!=='3.11:64')throw fail('Portable runtime must be CPython 3.11 x64');
     const u=await run(path.join(stage,'tools','uv.exe'),['--version'],{signal,timeout:15000});
     if(u.code!==0||!/^uv\s+\d+\.\d+/.test(u.stdout.trim()))throw fail('Portable uv executable is not ready');
     const packageVendor=path.join(stage,'python','Lib','site-packages','pip','_vendor','packaging','__init__.py');
     if(!await statRegular(packageVendor))throw fail('Portable Python must include pinned pip vendor packaging metadata support');
     await fs.writeFile(path.join(stage,'.nori-localpython-runtime.json'),JSON.stringify({format:'nori.localpython.runtime',python:p.stdout.trim(),uv:u.stdout.trim(),sourceManifestSha256:verifiedSource?.sha256||null,...(termsVersion?{runtimeTerms:{version:termsVersion,acceptedAt:new Date().toISOString()}}:{})})+'\n',{flag:'wx'});
     await fs.rename(stage,runtimeRoot);return {runtimeReady:true,python:p.stdout.trim(),uv:u.stdout.trim(),manifestVerified:!!verifiedSource};
   }finally{await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});}
  });},
  async inspect(archivePath){const file=await requireLocalFile(archivePath,'.lpmodel');return host('inspect',['--archive',file]);},
  async install(archivePath,{sha256,trustExternalCode}={}){
   if(trustExternalCode!==true)throw fail('Explicit external worker code trust is required');
   if(typeof sha256!=='string'||!/^[a-f0-9]{64}$/i.test(sha256))throw fail('Approved package SHA-256 is required');
   return exclusive(async signal=>{
    await ensureRoot();const file=await requireLocalFile(archivePath,'.lpmodel');
    // Copy to installation-owned staging before validating approved digest; a
    // change at the original user-selected source cannot replace the approved bytes.
    const stage=await fs.mkdtemp(path.join(root,'.package-stage-'));
    try{const copy=path.join(stage,'package.lpmodel');await fs.copyFile(file,copy,FS.COPYFILE_EXCL);
      if(signal.aborted)throw abortError();
      return await host('install',['--archive',copy,'--sha256',sha256.toLowerCase()],{signal});
    }finally{await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});}
   });
  },
  async uninstall(modelId){const args=parseModel(modelId);return exclusive(signal=>host('uninstall',args,{signal}));},
  async transcribe({model,wav,signal}={}){
   const args=parseModel(model);
   if(signal?.aborted)throw abortError();
   const canonical=validateWav(wav).bytes;
   // Avoid launching several memory-heavy external models in parallel or
   // uninstalling the active model. Link request abort with provider close.
   return exclusive(async internal=>{
     const combined=signal?AbortSignal.any([signal,internal]):internal;if(combined.aborted)throw abortError();
     const result=await host('transcribe',args,{input:canonical,signal:combined,timeout:600000});
     if(typeof result.text!=='string')throw fail('Invalid LocalPython transcript',502);return result.text;
   });
  },
  async close(){
    closed=true;const state=mutation;state?.ctl.abort();
    const running=[...children.values()];for(const c of running)c.terminate(abortError());
    await Promise.allSettled([...running.map(x=>x.completion),...(state?.promise?[state.promise]:[])]);
  }
 };
 return attachLocalPythonResident(provider,{dataDir,kind:'stt'});
}
