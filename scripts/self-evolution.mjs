// Nori Self-Evolution P2: isolated source-stage preparation and verification.
// This is intentionally NOT a live promotion or data migration controller.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ownRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sourceItems=Object.freeze([
  '.gitignore','src','web','Plugins','Config','docs','scripts','tests','third_party',
  'package.json','README.md','Build-Portable.ps1',
  'LICENSE','NOTICE','THIRD_PARTY_LICENSES.md',
  'Start-Nori.cmd','Stop-Nori.cmd','Status-Nori.cmd'
]);
const validName=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
const forbiddenAnywhere=new Set(['.git','Data','local-secrets','logs','secrets','credentials','.nori-test-temp']);
const forbiddenAtRoot=new Set(['Data','dist','Development','Runtime']);
const iso=()=>new Date().toISOString();

function safeStage(base,name){
 if(!validName.test(name))throw new Error('Workspace ID must be 1-48 alphanumeric, dash or underscore characters');
 const folder=path.join(base,name);
 if(path.dirname(folder)!==base)throw new Error('Invalid workspace path');
 return folder;
}
function acceptCopy(src,root){
 const rel=path.relative(root,src);
 if(rel===''||rel==='.')return true;
 const parts=rel.split(path.sep);
 if(forbiddenAtRoot.has(parts[0])||parts.some(piece=>forbiddenAnywhere.has(piece)))return false;
 // Compiled 'dist' folders inside vendored node_modules are REQUIRED by MCP;
 // do not discard them as if they were top-level application build artifacts.
 // Config overrides may contain credentials and host-specific locations.
 if(rel===path.join('Config','Local.cmd'))return false;
 // Never carry runtime cache, generated output or local integration secrets.
 if(rel.split(path.sep).some(piece=>piece==='.env'||piece.startsWith('.env.')||piece.endsWith('.secret')||piece==='credentials.json'))return false;
 // Do not import links that might point to private data outside the source tree.
 if(fs.lstatSync(src).isSymbolicLink())return false;
 return true;
}
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'))}
function writeJson(file,obj){
 const temporary=file+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(temporary,JSON.stringify(obj,null,2)+'\n',{encoding:'utf8',flag:'wx'});fs.renameSync(temporary,file)}
 finally{if(fs.existsSync(temporary))fs.rmSync(temporary,{force:true})}
}
function gitHead(sourceRoot){
 const r=spawnSync('git',['-C',sourceRoot,'rev-parse','HEAD'],{encoding:'utf8',timeout:10000,windowsHide:true});
 return r.status===0?r.stdout.trim():null;
}
function gitDirty(sourceRoot){
 const r=spawnSync('git',['-C',sourceRoot,'status','--porcelain','--untracked-files=normal'],{encoding:'utf8',timeout:10000,windowsHide:true});
 return r.status===0?r.stdout.trim():null;
}

