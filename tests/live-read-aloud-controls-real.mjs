import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {createLocalPython} from '../src/core/voice-input/localpython.js';
import {createLocalPythonTTS} from '../src/core/voice-input/localpython-tts.js';
import {createReadAloud} from '../src/core/read-aloud/index.js';
import {processVoicePCM,voiceSettings} from '../src/core/read-aloud/voice-controls.js';
const pack=process.env.NORI_TEST_TTS_MODEL;if(!pack)throw Error('Set NORI_TEST_TTS_MODEL to an authorized local TTS .lpmodel');
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../dist');await fs.mkdir(root,{recursive:true});const dataDir=await fs.mkdtemp(path.join(root,'TtsControlsReal-'));
const shared=createLocalPython({dataDir}),provider=createLocalPythonTTS({dataDir,runtimeProvider:shared}),service=createReadAloud({dataDir,provider});const timings=[];
const text='สวัสดีครับ วันนี้อากาศดีมากนะครับ ขอให้มีความสุขกับการทำงานครับ';
let model,voice;
async function native(speed,seed=100){const start=performance.now(),a=[];for await(const c of provider.synthesizeChunks({model,voice,textSegments:[text],speed,seed}))a.push(c);assert.equal(a.length,1);assert.ok(a[0].pcm.length>1000);timings.push({speed,ms:Math.round(performance.now()-start),seconds:a[0].pcm.length/2/a[0].sampleRate});return a[0];}
try{
 await shared.provisionRuntime(process.env.NORI_TEST_PYTHON_RUNTIME||path.resolve(here,'../Runtime/LocalPython'),{verifyManifest:true,acceptedRuntimeTerms:'msvc-redist-2026-01'});const inspect=await provider.inspect(pack);await provider.install(pack,{sha256:inspect.sha256,trustExternalCode:true});model=inspect.package.id+'@'+inspect.package.version;voice=inspect.voices[0].id;
 await provider.setKeepLoaded(true,{model,voice});const pid=provider.residency().resident.workerPid;assert.ok(pid>0);
 const base=await native(1),slow=await native(.6),fast=await native(5,321);assert.equal(provider.residency().resident.workerPid,pid);assert.ok(slow.pcm.length>base.pcm.length);assert.ok(fast.pcm.length<base.pcm.length);
 const tuned=processVoicePCM(base.pcm,base.sampleRate,voiceSettings({gainDb:-2,pitchSemitones:2,bassDb:3,trebleDb:-1,formantPreserve:true}));assert.equal(tuned.length,base.pcm.length);assert.notDeepEqual(tuned,base.pcm);
 const shifted=processVoicePCM(base.pcm,base.sampleRate,voiceSettings({gainDb:-2,pitchSemitones:2,bassDb:3,trebleDb:-1,formantPreserve:false}));assert.notDeepEqual(tuned,shifted);
 service.updateSettings({enabled:true,keepLoaded:true,model,voice,speed:2,seed:321,gainDb:4,pitchSemitones:-1.25,bassDb:1.5,trebleDb:-2,formantPreserve:true});await service.whenResidencyReady();
 const received=[];service.subscribe('qa',e=>received.push(e));service.enqueueManual({id:'x',gid:'g',sid:'s',role:'assistant',content:text},'qa');await service.whenIdle();assert.ok(received.some(e=>e.type==='chunk'));assert.equal(received.at(-1).type,'end');assert.equal(received.at(-1).cancelled,false);assert.ok(!received.some(e=>e.type==='error'));
 const pcm=Buffer.concat(received.filter(e=>e.type==='chunk').map(e=>e.pcm));assert.ok(pcm.length>1000);
 service.updateSettings({enabled:false});await service.whenResidencyReady();assert.equal(provider.residency().resident.state,'unloaded');
 const deferred=await native(2.75,321);assert.equal(provider.residency().resident.state,'unloaded');
 console.log('REAL_TTS_CONTROLS_PASS',JSON.stringify({model,voice,sampleRate:base.sampleRate,timings,processedBytes:tuned.length,streamBytes:pcm.length,lazyBytes:deferred.pcm.length}));
}finally{await service.close();await shared.close();await fs.rm(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:250});}
