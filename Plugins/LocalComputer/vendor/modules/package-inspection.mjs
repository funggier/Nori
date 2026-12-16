import fs from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {makeExistingPathGuard} from './path-utils.mjs';
import {runProcess} from './runtime.mjs';

const archivePattern=/\.(?:zip|whl|nupkg|jar|apk|tar|tgz|tar\.gz|tar\.xz|tar\.bz2)$/i;
const zipPattern=/\.(?:zip|whl|nupkg|jar|apk)$/i;
const lockfiles=['package-lock.json','npm-shrinkwrap.json','pnpm-lock.yaml','yarn.lock','bun.lock','bun.lockb'];

function result(value,isError=false){
  return {content:[{type:'text',text:JSON.stringify(value)}],...(isError?{isError:true}:{})};
}

async function inspectManifest(manifest,limit){
  const handle=await fs.open(manifest,'r');
  let data;
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>1024*1024)throw new Error('Expected a regular package.json no larger than 1 MiB.');
    const buffer=Buffer.alloc(stat.size+1);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
    if(bytesRead!==stat.size)throw new Error('Package manifest changed during inspection. Retry after it settles.');
    data=JSON.parse(buffer.subarray(0,bytesRead).toString('utf8').replace(/^\uFEFF/,''));
  }finally{await handle.close();}
  if(!data||Array.isArray(data)||typeof data!=='object')throw new Error('Expected a JSON package manifest object.');
  const names=await fs.readdir(path.dirname(manifest));
  const groups={};
  for(const kind of ['dependencies','devDependencies','peerDependencies','optionalDependencies']){
    const specs=data[kind];
    const keys=specs&&typeof specs==='object'&&!Array.isArray(specs)?Object.keys(specs).sort():[];
    groups[kind]={count:keys.length,names:keys.slice(0,limit).map(name=>name.slice(0,140))};
  }
  const fields={};
  for(const key of ['name','version','license','type','packageManager'])if(typeof data[key]==='string')fields[key]=data[key].slice(0,160);
  return {kind:'node-package-manifest',path:manifest,...fields,private:data.private===true,
    lockfiles:lockfiles.filter(name=>names.includes(name)),dependency_groups:groups,
    scripts:Object.keys(data.scripts&&typeof data.scripts==='object'?data.scripts:{}).sort().slice(0,limit).map(name=>name.slice(0,140))};
}

async function inspectArchive(file,size,limit){
  const unzip=process.platform!=='win32'&&zipPattern.test(file);
  const listing=await runProcess(unzip?'unzip':process.platform==='win32'?'tar.exe':'tar',
    unzip?['-Z1',file]:['-tf',file],{timeoutSeconds:10,maxOutputChars:64000});
  if(listing.code!==0||listing.timedOut||listing.error){
    throw new Error('Archive listing failed: '+(listing.error||(listing.timedOut?'timed out':listing.stderr.slice(-1200))));
  }
  const entries=listing.stdout.split(/\r?\n/).filter(Boolean);
  const outputLimited=listing.stdout.length>=64000;
  return {kind:'archive',path:file,bytes:size,entries:entries.slice(0,limit).map(name=>name.slice(0,300)),
    listed_entry_count:entries.length,truncated:outputLimited||entries.length>limit,output_is_tail:outputLimited};
}

export function registerPackageInspectionTools(server,config){
  const resolveExisting=makeExistingPathGuard(config);
  server.tool('package_inspect','Read a Node package.json or list a ZIP/tar-based package archive without installing, executing, or extracting it. Accepts a directory with package.json.',{
    path:z.string().min(1),
    max_entries:z.number().int().min(1).max(100).optional(),
  },async({path:input,max_entries=25})=>{
    try{
      const {real}=await resolveExisting(input);
      const stat=await fs.stat(real);
      if(stat.isDirectory()||path.basename(real).toLowerCase()==='package.json'){
        const manifest=stat.isDirectory()?(await resolveExisting(path.join(real,'package.json'))).real:real;
        return result(await inspectManifest(manifest,max_entries));
      }
      if(stat.isFile()&&archivePattern.test(real))return result(await inspectArchive(real,stat.size,max_entries));
      throw new Error('Use a directory with package.json, package.json itself, or a supported ZIP/tar-based package archive.');
    }catch(error){return result({error:error.message},true);}
  });
}