export function prepareWorkspace({
 sourceRoot=ownRoot,workspaceBase=path.join(sourceRoot,'Development','SelfEvolution'),
 name='dev-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+crypto.randomBytes(3).toString('hex')
}={}){
 sourceRoot=path.resolve(sourceRoot);
 workspaceBase=path.resolve(workspaceBase);
 if(workspaceBase===sourceRoot||!workspaceBase.startsWith(sourceRoot+path.sep))
  throw new Error('Workspace base must stay beneath the Nori source root');
 if(!fs.statSync(path.join(sourceRoot,'src'),{throwIfNoEntry:false})?.isDirectory()||
    !fs.existsSync(path.join(sourceRoot,'package.json')))
  throw new Error('Source does not look like a Nori repository');
 const root=safeStage(workspaceBase,name);
 fs.mkdirSync(workspaceBase,{recursive:true});
 fs.mkdirSync(root); // fail if another workspace has this ID
 const copied=[];
 try{
  for(const item of sourceItems){
   const from=path.join(sourceRoot,item);
   if(!fs.existsSync(from))continue;
   const to=path.join(root,item);
   fs.cpSync(from,to,{recursive:true,force:false,errorOnExist:true,
     filter:(entry)=>acceptCopy(entry,sourceRoot)});
   copied.push(item);
  }
  fs.mkdirSync(path.join(root,'Data'),{recursive:true}); // empty, isolated data
  const sourceDirty=gitDirty(sourceRoot);
  const manifest={
   schema:1,kind:'nori-self-evolution-development-copy',createdAt:iso(),
   id:name,sourceVersion:readJson(path.join(sourceRoot,'package.json')).version,
   sourceGitHead:gitHead(sourceRoot),sourceGitDirty:sourceDirty===null?null:sourceDirty!=='',
   copiedItems:copied,isolatedData:'Data/',liveDeployment:false,
   notes:'Source-stage only: no active Core switch, no user Data, no Credential, no live promotion.'
  };
  writeJson(path.join(root,'self-evolution.json'),manifest);
  return {workspace:root,manifest};
 }catch(e){
  // root is new and was created by this function, so cleanup is local and safe.
  fs.rmSync(root,{recursive:true,force:true});
  throw e;
 }
}
export function inspectWorkspace({sourceRoot=ownRoot,workspaceBase=path.join(sourceRoot,'Development','SelfEvolution'),name}={}){
 const base=path.resolve(workspaceBase);
 if(base!==path.resolve(sourceRoot,'Development','SelfEvolution')&&
    !base.startsWith(path.resolve(sourceRoot)+path.sep))throw new Error('Workspace base outside source');
 const folder=safeStage(base,name);
 const manifest=readJson(path.join(folder,'self-evolution.json'));
 if(manifest.kind!=='nori-self-evolution-development-copy'||manifest.id!==name)
  throw new Error('Unrecognized workspace marker');
 const receiptFile=path.join(folder,'Verification','last-result.json');
 return {workspace:folder,manifest,verification:fs.existsSync(receiptFile)?readJson(receiptFile):null};
}
export function verifyWorkspace({sourceRoot=ownRoot,workspaceBase=path.join(sourceRoot,'Development','SelfEvolution'),name,
 testFiles=['tests/core.test.js','tests/plugin-tools.test.js','tests/trusted-autonomy.test.js']}={}){
 const info=inspectWorkspace({sourceRoot,workspaceBase,name});
 const folder=info.workspace;
 const selected=testFiles.map(x=>{
  if(typeof x!=='string'||!/^tests\/[a-zA-Z0-9_.-]+\.test\.js$/.test(x)||
     !fs.statSync(path.join(folder,x),{throwIfNoEntry:false})?.isFile())
   throw new Error('Invalid or missing test file: '+x);
  return x;
 });
 if(!fs.existsSync(path.join(folder,'src','server.js')))throw new Error('Missing staged src/server.js');
 const env={...process.env,NORI_DATA_DIR:path.join(folder,'Data')};
 // A code copy never inherits implicit trusted host access during smoke tests.
 env.NORI_TRUSTED_AGENT='0';
 env.NORI_LOCAL_COMPUTER_FULL_ACCESS='false';
 const syntax=spawnSync(process.execPath,['--check','src/server.js'],{
  cwd:folder,encoding:'utf8',timeout:30000,windowsHide:true,env,maxBuffer:2*1024*1024
 });
 const tests=syntax.status===0?spawnSync(process.execPath,['--test',...selected],{
  cwd:folder,encoding:'utf8',timeout:120000,windowsHide:true,env,maxBuffer:3*1024*1024
 }):null;
 const success=syntax.status===0&&tests?.status===0;
 const receipt={schema:1,verifiedAt:iso(),workspaceId:name,success,
  checks:[{name:'server-syntax',exitCode:syntax.status,error:syntax.error?.message||null},
   {name:'isolated-tests',files:selected,exitCode:tests?.status??null,error:tests?.error?.message||null}],
  output:(tests?.stdout||syntax.stdout||'').slice(-12000),
  stderr:(tests?.stderr||syntax.stderr||'').slice(-6000)};
 fs.mkdirSync(path.join(folder,'Verification'),{recursive:true});
 writeJson(path.join(folder,'Verification','last-result.json'),receipt);
 return {workspace:folder,...receipt};
}
function cli(){
 const [command,name]=process.argv.slice(2);
 const result=command==='prepare'?prepareWorkspace({name:name||undefined})
  :command==='status'?inspectWorkspace({name})
  :command==='verify'?verifyWorkspace({name})
  :null;
 if(!result)throw new Error('Usage: node scripts/self-evolution.mjs prepare [workspace-id] | status <id> | verify <id>');
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
 if(command==='verify'&&!result.success)process.exitCode=2;
}
const invoked=process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(invoked){try{cli()}catch(error){process.stderr.write('Self-Evolution: '+error.message+'\n');process.exitCode=1}}
