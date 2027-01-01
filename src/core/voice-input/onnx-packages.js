import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
const fail=(message,status=422)=>Object.assign(new Error(message),{status});
export const MAX_ONNX_ARCHIVE_BYTES=2_000_000_000;
const FORMAT='nori.model-package',VERSION=1,MARKER='.nori-onnx-model.json',ID=/^[a-z][a-z0-9-]{1,63}$/,VER=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/,HASH=/^[a-f0-9]{64}$/;
const record=x=>x&&typeof x==='object'&&!Array.isArray(x),strict=(x,keys)=>record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const text=(x,n=512)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\u0000-\u001f]/.test(x);
const OFFLINE_ADAPTERS=Object.freeze({
 'visai-openspeech-ctc-offline-v1':Object.freeze({model:'assets/encoder5.int8.onnx',spec:'assets/spec.json',tokenizer:'assets/tokenizer.model'}),
 'pathumma-rnnt-offline-v1':Object.freeze({model:'assets/onnx/encoder_int8.onnx',decoder:'assets/onnx/decoder_joint.onnx',filterbank:'assets/mel_fb.npy',tokenizer:'assets/tokenizer.model'}),
 'typhoon-nemo-transducer-offline-v1':Object.freeze({model:'assets/encoder.int8.onnx',decoder:'assets/decoder.int8.onnx',joiner:'assets/joiner.int8.onnx',tokenizer:'assets/tokens.txt'})
});
const OFFLINE_FILES=new Set(Object.values(OFFLINE_ADAPTERS).flatMap(Object.values));

