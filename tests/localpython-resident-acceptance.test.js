import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {createLocalPython} from '../src/core/voice-input/localpython.js';
import {createLocalPythonTTS} from '../src/core/voice-input/localpython-tts.js';
const here=path.dirname(fileURLToPath(import.meta.url));
const sttSource=process.env.NORI_TEST_LOCALPYTHON_MODEL;
const ttsSource=process.env.NORI_TEST_TTS_MODEL;
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}};
test('real independent resident STT and TTS, reuse, abort, unload', {timeout:900000,skip:!sttSource||!ttsSource||process.platform!=='win32'},async()=>{
 const parent=path.resolve(here,'../dist');await fs.mkdir(parent,{recursive:true});const dataDir=await fs.mkdtemp(path.join(parent,'ResidentQA-'));
 const stt=createLocalPython({dataDir});const tts=createLocalPythonTTS({dataDir,runtimeProvider:stt});
 const record=path.join(dataDir,'ModelPackages/LocalPython/localpython-drive.json');
 async function install(provider,file){const x=await provider.inspect(file);await provider.install(file,{sha256:x.sha256,trustExternalCode:true});return {model:x.package.id+'@'+x.package.version,voice:x.voices?.[0].id}}
 async function speak(cfg,text,speed=1){const chunks=[];for await(const c of tts.synthesizeChunks({...cfg,textSegments:[text],speed}))chunks.push(c);assert.equal(chunks.length,1);assert.ok(chunks[0].pcm.length>1000);return chunks[0]}
 try{
   await stt.provisionRuntime(path.resolve(here,'../Runtime/LocalPython'),{verifyManifest:true,acceptedRuntimeTerms:'msvc-redist-2026-01'});
   const lp=ttsSource;
   const t=await install(tts,lp),s=await install(stt,sttSource);
   const sample=path.join(dataDir,'synthetic.wav');const ps="Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $fmt=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('"+sample.replaceAll("'","''")+"',$fmt);$s.Speak('Hello world. The weather is sunny today.');$s.Dispose()";execFileSync('powershell.exe',['-NoProfile','-Command',ps],{windowsHide:true});const wav=await fs.readFile(sample);
   assert.equal((await stt.describe()).keepLoaded,false);assert.equal((await tts.describe()).keepLoaded,false);
   const tr=await tts.setKeepLoaded(true,t);assert.equal(tr.resident.state,'ready');const tpid=tr.resident.workerPid;assert.ok(alive(tpid));
   const sr=await stt.setKeepLoaded(true,s);assert.equal(sr.resident.state,'ready');const spid=sr.resident.workerPid;assert.ok(alive(spid));assert.notEqual(spid,tpid);await fs.access(record);
   console.log('BOTH READY',tpid,spid);
   const started=Date.now();
   const [speech,transcript]=await Promise.all([speak(t,'สวัสดีครับ วันนี้อากาศดี'),stt.transcribe({...s,wav})]);assert.equal(speech.sampleRate,24000);assert.match(transcript,/hello world/i);
   console.log('CONCURRENT JOB 1',speech.pcm.length,transcript,Date.now()-started);
   const [speech2,transcript2]=await Promise.all([speak(t,'ยินดีที่ได้รู้จักครับ'),stt.transcribe({...s,wav})]);assert.match(transcript2,/hello world/i);assert.equal((await tts.describe()).resident.workerPid,tpid);assert.equal((await stt.describe()).resident.workerPid,spid);
   console.log('SAME WORKERS JOB 2',speech2.pcm.length,transcript2);
   const speedText='สวัสดีครับ วันนี้อากาศดีมาก';
   const slow=await speak(t,speedText,0.5),fast=await speak(t,speedText,1.5);
   assert.ok(slow.pcm.length>fast.pcm.length);console.log('RESIDENT SPEED 0.5/1.5',slow.pcm.length,fast.pcm.length);
   await assert.rejects(tts.synthesizeChunks({...t,textSegments:[speedText],speed:5.1}).next(),/speed/);
   const pausedCtl=new AbortController(),paused=tts.synthesizeChunks({...t,textSegments:['ทดสอบการยกเลิก','ไม่ต้องเล่นต่อ'],signal:pausedCtl.signal});
   assert.ok((await paused.next()).value.pcm.length);pausedCtl.abort();await paused.return();
   assert.equal((await tts.describe()).resident.workerPid,tpid);console.log('PAUSED ABORT KEEPS IDLE TTS');
   const ctl=new AbortController(),iter=tts.synthesizeChunks({...t,textSegments:['ทดสอบการยกเลิกเสียง '.repeat(70)],signal:ctl.signal});
   const pending=iter.next();pending.catch(()=>{});await delay(60);ctl.abort();await assert.rejects(pending,e=>e.name==='AbortError');
   assert.equal(alive(tpid),false);assert.equal((await stt.describe()).resident.workerPid,spid);assert.ok(alive(spid));await fs.access(record);
   console.log('TTS ABORT ONLY TTS');
   await tts.setKeepLoaded(true,t);const newT=(await tts.describe()).resident.workerPid;assert.notEqual(newT,tpid);assert.ok(alive(newT));
   await stt.setKeepLoaded(false);assert.equal(alive(spid),false);assert.equal((await tts.describe()).resident.workerPid,newT);await fs.access(record);console.log('STT DISABLED ONLY STT');
   const lazy=await stt.transcribe({...s,wav});assert.match(lazy,/hello world/i);assert.equal((await stt.describe()).resident.state,'unloaded');assert.equal((await tts.describe()).resident.workerPid,newT);
   await tts.unload();assert.equal(alive(newT),false);await assert.rejects(fs.access(record));console.log('ALL UNLOADED');
   const lazySlow=await speak(t,speedText,0.5),lazyFast=await speak(t,speedText,1.5);
   assert.ok(lazySlow.pcm.length>lazyFast.pcm.length);assert.equal((await tts.describe()).resident.state,'unloaded');await assert.rejects(fs.access(record));console.log('LAZY SPEED 0.5/1.5',lazySlow.pcm.length,lazyFast.pcm.length);
   await stt.uninstall(s.model);await tts.uninstall(t.model);
 }finally{
   await tts.close();await stt.close();await fs.rm(dataDir,{recursive:true,force:true});
 }
});
