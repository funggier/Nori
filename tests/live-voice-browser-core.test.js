import test from 'node:test';import assert from 'node:assert/strict';
import {createPCMFramer} from '../web/live-voice.js';
test('continuous resampling at 48k and 44.1k retains duration, boundaries and bounded 160ms PCM frames',()=>{
 for(const rate of [48000,44100]){
  const frames=[],framer=createPCMFramer(rate,b=>frames.push(b));
  const source=Float32Array.from({length:rate*2},(_,i)=>Math.sin(i*2*Math.PI*440/rate)*.5);
  for(let i=0;i<source.length;i+=128)framer.push(source.subarray(i,i+128));
  assert.equal(frames.length,12);assert.ok(frames.every(b=>b.byteLength===5120));
  const data=new Int16Array(frames[0]);assert.ok(Math.max(...data)>16000);assert.ok(Math.min(...data)<-16000);
  const combined=new Int16Array(30720);for(let i=0;i<frames.length;i++)combined.set(new Int16Array(frames[i]),i*2560);
  for(let i=1;i<combined.length;i++)assert.ok(Math.abs(combined[i]-combined[i-1])<4000);
 }
});
