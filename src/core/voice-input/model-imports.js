import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const types={localonnx:{extension:'.onnxmodel',max:2_000_000_000},localpython:{extension:'.lpmodel',max:12_000_000_000},'localpython-tts':{extension:'.lpmodel',max:12_000_000_000},'localpython-models':{extension:'.lpmodel',max:12_000_000_000}};
const TTL=30*60*1000;
export function createModelPackageImports({dataDir,managerFor}){
 const base=path.join(dataDir,'ModelPackages','.inbox'),previews=new Map(),work=new Set();let closed=false;
 const providerType=p=>{if(!Object.hasOwn(types,p))throw fail('Unsupported package provider',404);return types[p];};
 const safePath=(provider,file)=>{const t=providerType(provider);if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||path.extname(file).toLowerCase()!==t.extension)throw fail('Choose a local '+t.extension+' file');const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>t.max)throw fail('Invalid or oversized model package',413);return file;};
 function cleanup(entry){clearTimeout(entry.timer);if(entry.folder)fs.rmSync(entry.folder,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
 function drop(token){const e=previews.get(token);if(!e)return false;if(e.installing)throw fail('Package installation in progress',409);previews.delete(token);cleanup(e);return true;}
 function claim(provider,token){providerType(provider);const entry=previews.get(token);if(!entry||entry.provider!==provider)throw fail('Model package preview expired or not found',404);return entry;}
 const family=p=>p.startsWith('localpython')?'localpython':p;
 function reserve(provider,retain=false){if(closed)throw fail('Model package service closed',503);if([...previews.values()].some(e=>family(e.provider)===family(provider)&&e.installing)||[...work].some(w=>family(w.provider)===family(provider)))throw fail('Model package operation in progress',409);if(retain){if([...previews.values()].filter(e=>e.provider===provider).length>=32)throw fail('Maximum 32 selected packages',413);}else for(const [key,e] of previews)if(e.provider===provider)drop(key);}
 async function tracked(provider,fn){const ctl=new AbortController(),w={provider,ctl,promise:null};work.add(w);try{w.promise=fn(ctl.signal);return await w.promise;}finally{work.delete(w);}}
 function remember(provider,file,preview,folder){if(closed)throw fail('Model package service closed',503);if(!preview||typeof preview.sha256!=='string'||!/^[0-9a-f]{64}$/i.test(preview.sha256))throw fail('Invalid model inspection result',502);const token=crypto.randomUUID();const entry={provider,file,preview,folder,installing:false,timer:setTimeout(()=>{try{drop(token);}catch{}},TTL)};entry.timer.unref();previews.set(token,entry);return {token,preview};}
 function makeFolder(){fs.mkdirSync(base,{recursive:true});for(const p of [path.dirname(base),base])if(fs.lstatSync(p).isSymbolicLink())throw fail('Unsafe model inbox path');return fs.mkdtempSync(path.join(base,'upload-'));}
 return {
  describe:provider=>{providerType(provider);return managerFor(provider).describe();},
  async inspectLocal(provider,file,{retain=false}={}){reserve(provider,retain);file=safePath(provider,file);return tracked(provider,async()=>remember(provider,file,await managerFor(provider).inspect(file),null));},
  async upload(provider,stream,filename,declared,signal,{retain=false}={}){
   reserve(provider,retain);const t=providerType(provider);
   if(typeof filename!=='string'||path.extname(filename).toLowerCase()!==t.extension||filename.includes('/')||filename.includes('\\'))throw fail('Choose a '+t.extension+' package');
   if(declared&&(!Number.isSafeInteger(Number(declared))||Number(declared)>t.max||Number(declared)<1))throw fail('Model archive exceeds upload limit',413);
   return tracked(provider,async internal=>{
    const folder=makeFolder(),file=path.join(folder,'incoming'+t.extension);let transferred=0,retained=false;
    try{
     const joined=signal?AbortSignal.any([signal,internal]):internal;
     if(declared){try{const st=fs.statfsSync(folder);if(Number(st.bavail)*Number(st.bsize)<Number(declared)+16_000_000)throw fail('Insufficient disk space for package upload',507);}catch(e){if(e.status)throw e;}}
     await pipeline(stream,new Transform({transform(chunk,enc,cb){transferred+=chunk.length;if(transferred>t.max)cb(fail('Model archive exceeds upload limit',413));else cb(null,chunk);}}),fs.createWriteStream(file,{flags:'wx'}),{signal:joined});
     if(declared&&Number(declared)!==transferred)throw fail('Incomplete package upload',400);
     const preview=await managerFor(provider).inspect(file);joined.throwIfAborted();const result=remember(provider,file,preview,folder);retained=true;return result;
    }finally{if(!retained)fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
   });
  },
  async install(provider,token,trustExternalCode){const entry=claim(provider,token);if([...work].some(w=>family(w.provider)===family(provider))||entry.installing)throw fail('Package installation in progress',409);if(entry.preview.requiresTrust&&trustExternalCode!==true)throw fail('Explicit trust of external Worker code required',403);entry.installing=true;clearTimeout(entry.timer);
   try{const result=await tracked(provider,()=>managerFor(provider).install(entry.file,{sha256:entry.preview.sha256,trustExternalCode:entry.preview.requiresTrust&&trustExternalCode===true,preview:entry.preview}));previews.delete(token);cleanup(entry);return result;}
   catch(e){entry.installing=false;entry.timer=setTimeout(()=>{try{drop(token);}catch{}},TTL);entry.timer.unref();throw e;}
  },
  async installBatch(provider,items,trustExternalCode){
   providerType(provider);if(closed)throw fail('Model package service closed',503);if(!Array.isArray(items)||!items.length||items.length>32||new Set(items.map(x=>x?.token)).size!==items.length)throw fail('Select 1–32 distinct packages');
   if([...work].some(w=>family(w.provider)===family(provider)))throw fail('Model package operation in progress',409);
   const entries=items.map(item=>({item,entry:claim(provider,item.token)}));
   if(entries.some(({entry})=>entry.installing))throw fail('Package installation in progress',409);
   if(entries.some(({entry})=>entry.preview.requiresTrust)&&trustExternalCode!==true)throw fail('Explicit trust of external Worker code required',403);
   for(const {entry} of entries){entry.installing=true;clearTimeout(entry.timer);}
   return tracked(provider,async signal=>{const results=[];try{for(const {item,entry} of entries){
    const name=String(item.name||'Model package').slice(0,240);
    if(signal.aborted){results.push({name,status:'cancelled',error:'Installation cancelled'});continue;}
    try{const result=await managerFor(provider).install(entry.file,{sha256:entry.preview.sha256,trustExternalCode:entry.preview.requiresTrust&&trustExternalCode===true,preview:entry.preview});results.push({name,status:'installed',result});}
    catch(error){results.push({name,status:'failed',error:String(error.message||error).slice(0,500)});}
   }return {results};}finally{for(const {item,entry} of entries){previews.delete(item.token);cleanup(entry);}}});
  },
  cancel(provider,token){claim(provider,token);drop(token);return {cancelled:true};},
  async uninstall(provider,model){providerType(provider);if([...work].some(w=>family(w.provider)===family(provider)))throw fail('Model package operation in progress',409);return tracked(provider,()=>managerFor(provider).uninstall(model));},
  async provision(provider,source,verifyManifest=false,acceptedRuntimeTerms){if(!['localpython','localpython-tts','localpython-models'].includes(provider))throw fail('This provider does not need Python runtime',400);reserve(provider);return tracked(provider,()=>managerFor(provider).provisionRuntime(source,{verifyManifest,acceptedRuntimeTerms}));},
  async close(){closed=true;for(const w of work)w.ctl.abort();await Promise.allSettled([...work].map(w=>w.promise));for(const [token,e] of previews){previews.delete(token);cleanup(e);}}
 };
}
