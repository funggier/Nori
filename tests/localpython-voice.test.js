import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createLocalPython,verifyLocalPythonRuntimeSource,releaseStaleLocalPythonAlias} from '../src/core/voice-input/localpython.js';
const temp=()=>fs.mkdtemp(path.join(os.tmpdir(),'nori-localpython-'));
test('LocalPython starts disabled without optional runtime and never installs an unapproved package',async()=>{
 const dataDir=await temp();const p=createLocalPython({dataDir});
 try{const d=await p.describe();assert.equal(d.id,'localpython');assert.equal(d.runtimeReady,false);assert.deepEqual(d.models,[]);
 await assert.rejects(p.inspect(path.join(dataDir,'wrong.vwmodel')),/lpmodel/i);
 await assert.rejects(p.install(path.join(dataDir,'untrusted.vwmodel'),{sha256:'0'.repeat(64)}),/trust/i);
 await assert.rejects(p.uninstall('../user-file'),/model id/i);
 }finally{await p.close();await fs.rm(dataDir,{recursive:true,force:true});}
});
test('bundled runtime verification rejects missing or tampered manifests without launching code',async()=>{
 const dataDir=await temp(),source=path.join(dataDir,'source'),p=createLocalPython({dataDir:path.join(dataDir,'data')});
 try{
 await fs.mkdir(path.join(source,'python'),{recursive:true});await fs.mkdir(path.join(source,'tools'),{recursive:true});
 await fs.writeFile(path.join(source,'python','python.exe'),'not an executable');await fs.writeFile(path.join(source,'tools','uv.exe'),'not an executable');
 await assert.rejects(p.provisionRuntime(source,{verifyManifest:true}),/manifest.json is required/i);
 const manifest={format:'nori.localpython.runtime-source',version:1,files:[{path:'python/python.exe',size:17,sha256:'0'.repeat(64)},{path:'tools/uv.exe',size:17,sha256:'0'.repeat(64)}]};
 await fs.writeFile(path.join(source,'runtime-manifest.json'),JSON.stringify(manifest));
 await assert.rejects(verifyLocalPythonRuntimeSource(source),/SHA-256|file set mismatch/i);
 await assert.rejects(p.provisionRuntime(source,{verifyManifest:true}),/SHA-256|file set mismatch/i);
 assert.equal((await p.describe()).runtimeReady,false);
 }finally{await p.close();await fs.rm(dataDir,{recursive:true,force:true});}
});
const runtimeSrc=process.env.NORI_LOCALPYTHON_RUNTIME_SOURCE;
const packagePath=process.env.NORI_LOCALPYTHON_VWMODEL;
const sample=process.env.NORI_LOCALPYTHON_SAMPLE_WAV;
test('LocalPython actual offline V4 runtime: inspect, trust, install, transcribe and uninstall', {skip:!runtimeSrc||!packagePath||!sample,timeout:600000},async()=>{
 const dataDir=await temp();const p=createLocalPython({dataDir});
 try {
 const expectedManifest=await fs.stat(path.join(runtimeSrc,"runtime-manifest.json")).then(()=>true,()=>false);
 const provision=await p.provisionRuntime(runtimeSrc,{verifyManifest:expectedManifest,acceptedRuntimeTerms:'msvc-redist-2026-01'});assert.equal(provision.runtimeReady,true);assert.equal(provision.manifestVerified,expectedManifest);
 const inspected=await p.inspect(packagePath);assert.equal(inspected.requiresTrust,true);assert.match(inspected.sha256,/^[a-f0-9]{64}$/);assert.ok(["personal-only","commercial-allowed","review-required"].includes(inspected.rights.usage));
 const fixturePython=path.join(dataDir,'ModelPackages','LocalPython','runtime','python','python.exe');
 const fixtureCode="import sys,zipfile,json,hashlib\n"
 +"files={'plugin/worker.py':b'raise RuntimeError(\"inspect must not execute this\")','assets/README.txt':b'fixture'}\n"
 +"manifest={'format':'voxweavetts.model-package','format_version':4,'package':{'id':'personal-fixture','version':'1.0.0','title':'Personal usage test','kind':'stt','languages':['en']},'engine':{'protocol':2,'entrypoint':'plugin/worker.py','operation':'transcribe_stream','capabilities':{'streaming':True,'partial':False,'final':True,'sample_rates':[16000],'channels':[1]}},'runtime':{'python':'3.11','platform':'any','wheels':[]},'rights':{'spdx':'NOASSERTION','url':'https://example.invalid/license','attribution':'Synthetic fixture','source':'https://example.invalid/model'},'files':[{'path':k,'size':len(v),'sha256':hashlib.sha256(v).hexdigest()} for k,v in files.items()]}\n"
 +"usage=sys.argv[2]\nif usage!='absent': manifest['rights']['usage']=usage\n"
 +"with zipfile.ZipFile(sys.argv[1],'w') as z:\n z.writestr('manifest.json',json.dumps(manifest))\n for k,v in files.items(): z.writestr(k,v)\n";
 for(const usage of ['personal-only','commercial-allowed','review-required','absent','bad-value']){
   const fixture=path.join(dataDir,usage+'.lpmodel');
   execFileSync(fixturePython,['-I','-S','-B','-c',fixtureCode,fixture,usage],{windowsHide:true});
   if(usage==='bad-value')await assert.rejects(p.inspect(fixture),/manifest|rights/i);
   else {const result=await p.inspect(fixture);assert.equal(result.rights.usage,usage==='absent'?'review-required':usage);assert.equal(result.requiresTrust,true);}
 }
 assert.equal((await p.describe()).models.length,0);
 await assert.rejects(p.install(packagePath,{sha256:'0'.repeat(64),trustExternalCode:true}),/SHA-256/i);
 const installed=await p.install(packagePath,{sha256:inspected.sha256,trustExternalCode:true});assert.equal(installed.workerStarted,false);
 const id=inspected.package.id+'@'+inspected.package.version;
 const d=await p.describe();assert.equal(d.models[0].id,id);assert.equal(d.models[0].available,true);assert.equal(d.models[0].trusted,true);
 const actual=await p.transcribe({model:id,wav:await fs.readFile(sample)});
 assert.match(actual,/hello|world|weather|sunny/i);
 console.log('LocalPython actual transcription:',actual);
 await assert.rejects(fs.stat(path.join(dataDir,'ModelPackages','LocalPython','localpython-drive.json')),e=>e.code==='ENOENT');
 const ctl=new AbortController();ctl.abort();await assert.rejects(p.transcribe({model:id,wav:await fs.readFile(sample),signal:ctl.signal}),/abort/i);
 const active=new AbortController();const pending=p.transcribe({model:id,wav:await fs.readFile(sample),signal:active.signal});const timer=setTimeout(()=>active.abort(),200);try{await assert.rejects(pending,/abort/i);}finally{clearTimeout(timer);}
 await assert.rejects(fs.stat(path.join(dataDir,'ModelPackages','LocalPython','localpython-drive.json')),e=>e.code==='ENOENT');
 const marker=path.join(dataDir,'ModelPackages','LocalPython','models','universal','v4','stt',inspected.package.id,inspected.package.version,'plugin','worker.py');
 const workerOriginal=await fs.readFile(marker);await fs.appendFile(marker,'\n# unauthorized change\n');await assert.rejects(p.transcribe({model:id,wav:await fs.readFile(sample)}),/modified|hash|SHA/i);await fs.writeFile(marker,workerOriginal);
 const extra=path.join(path.dirname(marker),'extra.py');await fs.writeFile(extra,'# unapproved');await assert.rejects(p.transcribe({model:id,wav:await fs.readFile(sample)}),/unapproved extra/i);await assert.rejects(p.uninstall(id),/unknown files/i);await fs.rm(extra);
 await p.uninstall(id);assert.deepEqual((await p.describe()).models,[]);
 }finally{await p.close();await fs.rm(dataDir,{recursive:true,force:true,maxRetries:6,retryDelay:200});}
});

