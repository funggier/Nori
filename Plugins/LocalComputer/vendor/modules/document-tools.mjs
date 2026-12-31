import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {openDocument,readDocumentRange,findDocumentText,planDocumentEdit,planLegacyEdit,encodeDocumentBytes} from './document-engine.mjs';

const MAX_BYTES=16*1024*1024;
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
const result=(data,error=false)=>({content:[{type:'text',text:JSON.stringify(data)}],...(error?{isError:true}:{})});
function errorCode(error){
 if(/^Access denied - path outside allowed directories/i.test(error.message))return 'LOCAL_PATH_SCOPE';
 if(/^Access denied - resolved path outside allowed directories/i.test(error.message))return 'LOCAL_PATH_LINK';
 return typeof error.code==='string'?error.code:'DOCUMENT_ERROR';
}
export async function readDocumentHandle(handle,{lightweight=false}={}){
 const before=await handle.stat({bigint:true});
 if(!before.isFile())fail('INVALID_TEXT','Expected a regular file.');
 if(!lightweight&&before.size>BigInt(MAX_BYTES))fail('DOCUMENT_SIZE_LIMIT','Use streaming read_text_file for files larger than 16 MiB.');
 const buf=Buffer.alloc(Number(before.size)+1);let used=0;
 while(used<buf.length){const {bytesRead}=await handle.read(buf,used,buf.length-used,used);if(!bytesRead)break;used+=bytesRead;}
 const after=await handle.stat({bigint:true});
 if(!same(before,after)||used!==Number(before.size))fail('STALE_FILE','File changed during document read.');
 return{document:openDocument(buf.subarray(0,used),{lightweight}),stat:after};
}
async function snapshot(requested,resolveExisting,{lightweight=false}={}){
 const {real}=await resolveExisting(requested);
 const handle=await fs.open(real,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const data=await readDocumentHandle(handle,{lightweight});
  const now=await resolveExisting(requested);
  if(now.real!==real||!same(data.stat,await fs.stat(now.real,{bigint:true})))fail('STALE_FILE','File target changed during document read.');
  return{...data,real};
 }finally{await handle.close();}
}
function inspectRead(name,args,d){
 if(args.expectedSha256!==undefined&&String(args.expectedSha256).toLowerCase()!==d.meta.revision)fail('STALE_FILE','Document revision changed. Inspect again.');
 if(name==='document_inspect')return{contract:'nori.document.v1',...d.meta};
 if(name==='document_read_range')return{contract:'nori.document.v1',...d.meta,...readDocumentRange(d,args)};
 if(name==='document_find')return{contract:'nori.document.v1',...d.meta,...findDocumentText(d,args)};
 fail('INVALID_TOOL','Unknown read-only document action.');
}
export async function runDocumentTool(name,args,{resolveExisting,scopedRead}={}){
 const mutation=name==='document_apply_edits'||name==='edit_file';let attempted=false,tmp=null;
 try{
  if(typeof args?.path!=='string'||!args.path)fail('INVALID_PATH','Provide the exact document path.');
  if(scopedRead){
   if(mutation)fail('LOCAL_PATH_SCOPE','A read-only path grant cannot change documents.');
   const d=(await scopedRead(args.path,readDocumentHandle)).document;
   return result(inspectRead(name,args,d));
  }
  const anchorMode=name==='edit_file'&&Array.isArray(args.edits)&&args.edits.length>0&&args.edits.every(e=>typeof e.oldText==='string'&&typeof e.newText==='string'&&e.range===undefined&&e.text===undefined);
  const rangeMode=mutation&&Array.isArray(args.edits)&&args.edits.length>0&&args.edits.every(e=>e.range&&typeof e.text==='string'&&e.oldText===undefined&&e.newText===undefined&&e.occurrence===undefined);
  if(mutation&&!anchorMode&&!rangeMode)fail('INVALID_EDITS','All edits must use either legacy exact anchors or snapshot ranges, not a mixture.');
  const first=await snapshot(args.path,resolveExisting,{lightweight:anchorMode}),d=first.document;
  if(!mutation)return result(inspectRead(name,args,d));
  const plan=anchorMode?planLegacyEdit(d,args):planDocumentEdit(d,args);
  if(!anchorMode&&plan.target.length>MAX_BYTES)fail('DOCUMENT_SIZE_LIMIT','Edited file exceeds the supported document size.');
  const {target,...summary}=plan;
  const receipt=(status,extra={})=>result({contract:'edit_file.v1',status,writeAttempted:attempted,...summary,...extra});
  if(args.dryRun===true)return receipt('preview');
  if(target.equals(d.bytes))return receipt('unchanged',{observedSha256:d.meta.revision});
  tmp=path.join(path.dirname(first.real),'.nori-document-'+randomUUID()+'.tmp');
  const writer=await fs.open(tmp,'wx',Number(first.stat.mode&0o777n));
  try{await writer.writeFile(target);await writer.sync();}finally{await writer.close();}
  const last=await snapshot(args.path,resolveExisting,{lightweight:anchorMode});
  if(last.real!==first.real||!same(last.stat,first.stat)||last.document.meta.revision!==d.meta.revision)fail('STALE_FILE','File changed while preparing the atomic edit.');
  attempted=true;await fs.rename(tmp,first.real);tmp=null;
  const observed=await snapshot(args.path,resolveExisting,{lightweight:anchorMode});
  if(observed.document.meta.revision!==summary.targetSha256)return result({contract:'edit_file.v1',status:'uncertain',writeAttempted:true,...summary,observedSha256:observed.document.meta.revision,code:'READBACK_MISMATCH'},true);
  return receipt('applied',{observedSha256:observed.document.meta.revision});
 }catch(error){
  const code=errorCode(error),out=result({contract:mutation?'edit_file.v1':'nori.document.v1',status:attempted?'uncertain':'rejected',writeAttempted:attempted,code,message:String(error.message).slice(0,400),...(error.details??{})},true);
  out._meta={noriFsError:code};return out;
 }finally{if(tmp)try{await fs.unlink(tmp)}catch{}}
}

export async function writeDocumentText(filePath,content,{resolveTarget,resolveExisting}){
 const target=encodeDocumentBytes(content),digest=b=>createHash('sha256').update(b).digest('hex');
 let real=await resolveTarget(filePath),previous=null,tmp=null;
 try{
  try{const entry=await resolveExisting(filePath);real=entry.real;previous=await fs.stat(real,{bigint:true});if(!previous.isFile())fail('INVALID_TEXT','Expected a regular file.');}
  catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;}
  if(previous){
   tmp=path.join(path.dirname(real),'.nori-document-'+randomUUID()+'.tmp');
   const h=await fs.open(tmp,'wx',Number(previous.mode&0o777n));try{await h.writeFile(target);await h.sync();}finally{await h.close();}
   const current=await resolveExisting(filePath);if(current.real!==real||!same(previous,await fs.stat(real,{bigint:true})))fail('STALE_FILE','Existing target changed before write.');
   await fs.rename(tmp,real);tmp=null;
  }else{
   const h=await fs.open(real,'wx');try{await h.writeFile(target);await h.sync();}finally{await h.close();}
  }
  const observed=await resolveExisting(filePath);if(observed.real!==real)fail('READBACK_MISMATCH','File target changed after write.');
  const targetSha256=digest(target),observedSha256=digest(await fs.readFile(real));if(observedSha256!==targetSha256)fail('READBACK_MISMATCH','Written bytes differ.');
  return {path:real,bytes:target.length,targetSha256,observedSha256,matchesTarget:true};
 }finally{if(tmp)try{await fs.unlink(tmp)}catch{}}
}