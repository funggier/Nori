import fs from 'node:fs';import assert from 'node:assert/strict';import {createNativeSTS} from '../src/core/live-voice/native-sts.js';
const endpoint=process.argv[2]||'http://127.0.0.1:19847',wavFile=process.argv[3];assert.ok(wavFile);
const p=createNativeSTS(),catalog=await p.catalog(endpoint);assert.equal(catalog.available,true,JSON.stringify(catalog));const model=catalog.models[0];assert.ok(model.audioInput&&model.audioOutput);
let b=fs.readFileSync(wavFile),offset=12,pcm,rate;
while(offset+8<=b.length){const id=b.toString('ascii',offset,offset+4),n=b.readUInt32LE(offset+4);if(id==='fmt '){assert.equal(b.readUInt16LE(offset+8),1);assert.equal(b.readUInt16LE(offset+10),1);rate=b.readUInt32LE(offset+12);assert.equal(b.readUInt16LE(offset+22),16);}if(id==='data')pcm=b.subarray(offset+8,offset+8+n);offset+=8+n+(n%2);}
assert.equal(rate,16000);assert.ok(pcm?.length);let audioBytes=0,started=performance.now(),firstAudio=null;
const s=await p.open({stsEndpoint:endpoint,stsModel:model.id,language:'en'},{instructions:'Respond with interleaved text and audio. Answer the spoken question briefly in English.',signal:AbortSignal.timeout(180000),onAudio:(x,r)=>{assert.equal(r,24000);if(firstAudio===null)firstAudio=performance.now()-started;audioBytes+=x.length;}});
for(let i=0;i<pcm.length;i+=5120)await s.push(pcm.subarray(i,i+5120));
const result=await s.finalize();console.log('REAL_NATIVE_STS_OBSERVED',JSON.stringify({audioBytes,result}));assert.equal(result.nativeResponseCount,1);assert.equal(result.transcriptSource,'same-model-asr');assert.match(result.userText,/two|2/i);assert.match(result.assistantText,/five|5/i);assert.ok(audioBytes>1000);
console.log('REAL_NATIVE_STS_ADAPTER_PASS',JSON.stringify({model:model.label,firstAudioMs:firstAudio,elapsedMs:performance.now()-started,audioBytes,...result}));
