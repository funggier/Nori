import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {readScopedText,resolveScopedRead,withinScope} from '../Plugins/LocalComputer/vendor/modules/scoped-filesystem.mjs';
import {classifyLocalBlocker,parseLocalScopeCommand} from '../src/core/local-scope.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createStore} from '../src/core/storage.js';

const result=(text,isError=false)=>({isError,content:[{type:'text',text}]});

test('Allow All leaves local filesystem scope in effect and a chat grant is audited, persistent, scoped and revocable',async(t)=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'nori-scope-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:60}));
 const top=await fs.realpath(temp);
 const dirs={base:path.join(top,'allowed'),repo:path.join(top,'repo'),sibling:path.join(top,'repo-also'),plugins:path.join(top,'Plugins')};
 await Promise.all(Object.values(dirs).map(dir=>fs.mkdir(dir)));
 await fs.mkdir(path.join(dirs.plugins,'LocalComputer'));
 await fs.writeFile(path.join(dirs.plugins,'LocalComputer','plugin.json'),'{}');
 const makeFile=(dir,content)=>fs.writeFile(path.join(dir,'item.txt'),content);
 await Promise.all([makeFile(dirs.base,'base'),makeFile(dirs.repo,'repo'),makeFile(dirs.sibling,'elsewhere')]);
 const asPath=dir=>({path:path.join(dir,'item.txt')});
 const dataDir=path.join(top,'Data');
 let store=createStore(dataDir);
 const group=store.createGroup('Owner'),other=store.createGroup('Other group');
 for(const {id} of [group,other]){
  store.setPluginAccess(id,'LocalComputer',true,0);
  store.setPluginPermission(id,'LocalComputer','allow',1,true);
 }
 let scopedCalls=0;
 const adapter={
  async listLocalComputerTools(){return ['read_text_file','write_file'].map(name=>({name,metadata:{safety:name.startsWith('read')?'read-only':'write'}}));},
  async invokeLocalComputer(name,args){
   if(!withinScope(args.path,dirs.base))return result('Access denied - path outside allowed directories: '+args.path+'\nEXTRA_SECRET',true);
   return result(await fs.readFile(args.path,'utf8'));
  },
  async invokeScopedLocalComputer(name,args,root){
   scopedCalls++;
   try{return result(await readScopedText(args.path,root));}
   catch(error){return {...result(error.message,true),_meta:{noriFsError:error.code}};}
  }
 };
 let broker=createToolBroker({pluginDir:dirs.plugins,store,adapter});
 async function call(id,name,dir,confirmed=false){
  const ticket=await broker.prepare(id,name,asPath(dir));
  return broker.execute(id,ticket.ticketId,confirmed);
 }
 assert.equal((await call(group.id,'read_text_file',dirs.base)).result.content[0].text,'base');
 const blocked=await call(group.id,'read_text_file',dirs.repo);
 assert.equal(blocked.blocker.kind,'path_scope');
 assert.equal(blocked.blocker.scopeSupported,true);
 assert.equal(blocked.blocker.path,asPath(dirs.repo).path);
 assert.doesNotMatch(JSON.stringify(blocked),/EXTRA_SECRET/);
 assert.equal(store.getPluginAccess(group.id).permissions.LocalComputer,'allow');

 const command=parseLocalScopeCommand('อนุญาตพาธ "'+dirs.repo+'"');
 assert.deepEqual(command,{operation:'grant',root:dirs.repo});
 const approval=await broker.grantPath(group.id,command.root);
 assert.equal(approval.access,'read');
 assert.equal(approval.root,dirs.repo);
 assert.equal(approval.id,(await broker.grantPath(group.id,command.root)).id);
 assert.equal(await call(group.id,'read_text_file',dirs.repo).then(item=>item.result.content[0].text),'repo');
 assert.equal((await call(group.id,'write_file',dirs.repo)).blocker.scopeSupported,false);
 assert.equal((await call(group.id,'read_text_file',dirs.sibling)).blocker.kind,'path_scope');
 assert.equal((await call(other.id,'read_text_file',dirs.repo)).blocker.kind,'path_scope');
 assert.equal(scopedCalls,1);

 store=createStore(dataDir);
 broker=createToolBroker({pluginDir:dirs.plugins,store,adapter});
 store.setPluginPermission(group.id,'LocalComputer','ask',2,true);
 await assert.rejects(call(group.id,'read_text_file',dirs.repo),error=>error.blocker?.kind==='approval_required');
 assert.equal(await call(group.id,'read_text_file',dirs.repo,true).then(item=>item.result.content[0].text),'repo');
 const revoked=parseLocalScopeCommand('ถอนสิทธิ์พาธ '+dirs.repo);
 assert.equal(broker.revokePath(group.id,revoked.root).revoked,true);
 assert.equal((await call(group.id,'read_text_file',dirs.repo,true)).blocker.kind,'path_scope');
 const audit=path.join(dataDir,'SessionGroups',group.id,'Tools');
 const log=(await fs.readFile(path.join(audit,'local-path-grants.jsonl'),'utf8')).trim().split(/\r?\n/).map(line=>JSON.parse(line));
 assert.deepEqual(log.map(entry=>entry.operation),['grant','revoke']);
 assert.equal(log[0].source,'operator_chat');
 assert.deepEqual(log[0].tools,['read_text_file','read_file','list_directory','get_file_info']);
 const toolLog=await fs.readFile(path.join(audit,'audit.jsonl'),'utf8');
 assert.match(toolLog,new RegExp(approval.id));
 assert.doesNotMatch(toolLog,/EXTRA_SECRET|item\.txt/);
});

