import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {performance} from 'node:perf_hooks';
import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';
import {createLocalONNX} from '../src/core/voice-input/localonnx.js';
const [archive,wav,workspace]=process.argv.slice(2);
if(!archive||!wav||!workspace)throw Error('Supply authorized archive, Thai WAV and scratch workspace');
const root=await fs.mkdtemp(path.join(workspace,'nori-offline-'));
const dataDir=path.join(root,...Array.from({length:3},(_,i)=>'relocated '+i+'x'.repeat(70)));
const packages=createONNXPackages({dataDir});
const runtime=createLocalONNX({dataDir,packages});
function mono16k(b){
 assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,12),'WAVE');let fmt,bytes;
 for(let p=12;p+8<=b.length;){const n=b.toString('ascii',p,p+4),size=b.readUInt32LE(p+4),d=b.subarray(p+8,p+8+size);if(n==='fmt ')fmt=d;if(n==='data')bytes=d;p+=8+size+(size%2);}
 assert.ok(fmt&&bytes);assert.equal(fmt.readUInt16LE(0),1);assert.equal(fmt.readUInt16LE(2),1);assert.equal(fmt.readUInt16LE(14),16);
 const rate=fmt.readUInt32LE(4),count=bytes.length/2,out=new Float32Array(Math.floor(count*16000/rate));for(let i=0;i<out.length;i++){const x=i*rate/16000,k=Math.floor(x),f=x-k,a=bytes.readInt16LE(k*2),c=bytes.readInt16LE(Math.min(count-1,k+1)*2);out[i]=(a+(c-a)*f)/32768;}return out;
}
let id;
try{
 const inspected=await packages.inspect(archive);assert.equal(inspected.streaming,false);assert.equal(inspected.dictation,true);const installed=await packages.install(archive,{sha256:inspected.sha256});id=installed.id;const res=packages.resolve(id);assert.ok(res.graph.length>=260);
 const samples=mono16k(await fs.readFile(wav));const start=performance.now();await runtime.setKeepLoaded(true,{model:id});const loadMs=performance.now()-start;const worker=runtime.residency().workerId;const t=performance.now();const text=await runtime.transcribe({samples},null,id);const inferMs=performance.now()-t;console.log('OBSERVED '+JSON.stringify({id,text,loadMs,inferMs,audioMs:samples.length/16,worker,sha256:inspected.sha256}));
 assert.match(text,/ทดสอบ/);assert.match(text,/ภาษาไทย/);
 const second=await runtime.transcribe({samples},null,id);assert.equal(second,text);assert.equal(runtime.residency().workerId,worker);await runtime.unload();assert.equal(runtime.residency().state,'unloaded');await packages.uninstall(id);id=null;assert.deepEqual(packages.list(),[]);console.log('REAL_OFFLINE_ONNX_PASS '+JSON.stringify({model:installed.id,sha256:inspected.sha256,text,loadMs,inferMs,audioMs:samples.length/16,workerReuse:true,unloaded:true,uninstalled:true}));
}finally{await runtime.close();if(id)await packages.uninstall(id);await fs.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
