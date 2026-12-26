import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {acquireInstanceLock} from '../src/core/instance-lock.js';

const here=path.dirname(fileURLToPath(import.meta.url));
const tempRoot=(prefix)=>fs.mkdtempSync(path.join(os.tmpdir(),prefix));

test('instance lock allows only one process for an installation root',()=>{
  const root=tempRoot('nori-instance-lock-');
  try{
    const first=acquireInstanceLock({root,pid:1111,processExists:()=>true});
    assert.throws(()=>acquireInstanceLock({root,pid:2222,processExists:()=>true}),error=>
      error.code==='NORI_INSTANCE_ALREADY_RUNNING'&&error.pid===1111);
    first.release();
    const second=acquireInstanceLock({root,pid:2222,processExists:()=>true});
    second.release();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('separate installation roots have independent locks',()=>{
  const firstRoot=tempRoot('nori-instance-a-');
  const secondRoot=tempRoot('nori-instance-b-');
  try{
    const first=acquireInstanceLock({root:firstRoot,pid:1111,processExists:()=>true});
    const second=acquireInstanceLock({root:secondRoot,pid:2222,processExists:()=>true});
    first.release();second.release();
  }finally{
    fs.rmSync(firstRoot,{recursive:true,force:true});
    fs.rmSync(secondRoot,{recursive:true,force:true});
  }
});

test('instance lock recovers a stale owner under a recovery mutex',()=>{
  const root=tempRoot('nori-instance-lock-stale-');
  try{
    const runtime=path.join(root,'Data','Runtime');fs.mkdirSync(runtime,{recursive:true});
    fs.writeFileSync(path.join(runtime,'nori-instance.lock'),JSON.stringify({pid:3333,root,token:'stale'}));
    const lock=acquireInstanceLock({root,pid:4444,processExists:()=>false});
    assert.equal(JSON.parse(fs.readFileSync(lock.lockPath,'utf8')).pid,4444);
    assert.equal(fs.existsSync(lock.lockPath+'.recovery'),false);
    lock.release();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('malformed instance lock fails closed instead of allowing a duplicate',()=>{
  const root=tempRoot('nori-instance-lock-corrupt-');
  try{
    const runtime=path.join(root,'Data','Runtime');fs.mkdirSync(runtime,{recursive:true});
    const lockPath=path.join(runtime,'nori-instance.lock');
    fs.writeFileSync(lockPath,'{broken');
    assert.throws(()=>acquireInstanceLock({root,pid:5555,processExists:()=>false}),error=>
      error.code==='NORI_INSTANCE_LOCK_UNVERIFIED');
    assert.equal(fs.readFileSync(lockPath,'utf8'),'{broken');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('A lock still publishing metadata is observed without deleting it or claiming a second instance',async()=>{
  const root=tempRoot('nori-instance-publishing-'),runtime=path.join(root,'Data','Runtime');
  fs.mkdirSync(runtime,{recursive:true});
  const lockPath=path.join(runtime,'nori-instance.lock'),ready=path.join(root,'ready');
  const worker=String.raw`
    import fs from 'node:fs';
    const [lock,ready,root]=process.argv.slice(1);
    const fd=fs.openSync(lock,'wx',0o600);
    fs.writeFileSync(ready,'ready');
    await new Promise(resolve=>setTimeout(resolve,80));
    fs.writeFileSync(fd,JSON.stringify({pid:process.pid,root,token:'publishing-fixture'}));
    fs.closeSync(fd);
    await new Promise(resolve=>setTimeout(resolve,500));
  `;
  const child=spawn(process.execPath,['--input-type=module','-e',worker,lockPath,ready,root],{cwd:here,stdio:'ignore'});
  try{
    const deadline=Date.now()+5000;
    while(!fs.existsSync(ready)){
      if(Date.now()>deadline)throw new Error('Lock publisher not ready');
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.throws(()=>acquireInstanceLock({root}),error=>error.code==='NORI_INSTANCE_ALREADY_RUNNING'&&error.pid===child.pid);
    assert.equal(JSON.parse(fs.readFileSync(lockPath,'utf8')).token,'publishing-fixture');
  }finally{
    if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
    fs.rmSync(root,{recursive:true,force:true});
  }
});
test('simultaneous independent Node launchers cannot acquire the same installation lock',async()=>{
  const root=tempRoot('nori-instance-race-');
  const ready=path.join(root,'ready');
  const go=path.join(root,'go');
  const worker=String.raw`
    import fs from 'node:fs';
    import {acquireInstanceLock} from ${JSON.stringify(new URL('../src/core/instance-lock.js',import.meta.url).href)};
    const [root,ready,go]=process.argv.slice(1);
    fs.writeFileSync(ready+process.pid,'ready');
    while(!fs.existsSync(go))await new Promise(resolve=>setTimeout(resolve,5));
    try{
      const lock=acquireInstanceLock({root});
      console.log('ACQUIRED');
      await new Promise(resolve=>setTimeout(resolve,500));
      lock.release();
    }catch(error){
      console.log(error.code||'ERROR');
      if(error.code!=='NORI_INSTANCE_ALREADY_RUNNING'&&error.code!=='NORI_INSTANCE_LOCK_BUSY')process.exitCode=2;
    }
  `;
  const children=[];
  try{
    for(let i=0;i<2;i++){
      const child=spawn(process.execPath,['--input-type=module','-e',worker,root,ready,go],{
        cwd:here,stdio:['ignore','pipe','pipe']
      });
      let stdout='',stderr='';
      child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
      child.stdout.on('data',chunk=>stdout+=chunk);
      child.stderr.on('data',chunk=>stderr+=chunk);
      children.push({child,get stdout(){return stdout},get stderr(){return stderr}});
    }
    const deadline=Date.now()+10000;
    while(children.some((entry,i)=>!fs.existsSync(ready+String(entry.child.pid)))){
      if(Date.now()>deadline)throw new Error('Concurrent lock workers did not become ready.');
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    fs.writeFileSync(go,'go');
    const outcomes=await Promise.all(children.map(entry=>new Promise((resolve,reject)=>{
      entry.child.once('error',reject);
      entry.child.once('exit',(code)=>resolve({code,stdout:entry.stdout,stderr:entry.stderr}));
    })));
    assert.equal(outcomes.filter(item=>item.stdout.includes('ACQUIRED')).length,1,JSON.stringify(outcomes));
    assert.equal(outcomes.filter(item=>item.stdout.includes('NORI_INSTANCE_ALREADY_RUNNING')||item.stdout.includes('NORI_INSTANCE_LOCK_BUSY')).length,1,JSON.stringify(outcomes));
    assert.deepEqual(outcomes.map(item=>item.code),[0,0]);
  }finally{
    for(const entry of children)if(entry.child.exitCode===null)entry.child.kill();
    fs.rmSync(root,{recursive:true,force:true});
  }
});
