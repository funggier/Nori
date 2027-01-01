import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createVoiceInputService} from '../src/core/voice-input/index.js';

function wav(n=1600,rate=16000){
 const b=Buffer.alloc(44+n*2); b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);
 b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(Math.sin(i*.1)*5000),44+i*2);
 return b;
}
function temp(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'nori-voice-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
const json=value=>Response.json(value);

test('default disabled, settings validated and durable; no voice payload persisted',async t=>{
 const dataDir=temp(t), service=createVoiceInputService({dataDir,ollamaBase:'http://localhost:11434',fetchImpl:async()=>{throw Error('unexpected dispatch');}});
 assert.deepEqual(service.getSettings(),{enabled:false,provider:'localonnx',model:'paxa-poopeyasr-50m',autoStop:true,silenceSeconds:1.5,keepLoaded:false});
 await assert.rejects(service.transcribe({wav:wav()}),/disabled/i);
 assert.throws(()=>service.updateSettings({silenceSeconds:8}),/silence/i);
 assert.throws(()=>service.updateSettings({provider:'bogus'}),/provider/i);
 service.updateSettings({enabled:true,autoStop:false,silenceSeconds:.5});
 const other=createVoiceInputService({dataDir});
 assert.deepEqual(other.getSettings(),service.getSettings());
 await assert.rejects(service.transcribe({wav:Buffer.from('bad')}),/WAV/i);
 await assert.rejects(service.transcribe({wav:wav(1600,44100)}),/16.*kHz|16000/i);
 assert.equal(fs.readdirSync(path.join(dataDir,'Global')).length,1);
 await service.close(); await other.close();
});

test('Ollama catalog verifies audio capability, sends only canonical WAV and aborts',async t=>{
 const dataDir=temp(t), calls=[], signal=new AbortController().signal, bytes=wav();
 const service=createVoiceInputService({dataDir,ollamaBase:()=> 'http://localhost:11434',fetchImpl:async(url,options={})=>{
 calls.push({url,options});
 if(url.endsWith('/api/tags'))return json({models:[{name:'gemma4:e2b'},{name:'unsupported'}]});
 if(url.endsWith('/api/show'))return json({capabilities:JSON.parse(options.body).model==='gemma4:e2b'?['audio','completion']:['completion']});
 if(url.endsWith('/v1/audio/transcriptions')){
 assert.equal(options.body.get('model'),'gemma4:e2b');assert.equal(options.body.get('file').type,'audio/wav');
 assert.deepEqual(Buffer.from(await options.body.get('file').arrayBuffer()),bytes);
 return json({text:'hello'});
 }
 throw Error('unexpected endpoint');
 }});
 const catalog=await service.catalog(); assert.equal(catalog.providers.find(p=>p.id==='ollama').models.find(m=>m.id==='gemma4:e2b').available,true);
 assert.equal(catalog.providers.find(p=>p.id==='ollama').models.find(m=>m.id==='unsupported').available,false);
 service.updateSettings({enabled:true,provider:'ollama',model:'gemma4:e2b'});
 assert.deepEqual(await service.transcribe({wav:bytes,signal}),{text:'hello',provider:'ollama',model:'gemma4:e2b'});
 const before=calls.length; await assert.rejects(service.transcribe({wav:Buffer.from('bad')}),/WAV/i);assert.equal(calls.length,before);
 service.updateSettings({model:'unsupported'});await assert.rejects(service.transcribe({wav:bytes}),/audio/i);
 const aborted=new AbortController();aborted.abort();await assert.rejects(service.transcribe({wav:bytes,signal:aborted.signal}),/abort/i);
 assert.equal(fs.readdirSync(path.join(dataDir,'Global')).length,1);
 await service.close();
});

test('LocalONNX missing authorized model is explicit and makes no network request',async t=>{
 const dataDir=temp(t), service=createVoiceInputService({dataDir,fetchImpl:async()=>{throw Error('unexpected network');}});
 service.updateSettings({enabled:true});
 const catalog=await service.catalog();const entry=catalog.providers.find(p=>p.id==='localonnx').models[0];
 assert.equal(entry.id,'paxa-poopeyasr-50m');assert.equal(entry.available,false);assert.match(entry.reason,/import|missing/i);
 await assert.rejects(service.transcribe({wav:wav()}),/import|missing/i);
 await service.close();
});

import {features,cutPoints,decode,readEmbeddedConfig} from '../src/core/voice-input/paxa.js';
import {createRequire} from 'node:module';
const requireORT=createRequire(new URL('../src/core/voice-input/vendor/package.json',import.meta.url));
function varint(n){const a=[];while(n>127){a.push(n%128+128);n=Math.floor(n/128);}a.push(n);return Buffer.from(a);}
function nfield(id,n){return Buffer.concat([varint(id*8),varint(n)]);}
function bfield(id,b){b=Buffer.from(b);return Buffer.concat([varint(id*8+2),varint(b.length),b]);}
const parts=(...p)=>Buffer.concat(p);
function valueInfo(name,type,dims){
 const shape=parts(...dims.map(d=>bfield(1,typeof d==='string'?bfield(2,d):nfield(1,d))));
 const tensor=parts(nfield(1,type),bfield(2,shape));
 return parts(bfield(1,name),bfield(2,bfield(1,tensor)));
}
function constant(name,type,dims,values){
 const raw=Buffer.alloc(values.length*(type===1?4:8));values.forEach((v,i)=>type===1?raw.writeFloatLE(v,i*4):raw.writeBigInt64LE(BigInt(v),i*8));
 const tensor=parts(...dims.map(d=>nfield(1,d)),nfield(2,type),bfield(9,raw));
 const attr=parts(bfield(1,'value'),bfield(5,tensor),nfield(20,4));
 return parts(bfield(2,name),bfield(4,'Constant'),bfield(5,attr));
}
function fixtureModel(){
 const chars=['','-','a','b'];
 const tokens=[2,2,0,2,3,1,3],slots=[0,0,0,0,1,1,2],logits=tokens.flatMap(t=>chars.map((_,i)=>i===t?5:0));
 const outs=[['logits',1,[7,4],logits],['slots',7,[7],slots],['ends',7,[3],[2,4,6]]];
 const graph=parts(...outs.map(o=>bfield(1,constant(...o))),bfield(2,'Native synthetic ASR fixture'),bfield(11,valueInfo('features',1,['N',128])),...outs.map(o=>bfield(12,valueInfo(...o))));
 const config=JSON.stringify({chars});
 return parts(nfield(1,8),bfield(7,graph),bfield(8,nfield(2,13)),bfield(14,parts(bfield(1,'config'),bfield(2,config))));
}
test('Paxa DSP has deterministic Slaney mel normalization, silence, quiet split and slot decode',()=>{
 const samples=new Float32Array(16000), m=features(samples);
 assert.equal(m.rows,100);assert.equal(m.data.length,12800);assert.ok(m.data.every(x=>x===-1.5));
 const tone=Float32Array.from({length:16000},(_,i)=>Math.sin(2*Math.PI*440*i/16000)*.3);
 const mel=features(tone);assert.ok(mel.data.every(Number.isFinite));
 assert.ok(mel.data.some(x=>x>-1.0));
 const long=new Float32Array(520000).fill(.1);long.fill(0,260800,262400);
 assert.deepEqual(cutPoints(long),[0,261600,520000]);
 assert.equal(decode({dims:[6,4],data:Float32Array.from([0,0,5,0,0,0,5,0,5,0,0,0,0,0,5,0,0,0,0,5,0,0,0,5])},{data:[0,0,0,0,1,1]},['','-','a','b']),'aab');
 assert.deepEqual(readEmbeddedConfig(fixtureModel()),{chars:['','-','a','b']});
});
test('actual ONNX Runtime Node CPU inference through Paxa worker using synthetic constant graph',async t=>{
 const dataDir=temp(t);
 try{requireORT.resolve('onnxruntime-node');}catch{assert.fail('Pinned native dependency not installed: npm ci --prefix src/core/voice-input/vendor --omit=dev --ignore-scripts');}
 const folder=path.join(dataDir,'Models','LocalONNX','paxa-poopeyasr-50m');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'model.int8.onnx'),fixtureModel());
 const service=createVoiceInputService({dataDir,fetchImpl:async()=>{throw Error('unexpected network');}});
 service.updateSettings({enabled:true});
 assert.equal((await service.catalog()).providers[0].models[0].available,true);
 assert.deepEqual(await service.transcribe({wav:wav()}),{text:'aabb',provider:'localonnx',model:'paxa-poopeyasr-50m'});
 await service.close();
 assert.deepEqual(fs.readdirSync(folder),['model.int8.onnx']);
});

