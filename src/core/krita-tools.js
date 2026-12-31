import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {inflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const BRIDGE='nori_krita_bridge_v1.py';
const bytes=fs.readFileSync(fileURLToPath(new URL('./krita/'+BRIDGE,import.meta.url)));
const iso=()=>new Date().toISOString();
const isRecord=v=>v&&typeof v==='object'&&!Array.isArray(v);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const validId=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const safePath=s=>typeof s==='string'&&s.length<1800&&path.isAbsolute(s)&&!/[\0-\x1f]/.test(s)&&(process.platform!=='win32'||(/^[a-z]:[\\/]/i.test(s)&&!s.slice(2).includes(':')));
const reply=(data,error=false)=>{const value={contract:'nori.krita-job.v1',...data};return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value,...(error?{isError:true}:{})};};
const p={type:'string',description:'Exact absolute path to Krita install folder or bin/krita.exe.'};
const id={type:'string',pattern:'^[a-f0-9-]{36}$'};
const schema=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,description,inputSchema,safety)=>({name,description,inputSchema,metadata:{family:'krita-native-drawing',safety}});
export const kritaTools=[
 tool('creative_krita_status','Inspect an exact local Krita installation, native script runner, and whether the static Nori drawing bridge matches. Read-only; does not open a GUI or claim that a drawing has been rendered.',schema({kritaPath:p},['kritaPath']),'read-only'),
 tool('creative_krita_install_bridge','Explicitly install Nori’s static native drawing module into the exact Krita installation. Refuses to replace different files. No automatic Krita UI launch or arbitrary Python script.',schema({kritaPath:p},['kritaPath']),'application-configuration'),
 tool('creative_krita_draw_document','Render a new layered original illustration using Krita’s native script runner and batch export, without mouse or foreground window. Provide SVG shape layers bottom-to-top, inline or exact SVG file paths. Creates a NEW folder <outputDirectory>/<baseName> with requested PNG/ORA/KRA/PSD plus original vector sources. KRA/PSD layers are editable paint layers. Returns jobId, NOT finished; poll creative_krita_job_status. No existing file overwritten.',schema({kritaPath:p,outputDirectory:{type:'string'},baseName:{type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$'},title:{type:'string',maxLength:100},width:{type:'integer',minimum:1,maximum:8192},height:{type:'integer',minimum:1,maximum:8192},layers:{type:'array',minItems:1,maxItems:32,items:{type:'object',properties:{name:{type:'string',maxLength:100},svg:{type:'string'},svgPath:{type:'string'}},required:['name'],additionalProperties:false}},formats:{type:'array',items:{type:'string',enum:['png','ora','kra','psd']},minItems:1,maxItems:4},timeoutSeconds:{type:'integer',minimum:0,maximum:3600,description:'0/default: no job wall-time limit; can cancel exact job.'}},['kritaPath','outputDirectory','baseName','width','height','layers']),'application-change'),
 tool('creative_krita_job_status','Read the exact persisted Krita job receipt in this Session. requested/rendering/exporting are not successful completion. Completed means actual requested files and hashes were verified and published.',schema({jobId:id,waitSeconds:{type:'number',minimum:0,maximum:3,description:'Optional bounded wait while active; does not cancel work.'}},['jobId']),'read-only'),
 tool('creative_krita_cancel_job','Cancel only this exact Nori-owned drawing job. Does not close unrelated Krita windows or delete any already published output.',schema({jobId:id},['jobId']),'application-change')
];
const names=new Set(kritaTools.map(t=>t.name));
export const isKritaTool=name=>names.has(name);

function regular(file,required=true){
 const st=fs.lstatSync(file,{throwIfNoEntry:false});if(!st){if(required)fail('FILE_MISSING','Required file not found: '+path.basename(file));return null;}
 if(st.isSymbolicLink()||!st.isFile())fail('INVALID_FILE','Expected regular file: '+path.basename(file));return st;
}
function directory(dir){
 if(!safePath(dir))fail('INVALID_PATH','Provide an exact absolute local directory.');
 const real=fs.realpathSync(dir);const st=fs.lstatSync(real);
 if(!st.isDirectory()||st.isSymbolicLink()||real===path.parse(real).root)fail('INVALID_DIRECTORY','Choose a specific regular directory.');
 return real;
}
function installation(value){
 if(!safePath(value))fail('INVALID_PATH','Provide an exact absolute Krita installation path.');
 const real=fs.realpathSync(value);const st=fs.statSync(real);
 const root=st.isDirectory()?real:path.dirname(path.dirname(real));
 const app=path.join(root,'bin','krita.exe'),runner=path.join(root,'bin','kritarunner.exe');
 if(!st.isDirectory()&&path.basename(real).toLowerCase()!=='krita.exe')fail('INVALID_KRITA','Expected Krita installation folder or bin/krita.exe.');
 regular(app);regular(runner);
 if(!st.isDirectory()&&fs.realpathSync(app).toLowerCase()!==real.toLowerCase())fail('INVALID_KRITA','Executable is outside the expected installation.');
 const folder=path.join(root,'share','krita','pykrita');
 if(directory(folder).toLowerCase()!==path.resolve(folder).toLowerCase())fail('INVALID_KRITA','Krita Python resource folder is linked outside the installation.');
 const bridge=path.join(folder,BRIDGE),exists=regular(bridge,false);
 return {root,app,runner,bridge,bridgeStatus:!exists?'not_installed':exists.size===bytes.length&&fs.readFileSync(bridge).equals(bytes)?'installed':'bridge_conflict'};
}
function checkedKeys(args,keys){
 if(!isRecord(args)||Object.keys(args).some(k=>!keys.includes(k)))fail('INVALID_ARGUMENTS','Unexpected Krita tool argument.');
}
function getSvg(layer){
 if((typeof layer.svg==='string') === (typeof layer.svgPath==='string'))fail('INVALID_LAYER','Provide either svg or svgPath, not both.');
 if(typeof layer.svg==='string')return layer.svg;
 if(!safePath(layer.svgPath)||path.extname(layer.svgPath).toLowerCase()!=='.svg')fail('INVALID_LAYER','Provide an exact local .svg file path.');
 regular(layer.svgPath);const real=fs.realpathSync(layer.svgPath),st=regular(real);if(path.extname(real).toLowerCase()!=='.svg')fail('INVALID_LAYER','Resolved source must be SVG.');if(st.size>2_000_000)fail('SVG_LIMIT','SVG file exceeds 2 MB.');
 const data=fs.readFileSync(real);const svg=data.toString('utf8');if(!Buffer.from(svg).equals(data)||svg.includes('\0'))fail('INVALID_LAYER','SVG must be UTF-8 text.');
 return svg.replace(/^\ufeff/,'');
}
function drawing(args){
 checkedKeys(args,['kritaPath','outputDirectory','baseName','title','width','height','layers','formats','timeoutSeconds']);
 const info=installation(args.kritaPath);if(info.bridgeStatus!=='installed')fail('BRIDGE_NOT_READY','Install or verify the exact Nori Krita drawing bridge first.');
 const dir=directory(args.outputDirectory);
 if(typeof args.baseName!=='string'||!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/.test(args.baseName)||args.baseName.trim()!==args.baseName||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(args.baseName))fail('INVALID_NAME','Use a short new output folder name.');
 const final=path.join(dir,args.baseName);if(fs.lstatSync(final,{throwIfNoEntry:false}))fail('OUTPUT_EXISTS','Output folder already exists. Choose a new baseName.');
 const width=args.width,height=args.height,layers=args.layers;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||width*height>16777216||!Array.isArray(layers)||layers.length<1||layers.length>32||width*height*layers.length>134217728)fail('IMAGE_BUDGET','Check dimensions and number of layers.');
 const title=args.title??args.baseName;if(typeof title!=='string'||!title.trim()||title.length>100||/[\0-\x1f]/.test(title))fail('INVALID_TITLE','Invalid document title.');
 const parsed=layers.map(layer=>{
  checkedKeys(layer,['name','svg','svgPath']);
  if(typeof layer.name!=='string'||!layer.name.trim()||layer.name.length>100||/[\0-\x1f]/.test(layer.name))fail('INVALID_LAYER','Each layer requires a name.');
  const svg=getSvg(layer).replace(/^\s*<\?xml[^?]*\?>\s*/i,'');if(!svg.trim()||Buffer.byteLength(svg)>2_000_000||/<!|<\?|\0/.test(svg))fail('INVALID_LAYER','SVG is empty, oversized or contains a declaration.');
  return{name:layer.name,svg};
 });
 if(parsed.reduce((n,x)=>n+Buffer.byteLength(x.svg),0)>8_000_000)fail('SVG_LIMIT','Combined SVG source exceeds 8 MB.');
 const formats=args.formats??['png','kra'];
 if(!Array.isArray(formats)||!formats.length||formats.length>4||new Set(formats).size!==formats.length||formats.some(x=>!['png','ora','kra','psd'].includes(x)))fail('INVALID_FORMAT','Choose distinct png, ora, kra, psd formats.');
 const timeoutSeconds=args.timeoutSeconds??0;if(!Number.isInteger(timeoutSeconds)||timeoutSeconds<0||timeoutSeconds>3600)fail('INVALID_TIMEOUT','timeoutSeconds must be 0–3600.');
 return {info,dir,final,title,width,height,layers:parsed,formats,timeoutSeconds,baseName:args.baseName};
}
function atomic(file,data){
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}
 finally{fs.rmSync(tmp,{force:true});}
}
function readJson(file,max=64000){const st=regular(file);if(st.size>max)fail('RECEIPT_LIMIT','Receipt too large.');return JSON.parse(fs.readFileSync(file,'utf8'));}
function verifyHeader(file,format,w,h,layerCount){
 const stat=regular(file);const fd=fs.openSync(file,'r');
 try{
  const read=(pos,n)=>{if(pos<0||n<0||pos+n>stat.size)fail('FORMAT_INVALID','Truncated '+format+' file.');const b=Buffer.alloc(n);if(fs.readSync(fd,b,0,n,pos)!==n)fail('FORMAT_INVALID','Could not read '+format+' file.');return b;};
  if(format==='png'){
   const b=read(0,24);if(!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.subarray(12,16).toString()!=='IHDR'||b.readUInt32BE(16)!==w||b.readUInt32BE(20)!==h)fail('FORMAT_INVALID','PNG signature or dimensions differ.');
  }else if(format==='psd'){
   const b=read(0,26);if(b.subarray(0,4).toString()!=='8BPS'||b.readUInt16BE(4)!==1||b.readUInt32BE(18)!==w||b.readUInt32BE(14)!==h)fail('FORMAT_INVALID','PSD signature or dimensions differ.');
   let pos=26;for(let i=0;i<2;i++){pos+=4+read(pos,4).readUInt32BE(0);}
   const mask=read(pos,4).readUInt32BE(0);pos+=4;const layerInfo=read(pos,4).readUInt32BE(0);pos+=4;
   if(mask<6||layerInfo<2||Math.abs(read(pos,2).readInt16BE(0))!==layerCount)fail('FORMAT_INVALID','PSD layer count differs.');
  }else{
   // Read one bounded member from the central directory of the generated ZIP.
   const n=Math.min(stat.size,65557),tail=read(stat.size-n,n),end=tail.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
   if(end<0||end+22>tail.length)fail('FORMAT_INVALID','ZIP central directory missing.');
   const count=tail.readUInt16LE(end+10);let pos=tail.readUInt32LE(end+16);const want=format==='ora'?'stack.xml':'maindoc.xml';let xml=null;
   for(let i=0;i<count;i++){const b=read(pos,46);if(b.readUInt32LE(0)!==0x02014b50)fail('FORMAT_INVALID','Invalid ZIP directory.');
    const nameLen=b.readUInt16LE(28),extra=b.readUInt16LE(30),comment=b.readUInt16LE(32);const name=read(pos+46,nameLen).toString();pos+=46+nameLen+extra+comment;
    if(name!==want)continue;
    const compressed=b.readUInt32LE(20),size=b.readUInt32LE(24),local=b.readUInt32LE(42),method=b.readUInt16LE(10);
    if(size>1000000||compressed>1000000)fail('FORMAT_INVALID','ZIP metadata exceeds bounds.');
    const h=read(local,30);if(h.readUInt32LE(0)!==0x04034b50)fail('FORMAT_INVALID','Invalid ZIP local header.');
    const payload=read(local+30+h.readUInt16LE(26)+h.readUInt16LE(28),compressed);
    xml=(method===0?payload:method===8?inflateRawSync(payload,{maxOutputLength:1000000}):fail('FORMAT_INVALID','Unsupported ZIP method.')).toString('utf8');break;
   }
   if(!xml)fail('FORMAT_INVALID','Generated document metadata missing.');
   const tag=format==='ora'?xml.match(/<image\b[^>]*>/i)?.[0]:xml.match(/<IMAGE\b[^>]*>/i)?.[0];
   const dim=(key)=>Number(tag?.match(new RegExp('\\b'+key+'="(\\d+)"'))?.[1]);
   if(dim(format==='ora'?'w':'width')!==w||dim(format==='ora'?'h':'height')!==h||(xml.match(/<layer\s/g)||[]).length!==layerCount)fail('FORMAT_INVALID','Document dimensions or layer count differ.');
  }
  return{bytes:stat.size};
 }finally{fs.closeSync(fd);}
}
async function digest(file){
 const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex');
}
function runOwned({helper,exe,args,cwd,jobReceipt,handle,deadline}){
 return new Promise((resolve,reject)=>{
  if(handle.cancelled)return reject(Object.assign(Error('Job cancelled'),{code:'CANCELLED'}));
  const child=spawn(helper,['--owner',String(process.pid),'--cwd',cwd,'--receipt',jobReceipt,'--',exe,...args],{cwd,windowsHide:true,stdio:['ignore','ignore','ignore']});
  handle.child=child;let timer;let finished=false;
  const finish=(error)=>{if(finished)return;finished=true;clearTimeout(timer);if(handle.child===child)handle.child=null;if(error)return reject(error);try{
   const proof=readJson(jobReceipt);if(proof.contract!=='nori.windows.job.v1'||proof.ownerPid!==process.pid||proof.status!=='completed'||proof.activeProcesses!==0||proof.primaryExitCode!==0)fail('PROCESS_FAILED','Native Krita process did not complete successfully.');
   resolve(proof);
  }catch(e){reject(e);}};
  child.once('error',finish);child.once('close',()=>finish(handle.cancelled?Object.assign(Error('Job cancelled'),{code:'CANCELLED'}):null));
  if(deadline){timer=setTimeout(()=>{handle.cancelled=true;child.kill();},Math.max(1,deadline-Date.now()));timer.unref?.();}
 });
}

export function createKritaService({store,projectDir,processRunner=runOwned}){
 const active=new Map();let closing=false;const helper=path.join(projectDir,'Runtime','Execution','NoriJobRunner.exe');
 const storageDir=(gid,sid,jobId)=>{
  store.getGroup(gid);if(sid)store.getSession(gid,sid);if(!validId(jobId))fail('INVALID_JOB','Invalid job ID.');
  return path.join(store.baseDir,'SessionGroups',gid,'Tools','KritaJobs',jobId);
 };
 async function recordFor(gid,sid,jobId){
  const dir=storageDir(gid,sid,jobId);const record=readJson(path.join(dir,'job.json'));
  if(record.groupId!==gid||record.sessionId!==(sid??null)||record.jobId!==jobId)fail('JOB_SCOPE','Job is not in this Session.');
  if(['requested','rendering','exporting','publishing'].includes(record.status)&&!active.has(jobId)){
   let recovered=null;
   // Recovery is observation only: never repeat the render or the publication.
   if(record.status==='publishing'&&Array.isArray(record.expectedFiles)&&record.expectedFiles.length&&record.expectedFiles.length<=4){
    try{
     const output=directory(record.outputTarget),verified=[];
     for(const f of record.expectedFiles){
      if(typeof f.name!=='string'||path.basename(f.name)!==f.name||!Number.isSafeInteger(f.bytes)||typeof f.sha256!=='string'||!/^([a-f0-9]{64})$/.test(f.sha256))throw Error('Invalid expected evidence');
      const file=path.join(output,f.name);if(regular(file).size!==f.bytes||await digest(file)!==f.sha256)throw Error('Output digest differs');
      verified.push({...f,path:file});
     }
     recovered={status:'completed',outputFolder:output,files:verified,message:'Recovered exact verified publication after Core restart.'};
    }catch{}
   }
   Object.assign(record,recovered??{status:'interrupted',message:'Previous Core stopped before a verified publication. Inspect plannedOutputFolder; do not replay blindly.'},{updatedUtc:iso()});
   atomic(path.join(dir,'job.json'),record);
  }
  return {dir,record};
 }
 function exposed(r){return {status:r.status,jobId:r.jobId,canUse:r.status==='completed',width:r.width,height:r.height,formats:r.formats,updatedUtc:r.updatedUtc,plannedOutputFolder:r.outputTarget,...(r.outputFolder?{outputFolder:r.outputFolder}:{}),...(r.files?{files:r.files}:{}),...(r.layers?{layers:r.layers}:{}),...(r.message?{message:r.message}:{}),...(r.version?{version:r.version}:{})};}
 function state(job,patch){Object.assign(job.record,patch,{updatedUtc:iso()});atomic(path.join(job.dir,'job.json'),job.record);}
 async function executeJob(job,input){
  const {record,dir}=job;const deadline=input.timeoutSeconds?Date.now()+input.timeoutSeconds*1000:null;let staged=null,publishedTarget=false;
  const call=(exe,args,stage)=>processRunner({helper,exe,args,cwd:path.dirname(exe),jobReceipt:path.join(dir,stage+'.native.json'),handle:job,deadline});
  try{
   state(job,{status:'rendering'});
   if(installation(input.info.root).bridgeStatus!=='installed')fail('BRIDGE_CHANGED','Krita bridge changed before render.');
   await call(input.info.runner,['-s','nori_krita_bridge_v1','-f','run',path.join(dir,'request.json')],'render');
   const evidence=readJson(path.join(dir,'receipt.json'));
   if(evidence.contract!=='nori.krita-render.v1'||evidence.jobId!==record.jobId||evidence.ok!==true||evidence.width!==input.width||evidence.height!==input.height||!Array.isArray(evidence.layers)||evidence.layers.length!==input.layers.length||evidence.layers.some((l,i)=>l.name!==input.layers[i].name||!Number.isInteger(l.shapes)||l.shapes<1)||!Array.isArray(evidence.files)||evidence.files.length!==2)
    fail('RENDER_FAILED',String(evidence.message||'Krita did not return a verified render receipt.').slice(0,400));
   for(const name of ['render.png','render.ora']){
    const file=path.join(dir,name),proof=evidence.files.find(f=>f.name===name),observed=verifyHeader(file,name.slice(-3),input.width,input.height,input.layers.length);
    if(!proof||proof.bytes!==observed.bytes||proof.sha256!==await digest(file))fail('RENDER_RECEIPT_MISMATCH','Render file does not match native receipt.');
   }
   state(job,{status:'exporting',version:evidence.version,layers:evidence.layers});
   const files=[];
   for(const format of input.formats){
    if(job.cancelled)fail('CANCELLED','Job cancelled.');
    const source=path.join(dir,'render.'+format);
    if(['kra','psd'].includes(format))await call(input.info.app,['--nosplash','--export','--export-filename',source,path.join(dir,'render.ora')],'export-'+format);
    verifyHeader(source,format,input.width,input.height,input.layers.length);
    files.push({source,name:input.baseName+'.'+format,bytes:regular(source).size,sha256:await digest(source)});
   }
   if(job.cancelled||closing)fail('CANCELLED','Job cancelled.');
   store.getGroup(record.groupId);if(record.sessionId)store.getSession(record.groupId,record.sessionId);
   if(directory(input.dir)!==input.dir||fs.lstatSync(input.final,{throwIfNoEntry:false}))fail('OUTPUT_CHANGED','Output target changed; no publication.');
   staged=fs.mkdtempSync(path.join(input.dir,'.nori-krita-'));
   for(const f of files)fs.copyFileSync(f.source,path.join(staged,f.name),fs.constants.COPYFILE_EXCL);
   const sourceDir=path.join(staged,'Source');fs.mkdirSync(sourceDir);
   for(let i=0;i<input.layers.length;i++)fs.writeFileSync(path.join(sourceDir,'Layer-'+String(i+1).padStart(2,'0')+'.svg'),input.layers[i].svg,{flag:'wx'});
   fs.writeFileSync(path.join(sourceDir,'Layers.json'),JSON.stringify(input.layers.map((l,i)=>({name:l.name,file:'Layer-'+String(i+1).padStart(2,'0')+'.svg'})),null,2),{flag:'wx'});
   fs.writeFileSync(path.join(staged,'README.txt'),'Rendered by Krita native scripting. KRA/PSD contain editable raster layers. Source contains original vector layer descriptions.\n',{flag:'wx'});
   // No destination is overwritten. Same-parent directory rename publishes the verified set.
   state(job,{status:'publishing',expectedFiles:files.map(({name,bytes,sha256})=>({name,bytes,sha256}))});
   if(job.cancelled||closing)fail('CANCELLED','Job cancelled before publication.');
   if(fs.lstatSync(input.final,{throwIfNoEntry:false}))fail('OUTPUT_CHANGED','Target exists; no publication.');
   fs.renameSync(staged,input.final);staged=null;publishedTarget=true;
   const published=[];
   for(const {name,bytes,sha256} of files){const actual=path.join(input.final,name);if(regular(actual).size!==bytes||await digest(actual)!==sha256)fail('PUBLICATION_UNCERTAIN','Published file did not match staged digest. Inspect target.');published.push({name,path:actual,bytes,sha256});}
   state(job,{status:'completed',outputFolder:input.final,files:published});
  }catch(e){
   try{state(job,{status:publishedTarget?'uncertain':job.cancelled?'interrupted':'failed',message:String(e.message).slice(0,500),...(publishedTarget?{outputFolder:input.final}:{})});}catch{/* Group may have been deleted; jobs never replay */}
  }finally{if(staged)try{fs.rmSync(staged,{recursive:true,force:true})}catch{}active.delete(record.jobId);}
 }
 return {
  activeCount(gid,sid){return [...active.values()].filter(j=>(!gid||j.record.groupId===gid)&&(sid===undefined||j.record.sessionId===sid)).length;},
  async invoke(name,args,{gid,sessionId=null}){
   try{
    if(name==='creative_krita_status'||name==='creative_krita_install_bridge'){
     checkedKeys(args,['kritaPath']);if(process.platform!=='win32')fail('UNSUPPORTED_PLATFORM','This Krita runner bridge currently supports Windows.');
     const info=installation(args.kritaPath);
     if(name==='creative_krita_status')return reply({status:info.bridgeStatus,runner:info.runner,executable:info.app,canDraw:info.bridgeStatus==='installed'&&!!regular(helper,false),dispatched:false});
     if(info.bridgeStatus==='bridge_conflict')fail('BRIDGE_CONFLICT','Existing module differs; refusing to overwrite.');
     if(info.bridgeStatus==='not_installed'){
      let fd=null,created=false;
      try{fd=fs.openSync(info.bridge,'wx');created=true;fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;if(!fs.readFileSync(info.bridge).equals(bytes))fail('BRIDGE_VERIFY','Installed bridge did not match source.');}
      catch(e){if(fd!==null)try{fs.closeSync(fd)}catch{};if(created){try{fs.unlinkSync(info.bridge);}catch{return reply({status:'uncertain',dispatched:null,code:'BRIDGE_INSTALL_UNCERTAIN',message:'Bridge may be partially installed. Inspect the exact file before retry.'},true);}}throw e;}
     }
     return reply({status:info.bridgeStatus==='installed'?'already_installed':'installed',canDraw:!!regular(helper,false),dispatched:info.bridgeStatus==='not_installed'});
    }
    if(name==='creative_krita_job_status'||name==='creative_krita_cancel_job'){
     checkedKeys(args,name==='creative_krita_job_status'?['jobId','waitSeconds']:['jobId']);
     let {record}=await recordFor(gid,sessionId,args.jobId);
     if(name==='creative_krita_job_status'&&args.waitSeconds!==undefined){
      if(typeof args.waitSeconds!=='number'||!Number.isFinite(args.waitSeconds)||args.waitSeconds<0||args.waitSeconds>3)fail('INVALID_WAIT','waitSeconds must be 0–3.');
      const live=active.get(args.jobId);if(live&&args.waitSeconds>0){let timer;try{await Promise.race([live.done,new Promise(r=>{timer=setTimeout(r,args.waitSeconds*1000);})]);}finally{clearTimeout(timer);}({record}=await recordFor(gid,sessionId,args.jobId));}
     }
     if(name==='creative_krita_cancel_job'){const job=active.get(args.jobId);if(job){job.cancelled=true;job.child?.kill();return reply({...exposed(record),cancellationRequested:true,dispatched:true});}}
     return reply({...exposed(record),dispatched:false});
    }
    if(name!=='creative_krita_draw_document')fail('UNKNOWN_TOOL','Unknown Krita tool.');
    if(closing||process.platform!=='win32')fail('RUNNER_UNAVAILABLE','Krita runner unavailable or Core is stopping.');
    regular(helper);const input=drawing(args);
    if([...active.values()].some(j=>j.record.outputTarget.toLowerCase()===input.final.toLowerCase()))fail('OUTPUT_BUSY','A current job owns this output target.');
    const jobId=crypto.randomUUID(),dir=storageDir(gid,sessionId,jobId);
    fs.mkdirSync(dir,{recursive:true});
    const record={jobId,groupId:gid,sessionId:sessionId??null,status:'requested',width:input.width,height:input.height,formats:input.formats,outputTarget:input.final,updatedUtc:iso()};
    atomic(path.join(dir,'job.json'),record);
    atomic(path.join(dir,'request.json'),{contract:'nori.krita-draw.v1',jobId,title:input.title,width:input.width,height:input.height,layers:input.layers});
    const job={record,dir,child:null,cancelled:false,done:null};active.set(jobId,job);job.done=executeJob(job,input);
    return reply({...exposed(record),status:'requested',canUse:false,dispatched:true,observeWith:'creative_krita_job_status'});
   }catch(e){return reply({status:'rejected',dispatched:false,code:e.code||'KRITA_ERROR',message:String(e.message).slice(0,400),canUse:false},true);}
  },
  async close(){closing=true;const jobs=[...active.values()];for(const job of jobs){job.cancelled=true;job.child?.kill();}await Promise.allSettled(jobs.map(j=>j.done));}
 };
}
