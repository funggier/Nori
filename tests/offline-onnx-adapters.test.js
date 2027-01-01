import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';
import {decodePieces,ctcCollapse,slaneyFilterbank,logMelNeMo} from '../src/core/voice-input/offline-adapters.js';
import {zipFixture,hash} from './helpers/onnx-package-fixture.mjs';
const cases={
 'visai-openspeech-ctc-offline-v1':{model:'assets/encoder5.int8.onnx',spec:'assets/spec.json',tokenizer:'assets/tokenizer.model'},
 'pathumma-rnnt-offline-v1':{model:'assets/onnx/encoder_int8.onnx',decoder:'assets/onnx/decoder_joint.onnx',filterbank:'assets/mel_fb.npy',tokenizer:'assets/tokenizer.model'},
 'typhoon-nemo-transducer-offline-v1':{model:'assets/encoder.int8.onnx',decoder:'assets/decoder.int8.onnx',joiner:'assets/joiner.int8.onnx',tokenizer:'assets/tokens.txt'}
};
function fixture(adapter,fields,mutate=()=>{}){
 const assets=[...Object.values(fields).map(n=>[n,Buffer.from('fixture')]),['LICENSE',Buffer.from('test only')]];
 const m={format:'nori.model-package',format_version:1,package:{id:'test-offline',version:'1.0.0',kind:'stt',title:'Test',languages:['th']},runtime:{provider:'localonnx',adapter,...fields},rights:{spdx:'MIT',url:'https://example.com/license',attribution:'fixture',source:'https://example.com/model',review_status:'user_provided',usage:'personal-only'},files:Object.fromEntries(assets.map(([n,b])=>[n,{sha256:hash(b),size:b.length}]))};
 mutate(m,assets);return zipFixture([['manifest.json',JSON.stringify(m)],...assets]);
}
test('three offline adapters require their exact data-only graph and metadata paths; not live streaming',async t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'nori-offline-schema-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));const p=createONNXPackages({dataDir:d}),f=path.join(d,'model.onnxmodel');
 for(const [a,fields] of Object.entries(cases)){
  fs.writeFileSync(f,fixture(a,fields));const info=await p.inspect(f);assert.equal(info.streaming,false);assert.equal(info.dictation,true);await p.install(f,{sha256:info.sha256});const res=p.resolve(info.id);assert.equal(res.adapter,a);assert.ok(res.graph.endsWith(path.basename(fields.model)));for(const k of Object.keys(fields).filter(x=>x!=='model'))assert.ok(res[k].endsWith(path.basename(fields[k])));await p.uninstall(info.id);
  fs.writeFileSync(f,fixture(a,fields,m=>delete m.files[Object.values(fields).at(-1)]));await assert.rejects(p.inspect(f));
  fs.writeFileSync(f,fixture(a,fields,m=>m.runtime.model='assets/model.int8.onnx'));await assert.rejects(p.inspect(f));
 }
});
test('greedy transcript collapse and byte fallback preserve token order and Thai',()=>{
 assert.deepEqual(ctcCollapse([0,1,1,0,1,2,2,0],8,0,3),[1,1,2]);assert.throws(()=>ctcCollapse([3],1,0,3));
 assert.equal(decodePieces([0,1,2,3,4],['<s>','<0xE0>','<0xB8>','<0x81>','▁X']),'ก X');
});
test('NeMo frontend valid feature frames normalized with padded stride',()=>{
 const a=Float32Array.from({length:1600},(_,i)=>Math.sin(i/25)*.2),fb=slaneyFilterbank();assert.equal(fb.length,80*257);const x=logMelNeMo(a,fb);assert.equal(x.frames,10);assert.equal(x.stride,11);
 for(let m=0;m<80;m++){const row=x.data.subarray(m*11,m*11+10);assert.ok(row.every(Number.isFinite));assert.ok(Math.abs(row.reduce((a,b)=>a+b,0))<1e-4);assert.equal(x.data[m*11+10],0);}
});