import {fixture as archiveFixture} from './helpers/onnx-package-fixture.mjs';
test('installed LocalONNX package resolves its exact version and executes native CPU graph',async t=>{ const dataDir=temp(t),file=path.join(dataDir,'native.onnxmodel');fs.writeFileSync(file,archiveFixture({graph:fixtureModel()}));const service=createVoiceInputService({dataDir,fetchImpl:async()=>{throw Error('unexpected network');}});const manager=service.modelPackages('localonnx'),p=await manager.inspect(file);await manager.install(file,{sha256:p.sha256});service.updateSettings({enabled:true,model:p.id});assert.equal((await service.catalog()).providers[0].models.find(m=>m.id===p.id).available,true);assert.deepEqual(await service.transcribe({wav:wav()}),{text:'aabb',provider:'localonnx',model:p.id});await service.close();});

test('LocalONNX Keep loaded preloads one real native worker, reuses it, then releases it',async t=>{
 const {createLocalONNX}=await import('../src/core/voice-input/localonnx.js');const {validateWav}=await import('../src/core/voice-input/wav.js');
 const dataDir=temp(t),folder=path.join(dataDir,'Models','LocalONNX','paxa-poopeyasr-50m');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'model.int8.onnx'),fixtureModel());const engine=createLocalONNX({dataDir});const data=validateWav(wav());
 try{assert.equal(engine.residency().state,'unloaded');await engine.setKeepLoaded(true,{model:'paxa-poopeyasr-50m'});const p=engine.residency();assert.equal(p.state,'ready');assert.ok(p.workerId>0);assert.equal(await engine.transcribe(data,new AbortController().signal),'aabb');assert.equal(engine.residency().workerId,p.workerId);assert.equal(await engine.transcribe(data,new AbortController().signal),'aabb');assert.equal(engine.residency().workerId,p.workerId);await engine.setKeepLoaded(false);assert.equal(engine.residency().state,'unloaded');assert.equal(await engine.transcribe(data,new AbortController().signal),'aabb');assert.equal(engine.residency().state,'unloaded');}finally{await engine.close();}
});

test('Voice Input keep-loaded setting persists independently and unloads disabled provider',async t=>{const dir=temp(t),folder=path.join(dir,'Models','LocalONNX','paxa-poopeyasr-50m');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'model.int8.onnx'),fixtureModel());let service=createVoiceInputService({dataDir:dir});const wait=async f=>{for(let i=0;i<100;i++){const s=await service.residencyStatus();if(f(s))return s;await new Promise(r=>setTimeout(r,15));}throw Error('residency did not settle');};
try{service.updateSettings({enabled:true,keepLoaded:true});const first=await wait(s=>s.state==='ready');assert.equal((await service.transcribe({wav:wav()})).text,'aabb');assert.equal((await service.residencyStatus()).workerId,first.workerId);service.updateSettings({enabled:false});await wait(s=>s.state==='unloaded');assert.equal(service.getSettings().keepLoaded,true);await service.close();service=createVoiceInputService({dataDir:dir});assert.equal(service.getSettings().keepLoaded,true);assert.equal(service.getSettings().enabled,false);assert.equal((await service.residencyStatus()).state,'unloaded');}finally{await service.close();}});
