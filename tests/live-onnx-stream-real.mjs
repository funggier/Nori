import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {performance} from 'node:perf_hooks';
import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';
import {createStreamingONNXRuntime} from '../src/core/voice-input/streaming-onnx-runtime.js';
const model=(process.env.NORI_TEST_STREAMING_MODEL||process.env.NORI_TEST_PAXA_STREAM_MODEL),wav=process.env.NORI_TEST_THAI_WAV;if(!model||!wav)throw Error('Supply authorized streaming package and original Thai speech fixture');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-real-paxa-stream-'));const dataDir=path.join(dir,...Array.from({length:3},(_,i)=>`relocated Data ${i} ${'x'.repeat(70)}`));await fs.mkdir(dataDir,{recursive:true});const installDir=path.join(dir,'initial');const packages=createONNXPackages({dataDir:installDir});let runtime;
function mono16k(b){
 if(b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE')throw Error('Invalid fixture WAV');
 let fmt,bytes;for(let p=12;p+8<=b.length;){const name=b.toString('ascii',p,p+4),size=b.readUInt32LE(p+4),data=b.subarray(p+8,p+8+size);if(name==='fmt ')fmt=data;else if(name==='data')bytes=data;p+=8+size+(size%2);}
 assert.ok(fmt&&bytes);assert.equal(fmt.readUInt16LE(0),1);assert.equal(fmt.readUInt16LE(2),1);assert.equal(fmt.readUInt16LE(14),16);
 const rate=fmt.readUInt32LE(4),count=bytes.length/2,out=Buffer.alloc(Math.floor(count*16000/rate)*2);
 for(let i=0;i<out.length/2;i++){const x=i*rate/16000,k=Math.floor(x),f=x-k,a=bytes.readInt16LE(k*2),c=bytes.readInt16LE(Math.min(count-1,k+1)*2);out.writeInt16LE(Math.round(a+(c-a)*f),i*2);}
 return out;
}
try{
 const inspected=await packages.inspect(model),installed=await packages.install(model,{sha256:inspected.sha256});assert.equal(installed.streaming,true);await fs.cp(installDir,dataDir,{recursive:true});const relocated=createONNXPackages({dataDir});runtime=createStreamingONNXRuntime({packages:relocated});assert.ok(relocated.resolve(installed.id).graph?.length>260||relocated.resolve(installed.id).stream?.length>260,'test must exercise a long native model path');const start=performance.now();
 const lease=await runtime.acquire({sttProvider:'localonnx',sttModel:installed.id,sttKeepLoaded:true});const loadMs=performance.now()-start,r=await lease.open({language:'th'}),pcm=mono16k(await fs.readFile(wav));let first=null,last='',partialCount=0;
 const infer=performance.now();
 for(let off=0;off<pcm.length;off+=5120){const result=await r.push(pcm.subarray(off,off+5120));if(result.text&&result.text!==last){partialCount++;last=result.text;if(first===null)first={text:result.text,audioMs:Math.min(pcm.length,off+5120)/32,wallMs:performance.now()-infer};}}
 assert.ok(first?.text,'A real streaming model must emit text before finalize');assert.ok(first.audioMs<pcm.length/32,'First actual partial must precede end of utterance');assert.match(first.text,/[\u0e00-\u0e7f]/);
 const final=await r.finalize();assert.match(final.text,/[\u0e00-\u0e7f]/);assert.ok(final.text.startsWith(last));assert.ok(final.text.length>=15,'Thai final text too short');
 const elapsed=performance.now()-infer,worker=runtime.status().workerId;await lease.close();assert.equal(runtime.status().state,'ready');
 const second=await runtime.acquire({sttProvider:'localonnx',sttModel:installed.id,sttKeepLoaded:true});assert.equal(runtime.status().workerId,worker);const again=await second.open({language:'th'});await again.push(pcm.subarray(0,5120));await again.cancel();await second.close();await runtime.configure({enabled:false});assert.equal(runtime.status().state,'unloaded');
 console.log('REAL_ONNX_STREAM_PASS '+JSON.stringify({model:installed.id,sourceSHA:inspected.sha256,first,final:final.text,partialCount,durationMs:pcm.length/32,loadMs,totalInferenceMs:elapsed,rtf:elapsed/(pcm.length/32),residentReuse:true,rssBytes:process.memoryUsage().rss}));
}finally{await runtime?.close();await fs.rm(dir,{recursive:true,force:true});}
