import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const invoke=promisify(execFile);
const helper=fileURLToPath(new URL('./attachment-content-worker.js',import.meta.url));
const textFormats=new Set(['pdf','docx','xlsx','pptx','odt','ods','odp']);
const imagePreviews=new Set(['tif','tiff','heic','heif','svg']);
const audioPreviews=new Set(['aif','aiff','aifc','caf','amr','qoa','wv','tta','mpc']);
const mimeFormats=new Map(Object.entries({
  'application/pdf':'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx',
  'application/vnd.oasis.opendocument.text':'odt',
  'application/vnd.oasis.opendocument.spreadsheet':'ods',
  'application/vnd.oasis.opendocument.presentation':'odp',
  'image/tiff':'tiff','image/x-tiff':'tiff','image/heic':'heic','image/heif':'heif',
  'image/heic-sequence':'heic','image/heif-sequence':'heif','image/svg+xml':'svg',
  'audio/aiff':'aiff','audio/x-aiff':'aiff','audio/x-caf':'caf','audio/amr':'amr',
  'audio/x-wavpack':'wv','audio/x-tta':'tta','audio/x-musepack':'mpc',
}));

const fail=(message,status)=>Object.assign(new Error(message),{status});
function formatFor(file,metadata){
  const name=metadata?.name??metadata?.originalName??metadata?.fileName??metadata?.filename??file;
  const ext=typeof name==='string'?path.extname(name).slice(1).toLowerCase():'';
  const mime=metadata?.mime??metadata?.mediaType??metadata?.mimeType;
  if(textFormats.has(ext)||imagePreviews.has(ext)||audioPreviews.has(ext))return ext;
  return mimeFormats.get(String(mime??'').split(';',1)[0].trim().toLowerCase())??ext;
}

export function createAttachmentContent({runtimeDir}){
  const runtime=path.resolve(runtimeDir);
  const pending=[];
  const previews=new Map();
  let running=0;

  async function run(mode,file,type,output){
    try {
      await fs.access(path.join(runtime,'package.json'));
    }catch{throw fail('The portable attachment runtime is missing',503);}
    const {stdout}=await invoke(process.execPath,
      ['--max-old-space-size=256',helper,runtime,mode,type,path.resolve(file),...(output?[output]:[])],
      {windowsHide:true,encoding:'utf8',maxBuffer:2*1024*1024,timeout:35_000})
      .catch(error=>{throw fail(error.killed?'Attachment processing timed out':'Attachment processing stopped unexpectedly',error.killed?504:422);});
    let result;
    try {result=JSON.parse(stdout);}catch{throw fail('Attachment processing returned invalid data',422);}
    if(result.error)throw fail(result.error,result.status||422);
    return result;
  }

  function startNext(){
    if(running>=2||!pending.length)return;
    const {resolve,reject,args}=pending.shift();
    running++;
    run(...args).then(resolve,reject).finally(()=>{running--;startNext();});
  }
  function enqueue(...args){
    if(pending.length>=16)return Promise.reject(fail('Attachment processing is busy',429));
    return new Promise((resolve,reject)=>{pending.push({resolve,reject,args});startNext();});
  }

  return {
    async text(file,metadata={}){
      const type=formatFor(file,metadata);
      if(!textFormats.has(type))throw fail('Text extraction is unavailable for this format',415);
      return enqueue('text',file,type);
    },
    async preview(file,metadata={},outputDir){
      const type=formatFor(file,metadata);
      const image=imagePreviews.has(type);
      if(!image&&!audioPreviews.has(type))return null;
      const output=path.resolve(outputDir,image?'preview.png':'preview.wav');
      const current=previews.get(output);
      if(current)return current;
      const promise=(async()=>{
        const mime=image?'image/png':'audio/wav';
        const cached=await fs.stat(output).catch(error=>{if(error.code!=='ENOENT')throw error;});
        if(cached?.isFile()&&cached.size>0)return {path:output,mime};
        await fs.mkdir(path.dirname(output),{recursive:true});
        const temp=output+'.'+randomUUID()+'.tmp';
        try {
          await enqueue('preview',file,type,temp);
          await fs.rename(temp,output);
          return {path:output,mime};
        }finally{
          await fs.rm(temp,{force:true}).catch(()=>{});
        }
      })();
      previews.set(output,promise);
      try {return await promise;}finally{previews.delete(output);}
    }
  };
}
