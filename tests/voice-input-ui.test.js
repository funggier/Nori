import test from 'node:test';import assert from 'node:assert/strict';import {observeVoiceFrame,encodeVoiceWav} from '../web/voice-input.js';
const frame=(size,amp)=>new Float32Array(size).fill(amp);
const run=()=>({rate:16000,samples:0,quiet:0,speechFrames:0,heard:false});
test('silence timer starts after speech; short pause restarts, manual mode ignores pauses',()=>{
 const r=run(),settings={autoStop:true,silenceSeconds:1.5};
 assert.equal(observeVoiceFrame(r,frame(32000,0),settings),false);
 assert.equal(observeVoiceFrame(r,frame(1000,.04),settings),false);
 assert.equal(r.heard,true);assert.equal(observeVoiceFrame(r,frame(20000,0),settings),false);
 assert.equal(observeVoiceFrame(r,frame(1000,.04),settings),false);assert.equal(observeVoiceFrame(r,frame(23999,0),settings),false);assert.equal(observeVoiceFrame(r,frame(1,0),settings),true);
 const m=run();assert.equal(observeVoiceFrame(m,frame(1000,.04),{...settings,autoStop:false}),false);assert.equal(observeVoiceFrame(m,frame(32000,0),{...settings,autoStop:false}),false);
 m.samples=16000*120-1;assert.equal(observeVoiceFrame(m,frame(1,0),{...settings,autoStop:false}),true);
});
test('browser encoder yields bounded mono 16 kHz WAV from native 48 kHz samples',()=>{
 const wav=Buffer.from(encodeVoiceWav([frame(24000,.5),frame(24000,-.5)],48000));
 assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),16000);assert.equal(wav.readUInt16LE(22),1);assert.equal(wav.length,32044);assert.equal(wav.readInt16LE(44),16384);assert.equal(wav.readInt16LE(32042),-16384);
});
