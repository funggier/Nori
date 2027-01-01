import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fixture,hash} from './helpers/onnx-package-fixture.mjs';
import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';
const streamFiles=[['assets/stream.int8.onnx',Buffer.from('step graph')],['assets/read.int8.onnx',Buffer.from('read graph')],['assets/config.json',Buffer.from('{}')]];
function pack({missing='',known=true}={}){
 const extra=streamFiles.filter(([name])=>name!==missing);
 return fixture({extra,changeManifest:m=>{
  if(known)m.runtime={...m.runtime,adapter:'paxa-poopeyasr-stream-v1',stream:streamFiles[0][0],reader:streamFiles[1][0]};
  for(const [name,bytes] of extra)m.files[name]={sha256:hash(bytes),size:bytes.length};
 }});
}
test('LocalONNX streaming package requires exact data graphs plus configuration, retains whole clip and verifies hashes',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-paxa-stream-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const manager=createONNXPackages({dataDir:dir});const file=path.join(dir,'stream.onnxmodel');
 for(const bad of [{missing:'assets/read.int8.onnx'},{missing:'assets/config.json'},{known:false}]){await fs.writeFile(file,pack(bad));await assert.rejects(manager.inspect(file),/stream|adapter|graph/i);}
 await fs.writeFile(file,pack());const inspected=await manager.inspect(file);assert.equal(inspected.streaming,true);
 const installed=await manager.install(file,{sha256:inspected.sha256});assert.equal(manager.list()[0].streaming,true);
 const model=manager.resolve(installed.id);assert.equal(await fs.readFile(model.graph,'utf8'),'synthetic test fixture');assert.equal(await fs.readFile(model.stream,'utf8'),'step graph');assert.equal(await fs.readFile(model.reader,'utf8'),'read graph');
 await fs.writeFile(model.reader,'altered');assert.throws(()=>manager.resolve(installed.id),/hash/i);
});
