import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fixture,hash,zipFixture} from './helpers/onnx-package-fixture.mjs';import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';
const assets=[['assets/encoder_chunk_c5.int8.onnx',Buffer.from('encoder')],['assets/frontend.fp32.onnx',Buffer.from('frontend')],['assets/spec.json',Buffer.from('{}')],['assets/tokenizer.model',Buffer.from('vocab')],['LICENSE',Buffer.from('license')]];
const pack=(include=assets)=>{
 const manifest={format:'nori.model-package',format_version:1,package:{id:'visai-stream',version:'1.0.0',kind:'stt',title:'VISAI streaming fixture',languages:['th','en','zh']},runtime:{provider:'localonnx',adapter:'visai-openspeech-ctc-stream-v1',model:assets[0][0],frontend:assets[1][0],spec:assets[2][0],tokenizer:assets[3][0]},rights:{spdx:'CC-BY-SA-4.0',url:'https://example.com/license',attribution:'Test only',source:'https://example.com',review_status:'user_provided',usage:'personal-only'},files:Object.fromEntries(include.map(([n,b])=>[n,{sha256:hash(b),size:b.length}]))};
 return zipFixture([['manifest.json',JSON.stringify(manifest)],...include]);
};
test('VISAI streaming-only package is typed, hash verified and not offered as dictation',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-visai-stream-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'visai.onnxmodel'),packs=createONNXPackages({dataDir:dir});
 await fs.writeFile(file,pack(assets.filter(x=>x[0]!==assets[3][0])));await assert.rejects(packs.inspect(file),/missing|adapter/i);
 await fs.writeFile(file,pack());const before=await packs.inspect(file);assert.equal(before.streaming,true);assert.equal(before.dictation,false);
 const model=await packs.install(file,{sha256:before.sha256});const resolved=packs.resolve(model.id);assert.equal(resolved.adapter,'visai-openspeech-ctc-stream-v1');assert.equal(await fs.readFile(resolved.frontend,'utf8'),'frontend');
 const {createLocalONNX}=await import('../src/core/voice-input/localonnx.js');const native=createLocalONNX({dataDir:dir,packages:packs});t.after(()=>native.close());assert.ok(!native.list().some(m=>m.id===model.id&&m.available));
 await fs.writeFile(resolved.tokenizer,'bad');assert.throws(()=>packs.resolve(model.id),/hash/i);
});
