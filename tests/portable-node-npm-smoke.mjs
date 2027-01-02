import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {portableNodeEnvironment} from '../src/core/portable-node-env.js';import {createStore} from '../src/core/storage.js';import {createExecutionWorkspace} from '../src/core/execution-workspace.js';
const root=path.resolve(process.argv[2]||'.'),runtime=path.join(root,'Runtime'),node=path.join(runtime,'node.exe');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'Nori npm QA with spaces '));
const win=process.env.SystemRoot||process.env.WINDIR||'C:\\Windows',powershell=path.join(win,'System32','WindowsPowerShell','v1.0','powershell.exe');
const env=portableNodeEnvironment({projectDir:root,dataDir:path.join(tmp,'Data'),env:{SystemRoot:win,WINDIR:win,ComSpec:path.join(win,'System32','cmd.exe'),PATHEXT:'.COM;.EXE;.BAT;.CMD',Path:path.join(win,'System32')}}).env;
const q=s=>"'"+String(s).replaceAll("'","''")+"'";
function ps(cmd,cwd=tmp){return execFileSync(powershell,['-NoProfile','-Command',cmd],{encoding:'utf8',env,cwd,windowsHide:true,timeout:30000}).trim();}
const store=createStore(path.join(tmp,'Data')),group=store.createGroup('Portable npm'),gid=group.id,sid=store.ensureRootSession(gid).id;store.activateSessionExecution(gid);
const workspace=createExecutionWorkspace({store,projectDir:root,runtimeRoot:path.join(root,'Runtime','Execution')});
try{
assert.equal(ps('(& node --version)'), 'v24.18.0');assert.equal(ps('(& npm --version)'), '11.16.0');assert.equal(ps('(& npx --version)'), '11.16.0');
assert.equal(path.normalize(ps('(Get-Command node -CommandType Application).Source')),path.normalize(node));assert.equal(path.normalize(ps('(Get-Command npm -CommandType Application).Source')),path.normalize(path.join(runtime,'npm.cmd')));
const app=path.join(tmp,'Fixture project'),dep=path.join(app,'dep');fs.mkdirSync(dep,{recursive:true});
fs.writeFileSync(path.join(dep,'package.json'),JSON.stringify({name:'nori-qa-dep',version:'1.0.0',main:'index.cjs'}));fs.writeFileSync(path.join(dep,'index.cjs'),'module.exports="offline-ok";');
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'nori-qa',version:'1.0.0',private:true,dependencies:{'nori-qa-dep':'file:./dep'},scripts:{check:'node check.cjs'}}));
fs.writeFileSync(path.join(app,'check.cjs'),'console.log(JSON.stringify({dependency:require("nori-qa-dep"),node:process.execPath,cache:process.env.NPM_CONFIG_CACHE}));');
ps('& npm install --offline --ignore-scripts --no-audit --no-fund; if($LASTEXITCODE-ne0){exit $LASTEXITCODE}',app);
const result=JSON.parse(ps('& npm run check --silent; if($LASTEXITCODE-ne0){exit $LASTEXITCODE}',app));assert.equal(result.dependency,'offline-ok');assert.equal(path.normalize(result.node),path.normalize(node));assert.equal(path.normalize(result.cache),path.normalize(env.NPM_CONFIG_CACHE));
const script=await workspace.invoke(gid,sid,'workspace_write_script',{path:'runtime-check.cjs',content:`const {execFileSync}=require('node:child_process');const p=execFileSync(process.env.ComSpec||'C:\\\\Windows\\\\System32\\\\cmd.exe',['/d','/c','npm','--version'],{encoding:'utf8'}).trim();console.log(JSON.stringify({npm:p,node:process.execPath,cache:process.env.NPM_CONFIG_CACHE,prefix:process.env.NPM_CONFIG_PREFIX,temp:process.env.TEMP,home:process.env.HOME}));`});
const launch=await workspace.invoke(gid,sid,'workspace_run_script',{runtime:'node',path:script.path});let done;for(let i=0;i<300;i++){const x=await workspace.invoke(gid,sid,'session_status',{session_id:launch.session_id});if(x.completed){done=x;break;}await new Promise(r=>setTimeout(r,100));}assert.equal(done?.exit_code,0);const events=await workspace.invoke(gid,sid,'read_process_events',{session_id:launch.session_id,after_seq:0,max_events:100});const text=JSON.stringify(events);assert.match(text,/11\.16\.0/);assert.match(text,/RuntimeHome/);assert.match(text,/npm-global/);
const completed=await workspace.invoke(gid,sid,'session_status',{session_id:launch.session_id,include_output_tail:true});const observed=JSON.parse(completed.output_tail.stdout.trim());const sessionPath=path.join(tmp,'Data','SessionGroups',gid,'Sessions',sid);assert.equal(path.normalize(observed.temp),path.normalize(path.join(sessionPath,'Temp')));assert.equal(path.normalize(observed.home),path.normalize(path.join(sessionPath,'Exec','RuntimeHome')));assert.equal(completed.exit_code,0);
console.log('NORI_PORTABLE_NODE_NPM_PASS',JSON.stringify({node:'24.18.0',npm:'11.16.0',localOfflineDependency:true,workspaceRuntime:true,noSystemNodePath:true,scope:'portable'}));
}finally{await workspace.close();fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
