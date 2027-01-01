import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {fixture,hash} from './helpers/onnx-package-fixture.mjs';
const temporary=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'nori-onnx-model-pack-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true,maxRetries:8,retryDelay:100}));return d;};
test('LocalONNX package inspect and install are data-only, exact hash-bound, versioned and removable',async t=>{
 const {createONNXPackages}=await import('../src/core/voice-input/onnx-packages.js');const dir=temporary(t),file=path.join(dir,'test.onnxmodel');fs.writeFileSync(file,fixture());const manager=createONNXPackages({dataDir:dir});
 const before=await manager.inspect(file);assert.equal(before.sha256,hash(fs.readFileSync(file)));assert.equal(before.requiresTrust,false);assert.equal(before.rights.usage,'personal-only');assert.deepEqual(manager.list(),[]);
 await assert.rejects(manager.install(file,{sha256:'0'.repeat(64)}),/hash|digest/i);assert.deepEqual(manager.list(),[]);
 const installed=await manager.install(file,{sha256:before.sha256});assert.equal(installed.id,'test-paxa@1.0.0');assert.equal(manager.list().length,1);assert.equal(fs.readFileSync(manager.resolve(installed.id).graph,'utf8'),'synthetic test fixture');assert.equal(manager.list()[0].rights.usage,'personal-only');
 await assert.rejects(manager.install(file,{sha256:before.sha256}),/already|exists/i);
 fs.writeFileSync(manager.resolve(installed.id).graph,'bad');assert.throws(()=>manager.resolve(installed.id),/hash|integrity/i);
 const raw=path.join(dir,'Models','LocalONNX','user-unmanaged');fs.mkdirSync(raw,{recursive:true});fs.writeFileSync(path.join(raw,'model.int8.onnx'),'untouched');
 await manager.uninstall(installed.id);assert.deepEqual(manager.list(),[]);assert.equal(fs.readFileSync(path.join(raw,'model.int8.onnx'),'utf8'),'untouched');
});
test('LocalONNX package rejects altered, executable, traversal, duplicate and unreviewed schema entries',async t=>{
 const {createONNXPackages}=await import('../src/core/voice-input/onnx-packages.js');const dir=temporary(t),manager=createONNXPackages({dataDir:dir});
 const bad=[fixture({changeManifest:m=>m.files['assets/model.int8.onnx'].sha256='0'.repeat(64)}),fixture({extra:[['plugin/worker.py','print(1)']]}),fixture({extra:[['../escaping.txt','x']]}),fixture({extra:[['ASSETS/MODEL.INT8.ONNX','duplicate']]}),fixture({changeManifest:m=>m.runtime.adapter='unknown'}),fixture({changeManifest:m=>delete m.rights.usage})];
 for(let i=0;i<bad.length;i++){const file=path.join(dir,'bad'+i+'.onnxmodel');fs.writeFileSync(file,bad[i]);await assert.rejects(manager.inspect(file));}
 assert.deepEqual(manager.list(),[]);assert.equal(fs.existsSync(path.join(dir,'escaping.txt')),false);
});

test('provider-specific HTTP model upload, preview, confirmed install and uninstall do not launch inference',async t=>{
 const {createApp}=await import('../src/server.js'),{listenFetchSafe}=await import('./helpers/fetch-safe-port.mjs');const dir=temporary(t);const app=createApp({dataDir:dir,modelBackend:{base:'mock://voice',models:async()=>[]},enableAutomaticMemory:false});
 try{await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port,api=async(url,method='GET',body)=>fetch(base+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const root='/api/model-packages/localonnx';
 const started=await fetch(base+root+'/upload',{method:'POST',headers:{'content-type':'application/octet-stream','x-nori-filename':'fixture.onnxmodel'},body:fixture()});assert.equal(started.status,200);const u=await started.json();assert.ok(u.token);assert.equal(u.preview.rights.usage,'personal-only');
 assert.equal((await api('/api/model-packages/localpython/install','POST',{token:u.token,trustExternalCode:true})).status,404);
 assert.equal((await api(root+'/install','POST',{token:u.token})).status,200);
 const list=await(await api(root)).json();assert.equal(list.models[0].id,'test-paxa@1.0.0');
 assert.equal((await api(root+'/install','POST',{token:u.token})).status,404);
 const settings=await api('/api/voice-input/settings','PUT',{provider:'localonnx',model:'test-paxa@1.0.0',enabled:false});assert.equal(settings.status,200);
 assert.equal((await api(root+'/uninstall','POST',{model:'test-paxa@1.0.0'})).status,200);
 assert.deepEqual((await(await api(root)).json()).models,[]);
 const preview=await fetch(base+root+'/upload',{method:'POST',headers:{'content-type':'application/octet-stream','x-nori-filename':'cancel.onnxmodel'},body:fixture()});const p=await preview.json();assert.equal((await api(root+'/cancel','POST',{token:p.token})).status,200);assert.equal((await api(root+'/install','POST',{token:p.token})).status,404);
 }finally{await new Promise(r=>app.server.close(r));}
});

 test('uninstall refuses unmanaged extra files inside installed ONNX package',async t=>{const {createONNXPackages}=await import('../src/core/voice-input/onnx-packages.js');const dir=temporary(t);const file=path.join(dir,'test.onnxmodel');fs.writeFileSync(file,fixture());const manager=createONNXPackages({dataDir:dir}),p=await manager.inspect(file);await manager.install(file,{sha256:p.sha256});const folder=path.dirname(path.dirname(manager.resolve(p.id).graph)),extra=path.join(folder,'user-notes.txt');fs.writeFileSync(extra,'keep me');await assert.rejects(manager.uninstall(p.id),/unknown|unmanaged/i);assert.equal(fs.readFileSync(extra,'utf8'),'keep me');fs.rmSync(extra);await manager.uninstall(p.id);});


test('LocalONNX installs and removes data packages after deep portable relocation',async t=>{
 const {createONNXPackages}=await import('../src/core/voice-input/onnx-packages.js');const dir=temporary(t),file=path.join(dir,'test.onnxmodel'),dataDir=path.join(dir,...Array.from({length:3},(_,i)=>`relocated Data ${i} ${'x'.repeat(70)}`));fs.writeFileSync(file,fixture());
 const manager=createONNXPackages({dataDir}),p=await manager.inspect(file);await manager.install(file,{sha256:p.sha256});const graph=manager.resolve(p.id).graph;assert.ok(graph.length>260);assert.equal(fs.readFileSync(graph,'utf8'),'synthetic test fixture');await manager.uninstall(p.id);assert.deepEqual(manager.list(),[]);
});
