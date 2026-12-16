import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {makeExistingPathGuard} from './path-utils.mjs';
import {runProcess} from './runtime.mjs';

const defaultConfig=fileURLToPath(new URL('../../../../Data/LocalComputerSSH/targets.json',import.meta.url));
const idSchema=z.string().regex(/^[\w-]{1,60}$/);
const configSchema=z.record(idSchema,z.object({
  host:z.string().max(253).refine(value=>isIP(value)!==0||/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(value)),
  port:z.number().int().min(1).max(65535).default(22),
  user:z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/),
  identityFile:z.string().min(1),
  knownHostsFile:z.string().min(1),
}));

function result(value,isError=false){
  return {content:[{type:'text',text:JSON.stringify(value)}],...(isError?{isError:true}:{})};
}

async function loadTargets(file){
  let bytes;
  try{bytes=await fs.readFile(file,'utf8');}
  catch(error){if(error.code==='ENOENT')return {};throw error;}
  const parsed=configSchema.safeParse(JSON.parse(bytes.replace(/^\uFEFF/,'')));
  if(!parsed.success)throw new Error('Invalid SSH target profile. Check host, port, user and credential file settings.');
  return parsed.data;
}

async function optionsFor(file,target){
  const targets=await loadTargets(file);
  if(!Object.hasOwn(targets,target))throw new Error('SSH target is not configured. Read ssh_list_targets for available IDs.');
  const profile=targets[target],parent=path.dirname(file);
  const identity=path.resolve(parent,profile.identityFile),known=path.resolve(parent,profile.knownHostsFile);
  if(/["\r\n\0]/.test(known))throw new Error('Invalid known_hosts path in SSH configuration.');
  const nullFile=process.platform==='win32'?'NUL':'/dev/null';
  const options=[
    '-F',nullFile,'-i',identity,'-o',`Port=${profile.port}`,'-o',`User=${profile.user}`,
    '-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes',
    '-o',`UserKnownHostsFile="${known.replaceAll('\\','/')}"`,'-o',`GlobalKnownHostsFile=${nullFile}`,
    '-o','UpdateHostKeys=no','-o','ForwardAgent=no','-o','ClearAllForwardings=yes',
    '-o','ConnectTimeout=5','-o','ConnectionAttempts=1',
  ];
  return {options,host:profile.host};
}

function remoteStatus(target,run){
  const error=run.error||(run.timedOut?'SSH request timed out. Check the remote state before repeating an action.':null);
  return {target,exit_code:run.code??null,timed_out:run.timedOut,
    ...(error?{error}:{}),stdout:run.stdout,stderr:run.stderr,
    output_may_be_truncated:run.stdout.length>=4000||run.stderr.length>=4000};
}

function sftpPath(value){
  if (/["\\\r\n\0*?\[\]]/.test(value)) throw new Error('SFTP paths must be exact paths without quotes, backslashes, or glob characters.');
  return `"${value}"`;
}

export function registerSshTools(server,config,{profilesFile=defaultConfig}={}){
  const resolveExisting=makeExistingPathGuard(config);
  const runOptions={timeoutSeconds:15,maxOutputChars:4000};

  server.tool('ssh_list_targets','List configured SSH target IDs, host and user. This reads host-side settings without connecting to any target.',{},async()=>{
    try{
      const profiles=await loadTargets(profilesFile);
      return result({targets:Object.entries(profiles).map(([id,{host,port,user}])=>({id,host,port,user})),
        ...(Object.keys(profiles).length?{}:{setup:'Configure Data/LocalComputerSSH/targets.json with a verified known_hosts file and an SSH key.'})});
    }catch(error){return result({error:error.message},true);}
  });

  server.tool('ssh_run','Execute a bounded POSIX shell command on a configured SSH target. Returns remote exit code, stdout and stderr. Check the target state before retrying a timed-out action.',{
    target:idSchema,
    command:z.string().min(1).max(20000),
  },async({target,command})=>{
    try{
      const {options,host}=await optionsFor(profilesFile,target);
      const run=await runProcess('ssh',[...options,'-T',host,'sh','-s'],{...runOptions,stdinText:command+'\n'});
      return result(remoteStatus(target,run),run.code!==0||run.timedOut||!!run.error);
    }catch(error){return result({target,error:error.message},true);}
  });

  server.tool('ssh_transfer_file','Upload or download one file using SFTP on a configured target. Uses exact paths and refuses to overwrite. Local and remote parent directories must exist.',{
    target:idSchema,
    direction:z.enum(['upload','download']),
    local_path:z.string().min(1),
    remote_path:z.string().startsWith('/').min(2),
  },async({target,direction,local_path,remote_path})=>{
    let localStage,remoteStage;
    try{
      const {options,host}=await optionsFor(profilesFile,target);
      const remote=sftpPath(remote_path);
      const absolute=path.resolve(local_path);
      const parent=await resolveExisting(path.dirname(absolute));
      const destination=path.join(parent.real,path.basename(absolute));
      const localFormat=value=>sftpPath(process.platform==='win32'?value.replaceAll('\\','/'):value);
      let batch;
      if(direction==='upload'){
        const {real}=await resolveExisting(absolute);
        if(!(await fs.stat(real)).isFile())throw new Error('Upload requires a regular file.');
        remoteStage=path.posix.join(path.posix.dirname(remote_path),'.nori-upload-'+randomUUID());
        const stage=sftpPath(remoteStage);
        batch=`put ${localFormat(real)} ${stage}\nln ${stage} ${remote}\nrm ${stage}\n`;
      }else{
        localStage=await fs.mkdtemp(path.join(parent.real,'.nori-download-'));
        batch=`get ${remote} ${localFormat(path.join(localStage,'download'))}\n`;
      }
      const endpoint=host.includes(':')?`[${host}]`:host;
      const args=[...options,'-b','-',endpoint];
      const run=await runProcess('sftp',args,{...runOptions,stdinText:batch});
      if(run.code!==0||run.timedOut||run.error){
        if(remoteStage&&!run.timedOut&&!run.error){
          const cleanup=await runProcess('sftp',args,{...runOptions,timeoutSeconds:3,stdinText:`rm ${sftpPath(remoteStage)}\n`});
          if(cleanup.code===0)remoteStage=null;
        }
        return result({...remoteStatus(target,run),...(remoteStage?{possible_remote_staging_path:remoteStage}:{})},true);
      }
      if(localStage)await fs.link(path.join(localStage,'download'),destination);
      return result({target,direction,local_path:destination,remote_path,verified_transfer_exit_code:0});
    }catch(error){return result({target,error:error.message,...(remoteStage?{possible_remote_staging_path:remoteStage}:{})},true);}
    finally{if(localStage)await fs.rm(localStage,{recursive:true,force:true}).catch(()=>{});}
  });
}
