import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {portableNodeEnvironment} from './portable-node-env.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const now=()=>new Date().toISOString();
const procId=/^proc-\d{1,20}-\d{1,12}$/;
const digest=/^[a-f0-9]{64}$/i;
const scopeSchema={type:'string',enum:['scratch','group'],description:'Default scratch for this Session; group is durable and shared by its Agents.'};
const pathSchema={type:'string',minLength:1,maxLength:1024,description:'Relative path within the selected Workspace scope; never an absolute path.'};
const tool=(name,description,properties,required=[],safety='read-only')=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},metadata:{family:'execution-workspace',safety}});
export const executionWorkspaceTools=[
 tool('workspace_info','Inspect automatic Execution Workspace directories, supported native runtimes and ownership. Scripts are native user-level code, not an OS sandbox.',{}),
 tool('workspace_list_files','List files in scratch or Group Workspace; include actual size, scope and known script creation provenance.',{scope:scopeSchema,path:{...pathSchema,minLength:0},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}),
 tool('workspace_read_file','Read exact bounded text bytes and SHA256 of a Workspace file. Use offset_bytes to continue.',{scope:scopeSchema,path:pathSchema,offset_bytes:{type:'integer',minimum:0},max_bytes:{type:'integer',minimum:1,maximum:60000}},['path']),
 tool('workspace_write_script','Create or atomically replace/append text script in automatic Workspace. Existing different bytes require expected_sha256; creates containing directories.',{scope:scopeSchema,path:pathSchema,content:{type:'string',maxLength:20000},mode:{type:'string',enum:['replace','append']},expected_sha256:{type:'string',pattern:'^[a-fA-F0-9]{64}$'}},['path','content'],'filesystem-write'),
 tool('workspace_run_script','Start script using a registered native Runtime with verified Windows process-tree ownership. Returns managed process session_id; observe session_status/read_process_events before claiming completion. Scripts execute under current OS account.',{scope:scopeSchema,path:pathSchema,runtime:{type:'string',enum:['python','node','powershell']},args:{type:'array',maxItems:100,items:{type:'string',maxLength:4000}},interactive:{type:'boolean',description:'Allow write_process_input for this run; default false.'},cwd:{...pathSchema,minLength:0},expected_sha256:{type:'string',pattern:'^[a-fA-F0-9]{64}$'}},['path','runtime'],'process-execution'),
 tool('workspace_list_runs','List recent Workspace script receipts; active, completed, failed or interrupted, not permission or proof of business outcome.',{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:50}}),
 tool('workspace_publish_file','Copy a regular Workspace file to this Session’s durable Group Files Output archive; verify byte SHA256 and return download reference.',{scope:scopeSchema,path:pathSchema,expected_sha256:{type:'string',pattern:'^[a-fA-F0-9]{64}$'}},['path'],'filesystem-write')
];
const names=new Set(executionWorkspaceTools.map(t=>t.name));
export const isExecutionWorkspaceTool=name=>names.has(name);
const sessionIdSchema={type:'string',minLength:1};
export const executionProcessTools=[
 tool('session_status','Read actual managed process session status',{session_id:sessionIdSchema,include_output_tail:{type:'boolean'},output_tail_chars:{type:'integer',minimum:100,maximum:10000}},['session_id']),
 tool('read_process_events','Read cursor-based managed process events',{session_id:sessionIdSchema,after_seq:{type:'integer',minimum:0},max_events:{type:'integer',minimum:1,maximum:1000}},['session_id']),
 tool('read_process_output','Read buffered process output; Workspace retains durable evidence',{session_id:sessionIdSchema,clear:{type:'boolean'}},['session_id']),
 tool('wait_session','Wait briefly for managed process; timeout does not stop work',{session_id:sessionIdSchema,timeout_seconds:{type:'number',minimum:0,maximum:3},poll_interval_ms:{type:'integer',minimum:25,maximum:2000},include_output_tail:{type:'boolean'},output_tail_chars:{type:'integer',minimum:100,maximum:50000}},['session_id']),
 tool('terminate_process','Terminate exact owned process session',{session_id:sessionIdSchema},['session_id'],'process-execution'),
 tool('write_process_input','Send stdin to an interactive managed process',{session_id:sessionIdSchema,input:{type:'string',maxLength:20000},newline:{type:'boolean'}},['session_id','input'],'process-execution')
];
const standardProcesses=new Set(executionProcessTools.map(t=>t.name));
export const isWorkspaceProcessTool=name=>standardProcesses.has(name);
export const isWorkspaceProcessId=id=>typeof id==='string'&&/^proc-\d{1,20}-9\d{11}$/.test(id);

