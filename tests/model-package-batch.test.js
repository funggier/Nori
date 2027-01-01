import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createModelPackageImports} from '../src/core/voice-input/model-imports.js';
import {createPythonPackageCatalog} from '../src/core/voice-input/python-package-catalog.js';
function temporary(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'nori-model-batch-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
test('Python package catalog combines real models, classifies the inspected archive, and routes removal',async()=>{
 const called=[];
 const managers=['stt','tts'].map(kind=>({
  describe:async()=>({runtimeReady:true,models:[{id:'sample@1.0.0',label:kind,available:true}]}),
  inspect:async file=>{if(file!==kind)throw Error('wrong format');return {sha256:'a'.repeat(64),requiresTrust:true};},
  install:async(file,opts)=>{called.push(['install',kind,file,opts.sha256]);return {id:'sample@1.0.0'};},
  uninstall:async id=>called.push(['remove',kind,id])
 }));
 const mixed=createPythonPackageCatalog(...managers);
 assert.deepEqual((await mixed.describe()).models.map(m=>[m.id,m.capability]),[['stt:sample@1.0.0','STT'],['tts:sample@1.0.0','TTS']]);
 const p=await mixed.inspect('tts');assert.equal(p.packageProvider,'tts');
 await mixed.install('tts',{preview:p,sha256:p.sha256,trustExternalCode:true});await mixed.uninstall('stt:sample@1.0.0');
 assert.deepEqual(called,[['install','tts','tts','a'.repeat(64)],['remove','stt','sample@1.0.0']]);
});
test('retained package previews install in order, skip failures and do not bypass trust',async t=>{
 const root=temporary(t),calls=[];
 const mgr={inspect:async f=>({sha256:'a'.repeat(64),requiresTrust:true,package:{title:path.basename(f)}}),install:async file=>{const name=path.basename(file);calls.push(name);if(name==='bad.lpmodel')throw Error('invalid digest');return {id:name};}};
 const api=createModelPackageImports({dataDir:root,managerFor:()=>mgr});
 try{
  const items=[];for(const name of ['first.lpmodel','bad.lpmodel','last.lpmodel']){const file=path.join(root,name);fs.writeFileSync(file,name);const p=await api.inspectLocal('localpython-models',file,{retain:true});items.push({token:p.token,name});}
  await assert.rejects(api.installBatch('localpython-models',items,false),/trust/i);assert.deepEqual(calls,[]);
  const result=await api.installBatch('localpython-models',items,true);
  assert.deepEqual(result.results.map(r=>[r.name,r.status]),[['first.lpmodel','installed'],['bad.lpmodel','failed'],['last.lpmodel','installed']]);assert.deepEqual(calls,['first.lpmodel','bad.lpmodel','last.lpmodel']);
 }finally{await api.close();}
});