test('Scope resolver rejects aliases or descendants that resolve outside the approved folder',async(t)=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'nori-scope-links-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:60}));
 const top=await fs.realpath(temp),root=path.join(top,'root'),outside=path.join(top,'outside');
 await fs.mkdir(root);
 await fs.mkdir(outside);
 const escape=path.join(root,'escape');
 await fs.symlink(outside,escape,process.platform==='win32'?'junction':'dir');
 await fs.writeFile(path.join(outside,'private.txt'),'test fixture');
 await assert.rejects(resolveScopedRead(path.join(escape,'private.txt'),root),error=>error.code==='LOCAL_PATH_LINK');
 await assert.rejects(readScopedText(path.join(outside,'private.txt'),root),error=>error.code==='LOCAL_PATH_SCOPE');
 await assert.rejects(resolveScopedRead(path.join(escape,'private.txt'),escape),error=>error.code==='INVALID_LOCAL_SCOPE_ROOT');
});

test('Permission diagnostics distinguish OS rights, missing tools and connector failures from local path scope',()=>{
 const kind=error=>classifyLocalBlocker(error)?.kind;
 assert.equal(kind({code:'EACCES'}),'os_permission');
 assert.equal(kind({code:'ENOENT'}),'path_missing');
 assert.equal(kind({code:-32601}),'tool_unavailable');
 assert.equal(kind({code:'ECONNREFUSED'}),'connector_unavailable');
 assert.equal(kind({code:'ETIMEDOUT'}),'timeout');
 assert.equal(kind({message:'Access denied - path outside allowed directories: fixture'}),'path_scope');
 assert.equal(kind({message:'Access denied - resolved path outside allowed directories: fixture'}),'path_link');
 assert.equal(parseLocalScopeCommand('โปรดช่วยอธิบายวิธี อนุญาตพาธ ตัวอย่าง'),null);
});

test('The bundled filesystem adapter applies both the ordinary and chat-granted read scopes',async(t)=>{
 let filesystem;
 try{filesystem=await import('../Plugins/LocalComputer/vendor/modules/filesystem.mjs');}
 catch(error){
  if(error.code==='ERR_MODULE_NOT_FOUND'&&error.message.includes("'zod'")){
   t.skip('LocalComputer vendor dependencies are not installed in this checkout');
   return;
  }
  throw error;
 }
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'nori-scope-mcp-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:60}));
 const top=await fs.realpath(temp),allowed=path.join(top,'allowed'),repo=path.join(top,'repo');
 await fs.mkdir(allowed);
 await fs.mkdir(repo);
 const file=path.join(repo,'README.md'),ordinaryFile=path.join(allowed,'readme.txt');
 await fs.writeFile(file,'first\nsecond');
 await fs.writeFile(ordinaryFile,'ordinary');
 await fs.symlink(repo,path.join(allowed,'external'),process.platform==='win32'?'junction':'dir');

 const handlers=new Map();
 filesystem.registerFilesystemTools({tool(name,...args){handlers.set(name,args.at(-1));}},
  {fullMachineAccess:false,allowedDirectories:[allowed]});
 assert.equal((await handlers.get('read_text_file')({path:ordinaryFile})).content[0].text,'ordinary');
 assert.equal(classifyLocalBlocker(await handlers.get('read_text_file')({path:file})).kind,'path_scope');
 const escaped=await handlers.get('read_text_file')({path:path.join(allowed,'external','README.md')});
 assert.equal(classifyLocalBlocker(escaped).kind,'path_link');
 assert.equal((await filesystem.invokeScopedFilesystemTool('read_text_file',{path:file,tail:1},repo)).content[0].text,'second');
 assert.equal((await filesystem.invokeScopedFilesystemTool('list_directory',{path:repo},repo)).content[0].text,'[FILE] README.md');
 assert.equal(JSON.parse((await filesystem.invokeScopedFilesystemTool('get_file_info',{path:file},repo)).content[0].text).type,'file');
 assert.equal((await filesystem.invokeScopedFilesystemTool('write_file',{path:file,content:'change'},repo)).isError,true);
 assert.equal(await fs.readFile(file,'utf8'),'first\nsecond');
});