test('LocalPython forced owner termination releases only installation-owned drive alias', {skip:!runtimeSrc||process.platform!=='win32',timeout:30000},async()=>{
 const dataDir=await temp(),root=path.join(dataDir,'ModelPackages','LocalPython');
 await fs.mkdir(root,{recursive:true});
 const moduleUrl=new URL('../src/core/voice-input/localpython-host/drive-alias.mjs',import.meta.url).href;
 const child=spawn(process.execPath,['--input-type=module','-e','import {createAliasManager} from '+JSON.stringify(moduleUrl)+';const a=createAliasManager({dataDir:'+JSON.stringify(root)+'});console.log(a.acquire());setInterval(()=>{},10000);'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 const closed=once(child,'close');
 try{
   const [data]=await Promise.race([once(child.stdout,'data'),closed.then(()=>{throw Error('Alias fixture exited before reservation');})]);assert.match(String(data).trim(),/^[A-Z]:\\$/i);
   assert.throws(()=>releaseStaleLocalPythonAlias({dataDir}),/live owner/i);
   child.kill();await closed;
   assert.equal(releaseStaleLocalPythonAlias({dataDir}),true);assert.equal(releaseStaleLocalPythonAlias({dataDir}),false);
 }finally{
   if(child.exitCode===null&&child.signalCode===null){child.kill();await closed;}
   try{releaseStaleLocalPythonAlias({dataDir});}catch{}
   await fs.rm(dataDir,{recursive:true,force:true});
 }
});
test('public Microsoft runtime requires explicit matching terms before it can launch executable payloads',async()=>{
 const dataDir=await temp(),source=path.join(dataDir,'source'),p=createLocalPython({dataDir:path.join(dataDir,'data')});
 try{
   await fs.mkdir(path.join(source,'python'),{recursive:true});await fs.mkdir(path.join(source,'tools'),{recursive:true});
   const bytes=Buffer.from('not executable'),{createHash}=await import('node:crypto'),sha256=createHash('sha256').update(bytes).digest('hex');
   const files=['python/python.exe','tools/uv.exe'];for(const f of files)await fs.writeFile(path.join(source,f),bytes);
   await fs.writeFile(path.join(source,'runtime-manifest.json'),JSON.stringify({format:'nori.localpython.runtime-source',version:1,rights:{termsVersion:'msvc-redist-2026-01'},files:files.map(path=>({path,size:bytes.length,sha256}))}));
   for(const options of [{verifyManifest:true},{verifyManifest:true,acceptedRuntimeTerms:'obsolete'},{verifyManifest:false}]){
     await assert.rejects(p.provisionRuntime(source,options),e=>e.status===403&&/runtime terms/i.test(e.message));
     assert.equal((await p.describe()).runtimeReady,false);
   }
   await assert.rejects(p.provisionRuntime(source,{verifyManifest:true,acceptedRuntimeTerms:'msvc-redist-2026-01'}),e=>e.status!==403);
 }finally{await p.close();await fs.rm(dataDir,{recursive:true,force:true});}
});
