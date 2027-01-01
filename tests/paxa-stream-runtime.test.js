import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStreamingONNXRuntime} from '../src/core/voice-input/streaming-onnx-runtime.js';
test('streaming model runtime rejects whole-clip and invalid native graph, no resident leak',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-paxa-native-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'invalid.onnx'),config=path.join(dir,'config.json');
 await fs.writeFile(file,'invalid graph');await fs.writeFile(config,JSON.stringify({df:384,lf:8,chars:['<blank>','<unk>','a'],chunk_ms:640}));
 const packages={list:()=>[{id:'clip',streaming:false},{id:'stream',streaming:true}],resolve:id=>id==='clip'?{graph:file,config}:{graph:file,config,stream:file,reader:file}};
 const runtime=createStreamingONNXRuntime({packages});t.after(()=>runtime.close());
 assert.deepEqual(runtime.catalog().map(x=>x.id),['stream']);
 await assert.rejects(runtime.acquire({sttProvider:'localonnx',sttModel:'clip'}),/streaming/i);
 await assert.rejects(runtime.acquire({sttProvider:'localonnx',sttModel:'stream'}),/native|graph|onnx/i);
 assert.equal(runtime.status().state,'unloaded');
});
