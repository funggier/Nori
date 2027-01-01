import test from 'node:test';
import assert from 'node:assert/strict';
import {features,rawMelRows} from '../src/core/voice-input/paxa.js';
import {createPaxaStream} from '../src/core/voice-input/paxa-stream.js';
test('incremental mel rows match same whole-clip DSP with identical head/tail',()=>{
 const samples=Float32Array.from({length:16000},(_,i)=>.2*Math.sin(i*.07));
 const pad=new Float32Array(samples.length+400);pad.set(samples,200);
 for(let i=0;i<200;i++){pad[i]=samples[200-i];pad[pad.length-200+i]=samples[samples.length-2-i];}
 const a=rawMelRows(pad,0,50),b=rawMelRows(pad,50,100),rows=new Float32Array(12800);rows.set(a);rows.set(b,a.length);
 const peak=Math.max(...rows),whole=features(samples).data;
 for(let i=0;i<rows.length;i++)assert.ok(Math.abs((Math.max(rows[i],peak-8)+4)/4-whole[i])<1e-6);
});
test('streaming adapter feeds exact ordered cache and reads newly finalized syllables before finish',async()=>{
 const calls=[];const df=4,lf=2,chars=['<blank>','<unk>','a','b'];
 const T=(type,data,dims)=>({type,data,dims});
 const step={run:async input=>{
  const q=input.mask.dims[0],c=input.past_cache.dims[1];calls.push({q,c,mask:input.mask.dims,limit:input.limit.data[0]});
  const p=input.prev_state.dims[0],cut=new Float32Array((q+p)*2);for(let k=0;k<q+p;k+=5)cut[k*2+1]=1;
  return {front:T('float32',new Float32Array(q*df),[q,df]),cache:T('float32',new Float32Array(lf*q*df),[lf,q,df]),states:T('float32',new Float32Array(q*df),[q,df]),cut:T('float32',cut,[q+p,2])};
 }};
 const reader={run:async input=>{
 const n=Number(input.segments.data.at(-1))+1,logits=new Float32Array(n*8),slots=new BigInt64Array(n*2);
 for(let i=0;i<n;i++){logits[i*8+2]=1;logits[i*8+4]=1;slots[i*2]=slots[i*2+1]=BigInt(i);}
 return {logits:T('float32',logits,[n*2,4]),slots:T('int64',slots,[n*2])};
 }};
 const r=createPaxaStream({cfg:{df,lf,chunk_ms:640,chars},step,reader,tensor:T});
 assert.equal((await r.push(new Float32Array(1000))).text,'');
 let partial='';for(let i=0;i<10;i++)partial=(await r.push(new Float32Array(3200))).text;
 assert.ok(partial.length>0);assert.ok(calls.some(x=>x.c>0));const final=await r.finish();assert.ok(final.text.startsWith(partial));assert.ok(calls.at(-1).limit<9223372036854775807n);
 await assert.rejects(r.push(new Float32Array(1)),/closed|finished/i);
});
