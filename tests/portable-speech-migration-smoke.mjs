// Only use in a fresh extracted acceptance root. Models are authorized local test fixtures, never included in the archive.
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {createLocalPython} from '../src/core/voice-input/localpython.js';import {createLocalPythonTTS} from '../src/core/voice-input/localpython-tts.js';import {createReadAloud} from '../src/core/read-aloud/index.js';
import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';import {createLocalONNX} from '../src/core/voice-input/localonnx.js';import {validateWav} from '../src/core/voice-input/wav.js';
import {createStreamingONNXRuntime} from '../src/core/voice-input/streaming-onnx-runtime.js';
import {createLiveVoice} from '../src/core/live-voice/index.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),mode=process.argv[2];assert.ok(['prepare','verify','copy-data'].includes(mode));const base=path.join(root,'dist','SpeechRelocationEvidence'),original=path.join(base,'Data'),dataDir=mode==='copy-data'?path.join(base,'Copied Data','Data'):original;
const required=['NORI_TEST_PAXA_MODEL','NORI_TEST_TTS_MODEL','NORI_TEST_THAI_WAV'];for(const key of required)assert.ok(process.env[key],key);
const paxa=process.env.NORI_TEST_PAXA_MODEL,pack=process.env.NORI_TEST_TTS_MODEL,wav=await fs.readFile(process.env.NORI_TEST_THAI_WAV);
assert.equal(wav.readUInt32LE(24),24000);const n=Math.floor((wav.length-44)/2*16000/24000),res=Buffer.alloc(44+n*2);wav.copy(res,0,0,44);res.writeUInt32LE(36+n*2,4);res.writeUInt32LE(16000,24);res.writeUInt32LE(32000,28);res.writeUInt32LE(n*2,40);
for(let i=0;i<n;i++){const t=i*1.5,k=Math.floor(t),f=t-k;res.writeInt16LE(Math.round(wav.readInt16LE(44+k*2)*(1-f)+wav.readInt16LE(44+Math.min(k+1,(wav.length-44)/2-1)*2)*f),44+i*2);}
if(mode==='prepare'){await fs.mkdir(original,{recursive:true});assert.equal((await fs.readdir(original)).length,0,'Fresh test Data required');}
if(mode==='copy-data'){await fs.mkdir(path.dirname(dataDir),{recursive:true});await fs.cp(original,dataDir,{recursive:true,errorOnExist:true,force:false});}
const shared=createLocalPython({dataDir}),tts=createLocalPythonTTS({dataDir,runtimeProvider:shared}),readAloud=createReadAloud({dataDir,provider:tts}),onnxPackages=createONNXPackages({dataDir}),onnx=createLocalONNX({dataDir,packages:onnxPackages}),streamRuntime=createStreamingONNXRuntime({packages:onnxPackages}),live=createLiveVoice({dataDir,validateScope(){},resolveAdapter:settings=>streamRuntime.acquire(settings)});
const livePackage=process.env.NORI_TEST_STREAMING_MODEL,liveId='visai-openspeech-streaming-int8@1.0.0';
const model='makham-paradee@1.0.0',voice='paradee_thai',paxaId='paxa-poopeyasr-50m@1.0.0';
const marker=path.join(dataDir,'ModelPackages','LocalPython','runtime','.nori-localpython-runtime.json');
async function speech(){const text=await onnx.transcribe(validateWav(res),undefined,paxaId);assert.ok(text.replace(/\s/g,'').includes('สวัสดีครับวันนี้อากาศดี'),text);return text;}
async function verifyStreaming(){
 if(!livePackage)return null;
 const settings=live.getSettings();assert.equal(settings.sttModel,liveId);assert.equal(settings.ttsModel,model);assert.equal(settings.speed,1.25);assert.equal(settings.silenceSeconds,.8);
 const adapter=await streamRuntime.acquire(settings),stream=await adapter.open({language:'th'}),pcm=res.subarray(44);let partial=null;
 try{for(let off=0;off<pcm.length;off+=5120){const result=await stream.push(pcm.subarray(off,off+5120));if(!partial&&result.text)partial={text:result.text,beforeEnd:off+5120<pcm.length};}
 const end=await stream.finalize();assert.ok(partial?.beforeEnd);assert.match(end.text,/^สวัสดีครับวันนี้อากาศดี/);return {partial:partial.text,final:end.text};}
 finally{await adapter.close();}
}
async function synth(){let bytes=0;for await(const chunk of tts.synthesizeChunks({model,voice,textSegments:['สวัสดีครับ วันนี้เราทดสอบโนริหลังย้ายโฟลเดอร์ครับ'],speed:1,seed:100})){assert.equal(chunk.sampleRate,24000);bytes+=chunk.pcm.length;}assert.ok(bytes>1000);return bytes;}
try{
 if(mode==='prepare'){
  assert.equal((await shared.describe()).runtimeReady,false);const p=await onnxPackages.inspect(paxa);await onnxPackages.install(paxa,{sha256:p.sha256});console.log('PAXA_PRE_CONSENT_PASS',await speech());
  if(livePackage){const preview=await onnxPackages.inspect(livePackage);await onnxPackages.install(livePackage,{sha256:preview.sha256});live.updateSettings({enabled:false,sttModel:liveId,sttProvider:'localonnx',ttsModel:model,ttsVoice:voice,speed:1.25,silenceSeconds:.8});console.log('STREAM_PRE_CONSENT_PASS',JSON.stringify(await verifyStreaming()));}
  await shared.provisionRuntime(path.join(root,'Runtime','LocalPython'),{verifyManifest:true,acceptedRuntimeTerms:'msvc-redist-2026-01'});
  const t=await tts.inspect(pack);await tts.install(pack,{sha256:t.sha256,trustExternalCode:true});
  readAloud.updateSettings({enabled:false,model,voice,speed:1.25,gainDb:-1.5,pitchSemitones:1.25,bassDb:2,trebleDb:-1,seed:100,formantPreserve:true});
  const acceptance=JSON.parse(await fs.readFile(marker,'utf8')).runtimeTerms;assert.ok(acceptance.acceptedAt);await fs.writeFile(path.join(base,'acceptance.json'),JSON.stringify(acceptance));
 }else{assert.deepEqual(JSON.parse(await fs.readFile(marker,'utf8')).runtimeTerms,JSON.parse(await fs.readFile(path.join(base,'acceptance.json'),'utf8')));assert.equal((await shared.describe()).runtimeReady,true);}
 const s=readAloud.getSettings();assert.equal(s.model,model);assert.equal(s.speed,1.25);assert.equal(s.pitchSemitones,1.25);assert.equal(s.seed,100);
 assert.ok((await tts.describe()).models.some(m=>m.id===model&&m.available));
 if(livePackage)console.log('STREAM_'+mode.toUpperCase().replace('-','_')+'_PASS',JSON.stringify(await verifyStreaming()));
 console.log('SPEECH_'+mode.toUpperCase().replace('-','_')+'_PASS',JSON.stringify({ttsBytes:await synth(),asr:await speech(),runtimeReady:true,settings:s}));
}finally{await live.close();await streamRuntime.close();await readAloud.close();await shared.close();await onnx.close();}
