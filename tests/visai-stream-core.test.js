import test from 'node:test';import assert from 'node:assert/strict';
import {createVisaiStream,readSentencePieces} from '../src/core/voice-input/visai-stream.js';
const T=(type,data,dims)=>({type,data,dims});
test('VISAI CTC stream retains encoder state and emits newly recognized transcript before final',async()=>{
 const seen=[];let calls=0;const meta=[{name:'mel',type:'float32',shape:[1,40,80]},{name:'pos',type:'int64',shape:[]},{name:'n_valid',type:'int64',shape:[]},{name:'cache',type:'float32',shape:[1]}];
 const frontend={async run({audio}){const n=Math.floor(audio.data.length/160)+1;return {mel:T('float32',new Float32Array(n*80),[1,n,80])};}};
 const encoder={async run(inputs){seen.push({pos:Number(inputs.pos.data[0]),previous:inputs.cache.data[0],valid:Number(inputs.n_valid.data[0])});calls++;return {ctc_ids:T('int64',BigInt64Array.from([888n,888n,0n,889n,0n]),[1,5]),n_out:T('int64',BigInt64Array.of(5n),[]),new_cache:T('float32',new Float32Array([calls]),[1])};}};
 const vocab=Array(890).fill('');vocab[888]='a';vocab[889]='▁b';
 const stream=createVisaiStream({spec:{frontend:{sample_rate:16000,hop_length:160,n_fft:512,n_mels:80},vocab:{text0:888,blank:0}},vocab,frontend,encoder,encoderMeta:meta,tensor:T});
 assert.equal((await stream.push(new Float32Array(2560))).text,'');
 for(let i=0;i<5;i++)await stream.push(new Float32Array(2560));assert.ok(seen.length>=2);assert.ok(seen.some(x=>x.previous>0));assert.equal(seen[1].pos,5);
 const last=await stream.push(new Float32Array(2560));assert.ok(last.text.includes('a b'));const final=await stream.finish();assert.ok(final.text.startsWith(last.text));
 await assert.rejects(stream.push(new Float32Array(1)),/finished/);
});
test('SentencePiece protobuf parsing does not execute tokenizer payload',()=>{
 const piece=Buffer.from('hello'),record=Buffer.concat([Buffer.from([10,piece.length+2,10,piece.length]),piece]);assert.deepEqual(readSentencePieces(record),['hello']);
 assert.throws(()=>readSentencePieces(Buffer.from([10,255])),/invalid|truncated/i);
});