function asset(name){
 if(typeof name!=='string'||name.length>200||name.includes('\\')||name.includes(':')||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..'||p.startsWith('.')||/[<>"|?*\u0000-\u001f ]$/.test(p)||/[<>"|?*\u0000-\u001f]/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw fail('Unsafe archive entry path');
 if(OFFLINE_FILES.has(name)||['assets/model.int8.onnx','assets/stream.int8.onnx','assets/read.int8.onnx','assets/config.json','assets/encoder_chunk_c5.int8.onnx','assets/frontend.fp32.onnx','assets/spec.json','assets/tokenizer.model'].includes(name)||/^(LICENSE|NOTICE|README)(?:\.[a-z0-9]+)?$/i.test(name)||/^licenses\/[a-z0-9][a-z0-9_.-]{0,120}\.(?:txt|md|json)$/i.test(name))return name;
 throw fail('Unsupported data-only model package file: '+name);
}
function validate(m){
 if(!strict(m,['format','format_version','package','runtime','rights','files'])||m.format!==FORMAT||m.format_version!==VERSION)throw fail('Unsupported LocalONNX package manifest');
 const p=m.package,r=m.runtime,rights=m.rights;
 if(!strict(p,['id','version','kind','title','languages'])||!ID.test(p.id)||!VER.test(p.version)||p.kind!=='stt'||!text(p.title,180)||!Array.isArray(p.languages)||!p.languages.length||p.languages.length>256||p.languages.some(s=>typeof s!=='string'||! /^[a-z]{2,3}(?:-[A-Za-z]{2,8})?$/.test(s)))throw fail('Invalid model identity or languages');
 const paxaStream=r?.adapter==='paxa-poopeyasr-stream-v1',visai=r?.adapter==='visai-openspeech-ctc-stream-v1',streaming=paxaStream||visai;
 const offline=Object.hasOwn(OFFLINE_ADAPTERS,r?.adapter)?OFFLINE_ADAPTERS[r.adapter]:null;
 if(offline){
  if(!strict(r,['provider','adapter',...Object.keys(offline)])||r.provider!=='localonnx'||Object.entries(offline).some(([k,v])=>r[k]!==v))throw fail('Unsupported LocalONNX offline adapter graph or metadata path');
 }else{
 if(!strict(r,visai?['provider','adapter','model','frontend','spec','tokenizer']:paxaStream?['provider','adapter','model','stream','reader']:['provider','adapter','model'])||r.provider!=='localonnx'||(!streaming&&r.adapter!=='paxa-poopeyasr-ctc-v1')||(visai?(r.model!=='assets/encoder_chunk_c5.int8.onnx'||r.frontend!=='assets/frontend.fp32.onnx'||r.spec!=='assets/spec.json'||r.tokenizer!=='assets/tokenizer.model'):r.model!=='assets/model.int8.onnx')||(paxaStream&&(r.stream!=='assets/stream.int8.onnx'||r.reader!=='assets/read.int8.onnx')))throw fail('Unsupported LocalONNX adapter');
 }
 if(!strict(rights,['spdx','url','attribution','source','review_status','usage'])||!['spdx','url','attribution','source'].every(k=>text(rights[k],1200))||!['review_required','verified','user_provided'].includes(rights.review_status)||!['personal-only','commercial-allowed','review-required'].includes(rights.usage))throw fail('Invalid model rights metadata');
 if(!record(m.files)||Object.keys(m.files).length<2||Object.keys(m.files).length>48||!Object.hasOwn(m.files,r.model)||!Object.keys(m.files).some(n=>/^LICENSE(?:\.|$)|^licenses\//i.test(n)))throw fail('Missing model or license file declarations');
 const graphs=offline?Object.values(offline).filter(n=>n.endsWith('.onnx')):[r.model,...(paxaStream?[r.stream,r.reader]:visai?[r.frontend]:[])],required=offline?Object.values(offline):visai?[...graphs,r.spec,r.tokenizer]:paxaStream?[...graphs,'assets/config.json']:graphs,allowed=new Set([...required,...(!visai&&!offline?['assets/config.json']:[])]);
 if(!required.every(n=>Object.hasOwn(m.files,n)))throw fail('Missing streaming model graph or configuration');
 if(Object.keys(m.files).some(n=>n.startsWith('assets/')&&!allowed.has(n)))throw fail('Model graph or data does not belong to this streaming adapter');
 let total=0;const seen=new Set();for(const [name,v] of Object.entries(m.files)){asset(name);if(seen.has(name.toLowerCase())||!strict(v,['sha256','size'])||!HASH.test(v.sha256)||!Number.isSafeInteger(v.size)||v.size<1||v.size>MAX_ONNX_ARCHIVE_BYTES)throw fail('Invalid model file declaration');seen.add(name.toLowerCase());total+=v.size;if(!graphs.includes(name)&&v.size>2_000_000)throw fail('Model metadata too large');}
 if(total>MAX_ONNX_ARCHIVE_BYTES)throw fail('Model package exceeds maximum size',413);return m;
}
function diskHash(file){const h=crypto.createHash('sha256');const fd=fs.openSync(file,'r');try{const b=Buffer.alloc(1024*1024);for(;;){const n=fs.readSync(fd,b,0,b.length,null);if(!n)break;h.update(b.subarray(0,n));}return h.digest('hex');}finally{fs.closeSync(fd);}}
async function hashFile(file){const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(file))h.update(b);return h.digest('hex');}
function packageStat(file){if(typeof file!=='string'||path.extname(file).toLowerCase()!=='.onnxmodel')throw fail('Choose a .onnxmodel package',400);const st=fs.lstatSync(file);if(!st.isFile()||st.size<22||st.size>MAX_ONNX_ARCHIVE_BYTES)throw fail('Invalid or oversized model package',413);return st;}
function openZip(file){return new Promise((resolve,reject)=>require('yauzl').open(file,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true},(err,zip)=>err?reject(err):resolve(zip)));}
function next(zip){return new Promise((resolve,reject)=>{const cleanup=()=>{zip.off('entry',entry);zip.off('end',end);zip.off('error',err);};const entry=e=>{cleanup();resolve(e);},end=()=>{cleanup();resolve(null);},err=e=>{cleanup();reject(e);};zip.once('entry',entry);zip.once('end',end);zip.once('error',err);zip.readEntry();});}
function streamEntry(zip,e){return new Promise((resolve,reject)=>zip.openReadStream(e,(err,s)=>err?reject(err):resolve(s)));}
async function scan(file,destination=null){
 packageStat(file);const zip=await openZip(file);let manifest=null,count=0,total=0;const seen=new Set();try{
  if(zip.entryCount<3||zip.entryCount>49)throw fail('Invalid model archive entry count');
  for(let e; (e=await next(zip));){const n=e.fileName,mode=(e.externalFileAttributes>>>16)&0xf000;if(mode!==0&&mode!==0x8000||e.generalPurposeBitFlag&1||![0,8].includes(e.compressionMethod)||e.uncompressedSize>MAX_ONNX_ARCHIVE_BYTES||e.uncompressedSize>Math.max(1,e.compressedSize)*1500)throw fail('Unsafe or oversized archive entry');
   if(seen.has(n.toLowerCase()))throw fail('Duplicate package entry');seen.add(n.toLowerCase());count++;total+=e.uncompressedSize;if(total>MAX_ONNX_ARCHIVE_BYTES)throw fail('Model archive exceeds maximum size',413);
   if(count===1){if(n!=='manifest.json'||e.uncompressedSize>131072)throw fail('Package must begin with manifest.json');const chunks=[];for await(const b of await streamEntry(zip,e))chunks.push(b);manifest=validate(JSON.parse(Buffer.concat(chunks).toString('utf8')));continue;}
   asset(n);const decl=Object.hasOwn(manifest.files,n)?manifest.files[n]:null;if(!decl||decl.size!==e.uncompressedSize)throw fail('Unexpected entry or size mismatch: '+n);
   const h=crypto.createHash('sha256');let size=0;const source=await streamEntry(zip,e);
   if(destination){const f=path.join(destination,...n.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});await pipeline(source,new Transform({transform(chunk,enc,cb){size+=chunk.length;h.update(chunk);cb(null,chunk);}}),fs.createWriteStream(f,{flags:'wx'}));}
   else for await(const chunk of source){size+=chunk.length;h.update(chunk);}
   if(size!==decl.size||h.digest('hex')!==decl.sha256)throw fail('Model file hash mismatch: '+n);
  }
  if(!manifest||count!==Object.keys(manifest.files).length+1)throw fail('Missing model archive files');return manifest;
 }finally{zip.close();}
}
export function createONNXPackages({dataDir}){
 const root=path.join(dataDir,'ModelPackages','LocalONNX');let busy=false;
 function ensureRoot(){fs.mkdirSync(root,{recursive:true});for(const p of [path.dirname(root),root])if(fs.lstatSync(p).isSymbolicLink())throw fail('Model package directory may not be a link');}
 const modelId=m=>m.package.id+'@'+m.package.version;
 const safeId=id=>{if(typeof id!=='string'||!ID.test(id.split('@')[0])||!VER.test(id.split('@')[1]||'')||id.split('@').length!==2)throw fail('Invalid installed model ID',400);return id;};
 function readInstalled(id){const dir=path.join(root,safeId(id));if(fs.lstatSync(dir).isSymbolicLink())throw fail('Model package folder is a link');const marker=path.join(dir,MARKER);if(fs.lstatSync(marker).isSymbolicLink())throw fail('Invalid model owner marker');const {manifest,sha256}=JSON.parse(fs.readFileSync(marker,'utf8'));validate(manifest);if(modelId(manifest)!==id||!HASH.test(sha256))throw fail('Invalid model owner marker');return {dir,manifest,sha256};}
 function exactInstalledFiles(dir,manifest){const known=new Set([...Object.keys(manifest.files),MARKER]),dirs=new Set([...known].flatMap(n=>{const p=n.split('/');return p.slice(0,-1).map((_,i)=>p.slice(0,i+1).join('/'));}));function walk(folder,rel=''){for(const e of fs.readdirSync(folder,{withFileTypes:true})){const name=rel?rel+'/'+e.name:e.name;if(e.isSymbolicLink())throw fail('Unknown unmanaged link in installed model: '+name,409);if(e.isDirectory()){if(!dirs.has(name))throw fail('Unknown unmanaged folder in installed model: '+name,409);walk(path.join(folder,e.name),name);}else if(!e.isFile()||!known.has(name))throw fail('Unknown unmanaged file in installed model: '+name,409);}}walk(dir);}
 function info(m,sha256){return {id:modelId(m),label:m.package.title,package:m.package,runtime:m.runtime,rights:m.rights,sha256,requiresTrust:false,streaming:['paxa-poopeyasr-stream-v1','visai-openspeech-ctc-stream-v1'].includes(m.runtime.adapter),dictation:m.runtime.adapter!=='visai-openspeech-ctc-stream-v1'};}
 return {
  async inspect(file){const sha256=await (packageStat(file),hashFile(file)),m=await scan(file);if(await hashFile(file)!==sha256)throw fail('Package changed during inspection',409);return info(m,sha256);},
  async install(file,{sha256}={}){if(busy)throw fail('Model package operation in progress',409);if(!HASH.test(sha256))throw fail('Inspect model package first',400);packageStat(file);busy=true;let stage;
    try{ensureRoot();const pendingStage=path.join(root,'.install-'+crypto.randomUUID());fs.mkdirSync(pendingStage);stage=pendingStage;const archive=path.join(stage,'incoming.onnxmodel');await pipeline(fs.createReadStream(file),fs.createWriteStream(archive,{flags:'wx'}));if(await hashFile(archive)!==sha256)throw fail('Model package digest differs from inspected SHA-256',409);const extracted=path.join(stage,'model');fs.mkdirSync(extracted);const m=await scan(archive,extracted),id=modelId(m),dest=path.join(root,id);if(fs.existsSync(dest))throw fail('Model package already installed',409);fs.writeFileSync(path.join(extracted,MARKER),JSON.stringify({manifest:m,sha256}));fs.renameSync(extracted,dest);return info(m,sha256);}
    finally{if(stage)fs.rmSync(stage,{recursive:true,force:true,maxRetries:6,retryDelay:100});busy=false;}
  },
  list(){if(!fs.existsSync(root))return [];const result=[];for(const d of fs.readdirSync(root,{withFileTypes:true})){if(!d.isDirectory()||d.name.startsWith('.'))continue;try{const {manifest,sha256}=readInstalled(d.name);result.push({...info(manifest,sha256),available:true});}catch{/* invalid ownership not treated as installed */}}return result.sort((a,b)=>a.id.localeCompare(b.id));},
  resolve(id){const {dir,manifest}=readInstalled(id);exactInstalledFiles(dir,manifest);for(const [name,decl] of Object.entries(manifest.files)){const f=path.join(dir,...name.split('/'));const st=fs.lstatSync(f);if(!st.isFile()||st.isSymbolicLink()||!fs.realpathSync(f).startsWith(fs.realpathSync(dir)+path.sep)||st.size!==decl.size||diskHash(f)!==decl.sha256)throw fail('Installed model integrity/hash mismatch: '+name,409);}
    const r=manifest.runtime;
    const at=n=>path.join(dir,...n.split('/'));
    if(Object.hasOwn(OFFLINE_ADAPTERS,r.adapter))return {adapter:r.adapter,graph:at(r.model),...Object.fromEntries(Object.keys(OFFLINE_ADAPTERS[r.adapter]).filter(k=>k!=='model').map(k=>[k,at(r[k])]))};
    if(r.adapter==='visai-openspeech-ctc-stream-v1')return {adapter:r.adapter,graph:at(r.model),frontend:at(r.frontend),spec:at(r.spec),tokenizer:at(r.tokenizer)};
    return {adapter:r.adapter,graph:at(r.model),config:path.join(dir,'assets','config.json'),...(r.adapter==='paxa-poopeyasr-stream-v1'?{stream:at(r.stream),reader:at(r.reader)}:{})};
  },
  async uninstall(id){if(busy)throw fail('Model package operation in progress',409);const {dir,manifest}=readInstalled(id);exactInstalledFiles(dir,manifest);fs.rmSync(dir,{recursive:true,force:false,maxRetries:6,retryDelay:100});return {removed:id};}
 };
}