function validateRelative(value,{empty=false}={}){
 if(empty&&(value===undefined||value===''))return [];
 if(typeof value!=='string'||!value||value.length>1024||/^[\\/]|^[a-z]:/i.test(value))throw fail('Invalid relative Workspace path');
 const parts=value.split(/[\\/]/);
 if(parts.some(p=>!p||p==='.'||p==='..'||p.length>180||/[<>:"|?*\u0000-\u001f]/.test(p)||/[. ]$/.test(p)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p)))throw fail('Invalid relative Workspace path segment');
 return parts;
}
function norm(p){const resolved=path.resolve(p);return process.platform==='win32'?resolved.toLowerCase():resolved;}
function inside(base,p){return norm(p)===norm(base)||norm(p).startsWith(norm(base)+path.sep);}
function checkEntry(base,p,kind){
 let stat;try{stat=fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')throw fail('Workspace path not found',404);throw e;}
 if(stat.isSymbolicLink()||!inside(base,fs.realpathSync(p)))throw fail('Workspace path crosses a link or scope boundary',403);
 if(kind==='directory'&&!stat.isDirectory()||kind==='file'&&!stat.isFile())throw fail('Unexpected Workspace path type');
 return stat;
}
function walk(base,parts,{create=false,file=false}={}){
 let cur=base;
 for(let i=0;i<parts.length;i++){
  cur=path.join(cur,parts[i]);
  const last=file&&i===parts.length-1;
  if(last)break;
  if(create){try{fs.mkdirSync(cur);}catch(error){if(error.code!=='EEXIST')throw error;}}
  checkEntry(base,cur,'directory');
 }
 return cur;
}
function atomic(file,bytes){
 const temp=path.join(path.dirname(file),'.nori-'+crypto.randomUUID()+'.tmp');
 try{const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,file);}
 finally{try{fs.rmSync(temp,{force:true});}catch{}}
}
const writeJson=(file,record)=>atomic(file,Buffer.from(JSON.stringify(record,null,2)+'\n'));
function readJson(file){try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function hashFile(file){
 const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex');
}
function requireDigest(value){if(value!==undefined&&(typeof value!=='string'||!digest.test(value)))throw fail('expected_sha256 must be exactly 64 hex characters');}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function integer(v,def,min,max){if(v===undefined)return def;if(!Number.isSafeInteger(v)||v<min||v>max)throw fail('Invalid bounded numeric argument');return v;}
const eventLimit=320000;
let sequence=900000000000;

export function createExecutionWorkspace({store,projectDir,runtimeRoot=path.join(projectDir,'Runtime','Execution'),attachments}){
 const dataRoot=fs.realpathSync(store.baseDir),active=new Map();
 let closing=false,closePromise=null;
 const helper=path.resolve(runtimeRoot,'NoriJobRunner.exe');
 const runtimeEnv=process.env.SystemRoot||process.env.WINDIR||'C:\\Windows';
 const runtimeDescriptors=[
  {id:'node',executable:fs.existsSync(path.join(projectDir,'Runtime','node.exe'))?path.join(projectDir,'Runtime','node.exe'):process.execPath,extensions:['.js','.mjs','.cjs'],ownership:'bundled-or-current-core'},
  {id:'python',executable:path.join(runtimeRoot,'Python','python.exe'),extensions:['.py'],ownership:'bundled-portable'},
  {id:'powershell',executable:path.join(runtimeEnv,'System32','WindowsPowerShell','v1.0','powershell.exe'),extensions:['.ps1'],ownership:'OS-provided; respects host execution policy'}
 ];
 const runnerAvailable=()=>process.platform==='win32'&&fs.existsSync(helper);
 const catalog=()=>runtimeDescriptors.map(r=>({id:r.id,ownership:r.ownership,extensions:r.extensions,available:runnerAvailable()&&fs.existsSync(r.executable),
  reason:!runnerAvailable()?'Windows owned Job runner unavailable':!fs.existsSync(r.executable)?'Runtime not installed in this portable environment':null}));
 function requireScope(gid,sid){
  const group=store.getGroup(gid);if(typeof sid!=='string'||!sid)throw fail('An exact Session scope is required for Execution Workspace');
  const session=store.getSession(gid,sid);
  return {group,session};
 }
 function paths(gid,sid){
  requireScope(gid,sid);
  const group=walk(dataRoot,['SessionGroups',gid,'Exec'],{create:true});
  const shared=walk(group,['Shared'],{create:true});
  const scratch=walk(dataRoot,['SessionGroups',gid,'Sessions',sid,'Exec'],{create:true});
  for(const base of [shared,scratch])for(const name of ['Scripts','Data','Outputs'])walk(base,[name],{create:true});
  const packages=walk(shared,['Packages','python'],{create:true});
  return {group,shared,scratch,packages,runs:walk(group,['Runs'],{create:true}),metadata:walk(group,['Files'],{create:true})};
 }
 function resolveScope(gid,sid,scope='scratch'){
  if(!['scratch','group'].includes(scope))throw fail('Invalid Workspace scope');
  const p=paths(gid,sid);return {...p,scope,base:scope==='group'?p.shared:p.scratch};
 }
 function metaPath(p,sid,relative){return path.join(p.metadata,sha(JSON.stringify([p.scope,p.scope==='scratch'?sid:null,relative]))+'.json');}
 function fileMeta(p,sid,relative){return readJson(metaPath(p,sid,relative));}
 function verifyRunAccess(gid,sid,record){
  if(record.groupId!==gid)throw fail('Workspace process not found in this Group',404);
  const group=store.getGroup(gid);
  if(sid&&sid!==record.ownerSessionId&&sid!==group.rootSessionId)throw fail('Workspace process belongs to another Session scope',403);
 }
 function groupRuns(gid,{create=false}={}){
  store.getGroup(gid);try{return walk(dataRoot,['SessionGroups',gid,'Exec','Runs'],{create});}catch(e){if(e.status===404&&!create)return null;throw e;}
 }
 function runDirectory(gid,id,{create=false}={}){
  if(typeof id!=='string'||!procId.test(id))throw fail('Invalid Workspace process session ID');
  const runs=groupRuns(gid,{create});if(!runs)throw fail('Workspace process not found',404);
  return walk(runs,[id],{create});
 }
 function findRun(gid,id,sid=null){
  const live=active.get(id);
  if(live){verifyRunAccess(gid,sid,live.record);return live;}
  const dir=runDirectory(gid,id);const record=readJson(path.join(dir,'record.json'));
  if(!record||record.session_id!==id)throw fail('Workspace process not found',404);
  verifyRunAccess(gid,sid,record);
  // Previous Core death cannot resume a script automatically. The native
  // Job supervisor owns cancellation on owner loss. No fabricated success.
  if(record.running){
    const proof=readJson(path.join(dir,'job.json'));
    const done=proof?.contract==='nori.windows.job.v1'&&proof.status==='completed'&&proof.activeProcesses===0&&Number.isInteger(proof.primaryExitCode);
    record.running=false;record.completed=true;record.streams_closed=false;record.completed_at=now();
    record.job_status=done?'completed':'owner_lost_or_unverified';record.active_processes=done?0:null;
    record.exit_code=done?proof.primaryExitCode:null;
    record.status=done?(record.exit_code===0?'completed':'failed'):'interrupted';
    record.recovered=true;writeJson(path.join(dir,'record.json'),record);
  }
  const raw=path.join(dir,'events.jsonl');let events=[];
  try{events=fs.readFileSync(raw,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch(error){if(error.code!=='ENOENT')throw error;}
  return {record,dir,events};
 }
 function saveRun(run){writeJson(path.join(run.dir,'record.json'),run.record);}
 function push(run,type,data={}){
  const event={seq:++run.seq,timestamp:now(),type,...data};
  const line=JSON.stringify(event)+'\n',size=Buffer.byteLength(line);
  run.events.push(event);run.eventBytes+=size;
  if(run.eventBytes>eventLimit){
   while(run.eventBytes>eventLimit*0.7&&run.events.length>1){run.eventBytes-=Buffer.byteLength(JSON.stringify(run.events.shift())+'\n');}
   atomic(path.join(run.dir,'events.jsonl'),Buffer.from(run.events.map(x=>JSON.stringify(x)+'\n').join('')));
   run.record.output_truncated=true;
  }else fs.appendFileSync(path.join(run.dir,'events.jsonl'),line,'utf8');
 }
 function proof(run){try{const p=readJson(path.join(run.dir,'job.json'));return p?.contract==='nori.windows.job.v1'&&p.ownerPid===process.pid?p:null;}catch{return null;}}
 function view(run){
  const p=run.child?proof(run):null;
  return {...run.record,...(p&&run.record.running?{job_status:p.status,primary_pid:p.primaryPid}:{}),next_seq:(run.events.at(-1)?.seq??0)+1,dropped_through_seq:Math.max(0,(run.events[0]?.seq??1)-1)};
 }
 function output(run,limit=18000){
  const result={stdout:'',stderr:''};
  for(const ev of run.events)if(ev.type==='output'&&Object.hasOwn(result,ev.stream))result[ev.stream]+=ev.text;
  for(const k of Object.keys(result))result[k]=result[k].slice(-limit);
  return result;
 }
 function finish(run,code,signal,error){
  if(!run.record.running)return;
  const p=proof(run),complete=p?.status==='completed'&&p.activeProcesses===0&&Number.isSafeInteger(p.primaryExitCode);
  Object.assign(run.record,{running:false,completed:true,streams_closed:true,completed_at:now(),closed_at:now(),
    exit_code:complete?p.primaryExitCode:null,helper_exit_code:code??null,signal:signal??null,job_status:p?.status||'unverified',
    active_processes:complete?0:null,status:run.stopping?'interrupted':complete?(p.primaryExitCode===0?'completed':'failed'):
      p?.status==='launch_failed'?'launch_failed':'failed',...(error?{error_code:error.code||'runner_error'}:{})});
  try{const actual=sha(fs.readFileSync(run.script));run.record.source_changed=actual!==run.record.script_sha256;}catch{run.record.source_changed=null;}
  // A deep-path fallback is private to this run. Do not touch ordinary Session Temp.
  if(run.shortTemp){try{checkEntry(dataRoot,run.shortTemp,'directory');fs.rmSync(run.shortTemp,{recursive:true,force:true,maxRetries:3,retryDelay:50});run.record.temp_cleaned=true;}catch{run.record.temp_cleaned=false;}}
  try{push(run,'lifecycle',{status:run.record.status,exit_code:run.record.exit_code});saveRun(run);}finally{active.delete(run.record.session_id);run.resolve();}
 }
 async function stopRun(run){
  if(!run.record.running)return view(run);
  run.stopping=true;run.record.stop_requested_at=now();saveRun(run);
  // The native owner wrapper's Job Object kills all assigned descendants
  // when this handle closes, even if a child detached/primary exited.
  if(!run.child.kill()&&run.record.running)throw fail('Could not request termination of owned Workspace runner',503);
  const deadline=Date.now()+10000;while(run.record.running&&Date.now()<deadline)await pause(30);
  if(run.record.running)throw fail('Owned Workspace runner did not settle after stop',503);
  return {...view(run),termination_requested:true};
 }
 function safeEnvironment(p,run){
  const env={};for(const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','OS','PROCESSOR_ARCHITECTURE']){const value=Object.entries(process.env).find(([k])=>k.toLowerCase()===key.toLowerCase())?.[1];if(value)env[key]=value;}
  env.SystemRoot=env.SystemRoot||runtimeEnv;
  env.Path=[...new Set([...runtimeDescriptors.map(r=>path.dirname(r.executable)),path.join(runtimeEnv,'System32'),runtimeEnv])].join(path.delimiter);
  const home=walk(p.scratch,['RuntimeHome'],{create:true});
  // The pinned Windows npm can hang with native TEMP paths above 220 characters.
  // Keep the existing Session Temp when short; for deeper installations use a
  // compact installation-owned, exclusive disposable Job directory. HOME and
  // npm cache/config/prefix retain the original per-session state.
  let temp;
  if(process.platform==='win32'){
    const ordinary=path.join(path.dirname(p.scratch),'Temp');
    if(ordinary.length<210)temp=walk(path.dirname(p.scratch),['Temp'],{create:true});
    else{
      const parts=['Runtime','ExecTemp',run.record.session_id];
      const short=path.join(dataRoot,...parts);
      if(short.length>=210)throw fail('Windows Workspace temporary directory is too deep for the bundled npm runtime; relocate Nori or Data to a shorter folder',409);
      const parent=walk(dataRoot,parts.slice(0,-1),{create:true});
      const candidate=path.join(parent,parts.at(-1));
      fs.mkdirSync(candidate);checkEntry(dataRoot,candidate,'directory');
      run.shortTemp=candidate;temp=candidate;
    }
  }else temp=walk(home,['Temp'],{create:true});
  Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp,
    NORI_WORKSPACE:p.base,NORI_GROUP_WORKSPACE:p.shared,NORI_SESSION_WORKSPACE:p.scratch});
  return portableNodeEnvironment({projectDir,dataDir:store.baseDir,env,workspaceHome:home}).env;
 }
 async function startRun(gid,sid,args,p){
  if(closing)throw fail('Execution Workspace is draining',503);
  const runtime=runtimeDescriptors.find(x=>x.id===args.runtime);
  if(!runtime||!runnerAvailable()||!fs.existsSync(runtime.executable))throw fail('Selected Workspace native runtime is unavailable',503);
  const relative=validateRelative(args.path).join('/');
  const script=walk(p.base,relative.split('/'),{file:true});
  checkEntry(p.base,script,'file');
  if(!runtime.extensions.includes(path.extname(script).toLowerCase()))throw fail('Script extension does not match selected runtime');
  const argv=args.args??[];if(!Array.isArray(argv)||argv.length>100||argv.some(x=>typeof x!=='string'||x.length>4000||x.includes('\0')))throw fail('Invalid script arguments');
  requireDigest(args.expected_sha256);const scriptHash=await hashFile(script);
  if(args.expected_sha256&&scriptHash!==args.expected_sha256.toLowerCase())throw fail('Script SHA256 changed before execution',409);
  const cwd=walk(p.base,validateRelative(args.cwd,{empty:true}));checkEntry(p.base,cwd,'directory');
  // Windows process current-directory limits apply even when Node can read long paths.
  // Never attempt an unlaunchable cwd or leave an unhandled libuv stream failure.
  if(process.platform==='win32'&&(cwd.length>=260||projectDir.length>=260))throw fail('Windows process working directory exceeds 259 characters; use a shorter Workspace cwd or relocate Nori to a shorter path',409);
  let scriptArgs=runtime.id==='node'?[script,...argv]:runtime.id==='powershell'?['-NoLogo','-NoProfile','-NonInteractive','-File',script,...argv]:
   ['-I','-B','-c','import sys,os,runpy; packages,script=sys.argv[1:3]; sys.path[:0]=[os.path.dirname(script),packages]; sys.argv=[script]+sys.argv[3:]; runpy.run_path(script,run_name="__main__")',p.packages,script,...argv];
  if(closing)throw fail('Execution Workspace is draining',503);
  const id='proc-'+Date.now()+'-'+(++sequence);
  const dir=runDirectory(gid,id,{create:true});
  let resolve;const done=new Promise(r=>resolve=r);
  const record={contract:'nori.workspace-run.v1',session_id:id,groupId:gid,ownerSessionId:sid,runtime:runtime.id,scope:p.scope,script:relative,script_sha256:scriptHash,
   cwd:args.cwd||'',interactive:args.interactive===true,started_at:now(),running:true,completed:false,streams_closed:false,status:'starting',exit_code:null,job_status:'starting'};
  const run={record,dir,script,seq:0,eventBytes:0,events:[],resolve,done,stopping:false};
  saveRun(run);active.set(id,run);
  try{
    run.child=spawn(helper,['--owner',String(process.pid),'--cwd',cwd,'--receipt',path.join(dir,'job.json'),'--',runtime.executable,...scriptArgs],
      {cwd:projectDir,env:safeEnvironment(p,run),stdio:[record.interactive?'pipe':'ignore','pipe','pipe'],windowsHide:true});
    run.child.stdin?.on('error',()=>{});
    record.pid=run.child.pid??null;saveRun(run);
    for(const stream of ['stdout','stderr']){
      run.child[stream].on('error',err=>{if(run.record.running){run.record.stream_error=err.code||'stream_error';saveRun(run);}});
      run.child[stream].setEncoding('utf8');
      run.child[stream].on('data',chunk=>{for(let i=0;i<chunk.length;i+=4000)push(run,'output',{stream,text:chunk.slice(i,i+4000)});});
    }
    run.child.once('error',err=>finish(run,null,null,err));
    run.child.once('close',(code,signal)=>finish(run,code,signal));
    const end=Date.now()+5000;
    while(record.running&&Date.now()<end){const p=proof(run);if(p?.status==='started'||p?.status==='completed')break;await pause(20);}
    if(record.running&&record.stream_error){await stopRun(run);throw fail('Workspace process output channel failed: '+record.stream_error,503);}
    if(record.running&&!proof(run)){await stopRun(run);throw fail('Owned Job admission could not be verified',503);}
    if(record.running){record.status='running';record.job_status='started';saveRun(run);}
    return view(run);
  }catch(error){
    if(record.running){if(run.child){try{await stopRun(run);}catch{}}else finish(run,null,null,error);}
    throw error;
  }
 }
 async function invoke(gid,sid,name,args={}){
  if(!args||typeof args!=='object'||Array.isArray(args))throw fail('Workspace arguments must be an object');
  if(isWorkspaceProcessTool(name)){
    const run=findRun(gid,args.session_id,sid);
    if(name==='terminate_process')return run.record.running?stopRun(run):{...view(run),termination_requested:false};
    if(name==='session_status')return {...view(run),...(args.include_output_tail?{output_tail:output(run,integer(args.output_tail_chars,3000,100,10000))}:{})};
    if(name==='read_process_output')return {...view(run),...output(run),...(args.clear?{cleared:false,note:'Durable Workspace evidence retained; use cursor-based reads'}:{})};
    if(name==='wait_session'){const seconds=args.timeout_seconds??1;if(typeof seconds!=='number'||seconds<0||seconds>3)throw fail('Invalid wait timeout');if(run.record.running&&run.done)await Promise.race([run.done,pause(seconds*1000)]);return {...view(run),...(args.include_output_tail?{output_tail:output(run,integer(args.output_tail_chars,1000,100,50000))}:{})};}
    if(name==='write_process_input'){if(!run.record.running||!run.record.interactive||!run.child?.stdin?.writable)throw fail('Workspace process is absent, completed, or not interactive',409);if(typeof args.input!=='string'||args.input.length>20000)throw fail('Invalid process input');await new Promise((resolve,reject)=>run.child.stdin.write(args.input+(args.newline===false?'':'\n'),error=>error?reject(error):resolve()));return {session_id:run.record.session_id,written:true};}
    const after=integer(args.after_seq,0,0,Number.MAX_SAFE_INTEGER),limit=integer(args.max_events,100,1,1000),events=[];let bytes=0;
    for(const item of run.events)if(item.seq>after&&events.length<limit){const size=Buffer.byteLength(JSON.stringify(item));if(bytes+size>85000)break;bytes+=size;events.push(item);}
    return {session:view(run),events,next_seq:events.length?events.at(-1).seq+1:after+1,dropped_through_seq:Math.max(0,(run.events[0]?.seq??1)-1),has_more:run.events.some(x=>x.seq>(events.at(-1)?.seq??after))};
  }
  if(!isExecutionWorkspaceTool(name))throw fail('Unknown Workspace tool',404);
  const p=resolveScope(gid,sid,args.scope);
  if(name==='workspace_info')return {scratch:{root:p.scratch,ownerSessionId:sid},group:{root:p.shared,shared:true},runtimes:catalog(),processOwnership:'Windows Job Object; native user-account code, not an OS sandbox',defaultScope:'scratch',toolPermission:'LocalComputer'};
  if(name==='workspace_list_runs'){
    const offset=integer(args.offset,0,0,Number.MAX_SAFE_INTEGER),limit=integer(args.limit,20,1,50),group=store.getGroup(gid);
    const summaries=[];
    for(const entry of fs.readdirSync(p.runs,{withFileTypes:true}))if(entry.isDirectory()&&procId.test(entry.name)){
      const run=readJson(path.join(p.runs,entry.name,'record.json'));if(run?.groupId===gid&&(run.ownerSessionId===sid||group.rootSessionId===sid))summaries.push(run);
    }
    summaries.sort((a,b)=>b.started_at.localeCompare(a.started_at));
    return {runs:summaries.slice(offset,offset+limit).map(x=>view(findRun(gid,x.session_id,sid))),total:summaries.length,offset};
  }
  if(name==='workspace_list_files'){
    const segments=validateRelative(args.path,{empty:true}),dir=walk(p.base,segments);
    checkEntry(p.base,dir,'directory');
    const offset=integer(args.offset,0,0,Number.MAX_SAFE_INTEGER),limit=integer(args.limit,40,1,200),entries=[];
    const list=fs.readdirSync(dir,{withFileTypes:true}).filter(x=>!x.isSymbolicLink()).sort((a,b)=>a.name.localeCompare(b.name));
    for(const item of list.slice(offset,offset+limit)){
      const f=path.join(dir,item.name),relative=[...segments,item.name].join('/'),stat=checkEntry(p.base,f);
      const meta=fileMeta(p,sid,relative);
      const verified=meta&&stat.isFile()&&meta.size===stat.size&&meta.modifiedMs===stat.mtimeMs;
      entries.push({path:relative,name:item.name,directory:stat.isDirectory(),size:stat.size,modifiedAt:stat.mtime.toISOString(),
       ...(verified?{createdBySessionId:meta.ownerSessionId,sha256:meta.sha256}:{origin:p.scope==='scratch'?'session_scratch':'unattributed'})});
    }
    return {scope:p.scope,path:segments.join('/'),entries,total:list.length,offset};
  }
  if(name==='workspace_run_script')return startRun(gid,sid,args,p);
  const segments=validateRelative(args.path),relative=segments.join('/');
  if(name==='workspace_write_script'){
    if(closing)throw fail('Execution Workspace is draining',503);
    if(typeof args.content!=='string'||Buffer.byteLength(args.content)>60000)throw fail('Provide bounded script text');
    requireDigest(args.expected_sha256);
    if(args.mode!==undefined&&!['replace','append'].includes(args.mode))throw fail('Invalid Workspace write mode');
    const file=walk(p.base,segments,{create:true,file:true});
    if([...active.values()].some(run=>norm(run.script)===norm(file)))throw fail('Cannot overwrite a running Workspace script',409);
    let before=null,prior=null;
    if(fs.existsSync(file)){const stat=checkEntry(p.base,file,'file');if(stat.size>4*1024*1024)throw fail('Workspace text edit exceeds 4 MiB',413);prior=fs.readFileSync(file);before=sha(prior);}
    if(args.expected_sha256&&before!==args.expected_sha256.toLowerCase())throw fail('Expected script SHA256 does not match current bytes',409);
    const bytes=args.mode==='append'&&prior?Buffer.concat([prior,Buffer.from(args.content)]):Buffer.from(args.content);
    if(bytes.length>4*1024*1024)throw fail('Workspace text file exceeds 4 MiB',413);
    const target=sha(bytes);
    if(prior&&before!==target&&!args.expected_sha256)throw fail('Workspace file already exists; provide its exact expected_sha256 before editing',409);
    if(before!==target)atomic(file,bytes);
    const observed=sha(fs.readFileSync(file));if(observed!==target)throw fail('Workspace script readback mismatch',409);
    const stat=checkEntry(p.base,file,'file');
    const meta={scope:p.scope,path:relative,ownerSessionId:sid,sha256:observed,size:stat.size,modifiedMs:stat.mtimeMs,updatedAt:now()};
    writeJson(metaPath(p,sid,relative),meta);
    return {...meta,contract:'workspace_file.v1',writeAttempted:before!==target,beforeSha256:before,targetSha256:target,observedSha256:observed,matchesTarget:true,status:before===target?'unchanged':'applied'};
  }
  const file=walk(p.base,segments,{file:true}),stat=checkEntry(p.base,file,'file');
  if(name==='workspace_read_file'){
    const offset=integer(args.offset_bytes,0,0,Number.MAX_SAFE_INTEGER),max=integer(args.max_bytes,16000,1,60000);
    if(offset>stat.size)throw fail('Read offset exceeds file size');
    const hash=await hashFile(file),fd=fs.openSync(file,'r'),buffer=Buffer.alloc(Math.min(max,stat.size-offset));
    let n;try{n=fs.readSync(fd,buffer,0,buffer.length,offset);}finally{fs.closeSync(fd);}
    const after=checkEntry(p.base,file,'file');if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)throw fail('Workspace file changed during read',409);
    return {scope:p.scope,path:relative,sha256:hash,size:stat.size,text:buffer.subarray(0,n).toString('utf8'),offset_bytes:offset,next_offset:offset+n<stat.size?offset+n:null};
  }
  if(name==='workspace_publish_file'){
    if(closing)throw fail('Execution Workspace is draining',503);if(!attachments?.outputFolder)throw fail('Group Files output unavailable',503);requireDigest(args.expected_sha256);
    const id=crypto.randomUUID(),targetDir=attachments.outputFolder(gid,sid,id),target=path.join(targetDir,path.basename(file)),tmp=path.join(p.group,'.publish-'+id+'.tmp');
    try{
      const before=await hashFile(file);if(args.expected_sha256&&before!==args.expected_sha256.toLowerCase())throw fail('Workspace artifact SHA256 mismatch',409);
      await fsp.copyFile(file,tmp,fs.constants.COPYFILE_EXCL);
      const verified=await hashFile(tmp),after=await hashFile(file);if(verified!==before||after!==before)throw fail('Workspace artifact changed during publish',409);
      if(closing)throw fail('Execution Workspace is draining',503);
      await fsp.rename(tmp,target);
      return {published:true,scope:p.scope,path:relative,ownerSessionId:sid,sha256:verified,size:stat.size,absolutePath:target,
        downloadUrl:'/api/groups/'+gid+'/outputs/'+sid+'/download?path='+encodeURIComponent(id+'/'+path.basename(file))};
    }finally{await fsp.rm(tmp,{force:true}).catch(()=>{});}
  }
 }
 return {
  invoke,
  tools:executionWorkspaceTools,
  hasProcess(gid,id){if(!procId.test(id||''))return false;if(active.has(id))return active.get(id).record.groupId===gid;try{return !!readJson(path.join(runDirectory(gid,id),'record.json'));}catch{return false;}},
  async stopOwned(gid,id){const run=findRun(gid,id);return run.record.running?stopRun(run):view(run);},
  activeCount(gid=null,sid=null){return [...active.values()].filter(r=>(!gid||r.record.groupId===gid)&&(!sid||r.record.ownerSessionId===sid)).length;},
  close(){if(closePromise)return closePromise;closing=true;closePromise=Promise.all([...active.values()].map(stopRun)).then(()=>undefined);return closePromise;}
 };
}
