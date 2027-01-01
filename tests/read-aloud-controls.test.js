import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {voiceSettings,processVoicePCM} from '../src/core/read-aloud/voice-controls.js';import {createReadAloud} from '../src/core/read-aloud/index.js';
const rate=24000;
function tone(f,d=.5,amp=4000){const b=Buffer.alloc(Math.round(rate*d)*2);for(let i=0;i<b.length/2;i++)b.writeInt16LE(Math.round(amp*Math.sin(2*Math.PI*f*i/rate)),i*2);return b;}
function energy(b,f){let a=0,c=0;const i0=Math.round(.1*rate),i1=b.length/2-i0;for(let i=i0;i<i1;i++){const v=b.readInt16LE(i*2);a+=v*Math.cos(2*Math.PI*f*i/rate);c+=v*Math.sin(2*Math.PI*f*i/rate);}return Math.hypot(a,c)/Math.max(1,i1-i0);}
test('voice controls exact ranges, legacy linear volume and neutral PCM identity',()=>{
 const defaults=voiceSettings();assert.equal(defaults.speed,1);assert.equal(defaults.seed,100);assert.equal(defaults.formantPreserve,true);
 const old=voiceSettings({speed:.5,volume:.5},{},{migrate:true});assert.equal(old.speed,.6);assert.ok(Math.abs(old.gainDb+6.0206)<.02);
 const mute=voiceSettings({volume:0});assert.equal(processVoicePCM(tone(440),rate,mute).every(x=>x===0),true);
 const b=tone(440);assert.equal(processVoicePCM(b,rate,defaults),b);
 assert.throws(()=>voiceSettings({speed:5.1}),/speed/);assert.throws(()=>voiceSettings({gainDb:12.1}),/gainDb/);assert.throws(()=>voiceSettings({pitchSemitones:-4.1}),/pitchSemitones/);assert.throws(()=>voiceSettings({seed:1.1}),/seed/);assert.throws(()=>voiceSettings({formantPreserve:'true'}),/formant/);
 const extreme=voiceSettings({speed:5,pitchSemitones:4,bassDb:12,trebleDb:-12,seed:2147483647,gainDb:12});assert.equal(extreme.speed,5);
});
test('server DSP gain and independent bass/treble alter real PCM and pitch shifts with unchanged duration',()=>{
 const d=voiceSettings(), b=tone(440);
 const gain=processVoicePCM(b,rate,{...d,gainDb:6});assert.ok(energy(gain,440)/energy(b,440)>1.95);
 const low=tone(90),high=tone(6000);assert.ok(energy(processVoicePCM(low,rate,{...d,bassDb:9}),90)/energy(low,90)>1.8);
 assert.ok(energy(processVoicePCM(high,rate,{...d,trebleDb:9}),6000)/energy(high,6000)>1.8);
 const shifted=processVoicePCM(b,rate,{...d,pitchSemitones:4,formantPreserve:false}),target=440*2**(4/12);
 assert.equal(shifted.length,b.length);assert.ok(energy(shifted,target)>energy(shifted,440)*3);
 const preserved=processVoicePCM(b,rate,{...d,pitchSemitones:4,formantPreserve:true});assert.equal(preserved.length,b.length);assert.notDeepEqual(preserved,shifted);assert.ok(energy(preserved,target)>energy(preserved,440)*2);
});
test('read aloud settings sampled per new speech segment; native seed, speed and DSP actually take effect',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-voice-controls-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const chunks=[],calls=[];let service;
 const provider={async *synthesizeChunks(opts){for(const [i,text] of opts.textSegments.entries()){const c=opts.controlsForSegment();calls.push(c);yield {sampleRate:rate,pcm:tone(440,.5,9000),speechControls:c};if(i===0)service.updateSettings({speed:3,seed:999,gainDb:-6});}}};
 service=createReadAloud({dataDir:dir,provider});try{service.updateSettings({enabled:true,model:'test@1.0.0',voice:'test',speed:1,seed:100,gainDb:0});service.subscribe('a',e=>{if(e.type==='chunk')chunks.push(e.pcm)});service.enqueueManual({id:'m',gid:'g',sid:'s',role:'assistant',content:'First sentence. '.repeat(24)+'Second sentence. '.repeat(24)},'a');await service.whenIdle();assert.ok(calls.length>=2);assert.equal(calls[0].speed,1);assert.equal(calls[0].seed,100);assert.equal(calls[1].speed,3);assert.equal(calls[1].seed,999);assert.ok(energy(chunks[1],440)/energy(chunks[0],440)<.6);assert.equal(service.getSettings().gainDb,-6);}finally{await service.close();}
});
test('formant preservation keeps a synthetic vowel spectral envelope closer to source',()=>{
 const duration=.7, f0=100,b=Buffer.alloc(Math.round(rate*duration)*2);
 for(let i=0;i<b.length/2;i++){let v=0;for(let k=1;k<22;k++){const f=k*f0,a=Math.exp(-.5*((f-1050)/180)**2);v+=a*Math.sin(2*Math.PI*f*i/rate);}b.writeInt16LE(Math.round(v*2200),i*2);}
 const q=2**(4/12),centroid=pcm=>{let sum=0,w=0;for(let k=2;k<20;k++){const f=k*f0*q,a=energy(pcm,f);sum+=a*f;w+=a;}return sum/w;};
 const shifted=centroid(processVoicePCM(b,rate,voiceSettings({pitchSemitones:4,formantPreserve:false})));
 const kept=centroid(processVoicePCM(b,rate,voiceSettings({pitchSemitones:4,formantPreserve:true})));
 assert.ok(Math.abs(kept-1050)<Math.abs(shifted-1050),JSON.stringify({kept,shifted}));
});
