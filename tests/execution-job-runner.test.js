import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const win=process.platform==='win32';
const compiler=path.join(process.env.WINDIR||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-job-runner-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100}));
 const helper=path.join(root,'NoriJobRunner.exe');
 const source=path.join(repo,'src','native','NoriJobRunner.cs');
 const c=spawnSync(compiler,['/nologo','/optimize+','/target:exe','/out:'+helper,source],{encoding:'utf8',windowsHide:true});
 assert.equal(c.status,0,(c.stdout||'')+(c.stderr||''));
 return {root,helper};
}
const waitFor=async(fn,ms=10000)=>{const deadline=Date.now()+ms;while(Date.now()<deadline){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,40));}throw Error('Timed out waiting for job evidence');};
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
const readJson=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return null;throw e;}};
function start(f,args,owner=process.pid){
 const receipt=path.join(f.root,'receipt.json');
 const child=spawn(f.helper,['--owner',String(owner),'--cwd',f.root,'--receipt',receipt,'--',process.execPath,...args],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
 const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,stdout,stderr}));});
 return {receipt,child,done};
}
test('Windows owned Job preserves argv, stdout and nonzero terminal exit', {skip:!win},async t=>{
 const f=fixture(t),run=start(f,['-e','const fs=require("fs");fs.writeFileSync("result.txt",process.argv[1]);console.log("STDOUT");console.error("STDERR");process.exit(7);','space " quote \\ end']);
 const out=await run.done;
 assert.equal(out.code,7,out.stderr);
 assert.match(out.stdout,/STDOUT/);assert.match(out.stderr,/STDERR/);
 assert.equal(fs.readFileSync(path.join(f.root,'result.txt'),'utf8'),'space " quote \\ end');
 const receipt=readJson(run.receipt);assert.equal(receipt.status,'completed');assert.equal(receipt.primaryExitCode,7);assert.equal(receipt.activeProcesses,0);
});
test('Windows Job remains active after script exits and forced stop kills detached grandchild', {skip:!win},async t=>{
 const f=fixture(t);
 const grand=path.join(f.root,'grand.js'),childScript=path.join(f.root,'child.js'),parent=path.join(f.root,'parent.js');
 fs.writeFileSync(grand,'require("fs").writeFileSync("grand.pid",String(process.pid));setInterval(()=>{},1000);');
 fs.writeFileSync(childScript,'const fs=require("fs"),{spawn}=require("child_process");fs.writeFileSync("child.pid",String(process.pid));const q=spawn(process.execPath,["grand.js"],{detached:true,stdio:"ignore"});q.unref();setInterval(()=>{},1000);');
 fs.writeFileSync(parent,'const fs=require("fs"),{spawn}=require("child_process");fs.writeFileSync("parent.pid",String(process.pid));const q=spawn(process.execPath,["child.js"],{detached:true,stdio:"ignore"});q.unref();');
 const run=start(f,[parent]);t.after(()=>{if(!run.child.killed)try{run.child.kill();}catch{}});
 const ids=await waitFor(()=>['parent','child','grand'].every(n=>fs.existsSync(path.join(f.root,n+'.pid')))&&['parent','child','grand'].map(n=>Number(fs.readFileSync(path.join(f.root,n+'.pid'),'utf8'))));
 await waitFor(()=>!alive(ids[0]));assert.equal(alive(ids[1]),true);assert.equal(alive(ids[2]),true);
 assert.equal(run.child.exitCode,null,'Job owner cannot report complete while descendants remain');
 assert.equal(readJson(run.receipt).status,'started');
 run.child.kill();await run.done;
 await waitFor(()=>!alive(ids[1])&&!alive(ids[2]),10000);
});

test('Owner Core exit terminates all processes even if wrapper was detached', {skip:!win},async t=>{
 const f=fixture(t);
 const ownerFile=path.join(f.root,'owner.cjs');
 const holdFile=path.join(f.root,'hold.cjs');
 fs.writeFileSync(holdFile,'require("fs").writeFileSync("hold.pid",String(process.pid));setInterval(()=>{},1000);');
 fs.writeFileSync(ownerFile,'const fs=require("fs"),{spawn}=require("child_process");const q=spawn(process.argv[2],["--owner",String(process.pid),"--cwd",process.cwd(),"--receipt","receipt.json","--",process.execPath,"hold.cjs"],{detached:true,stdio:"ignore"});fs.writeFileSync("wrapper.pid",String(q.pid));q.unref();const t=setInterval(()=>{if(fs.existsSync("hold.pid")){clearInterval(t);process.exit(0);}},30);');
 const owner=spawn(process.execPath,[ownerFile,f.helper],{cwd:f.root,stdio:'ignore',windowsHide:true});
 t.after(()=>{try{owner.kill();}catch{}});
 const done=new Promise((resolve,reject)=>{owner.once('error',reject);owner.once('close',resolve);});
 const ids=await waitFor(()=>['wrapper','hold'].every(n=>fs.existsSync(path.join(f.root,n+'.pid')))&&['wrapper','hold'].map(n=>Number(fs.readFileSync(path.join(f.root,n+'.pid'),'utf8'))));
 assert.equal(await done,0);
 await waitFor(()=>!alive(ids[0])&&!alive(ids[1]),10000);
 assert.equal(readJson(path.join(f.root,'receipt.json')).status,'owner_lost');
});
