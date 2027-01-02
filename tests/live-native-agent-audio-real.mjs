import fs from 'node:fs';import assert from 'node:assert/strict';import {createNativeAgentProvider} from '../src/core/live-voice/native-agent-provider.js';
const stsEndpoint=process.argv[2],input=process.argv[3],models=await(await fetch(stsEndpoint+'/v1/models')).json(),stsModel=models.data[0].id;
const p=createNativeAgentProvider({readSettings:()=>({stsEndpoint,stsModel,language:'en'})}),b=fs.readFileSync(input);let off=12,pcm;
while(off+8<=b.length){const id=b.toString('ascii',off,off+4),n=b.readUInt32LE(off+4);if(id==='data')pcm=b.subarray(off+8,off+8+n);off+=8+n+(n%2);}
const s=AbortSignal.timeout(50000),r=await p.transcribe({pcm,model:stsModel,signal:s});console.log('ASR',JSON.stringify(r));assert.match(r.text,/status/i);let bytes=0;
const x=await p.speak({model:stsModel,text:'The Nori project is verified.',signal:s,onAudio:(pcm,rate)=>{assert.equal(rate,24000);bytes+=pcm.length;}});
assert.ok(bytes>1000);console.log('REAL_NATIVE_AGENT_AUDIO_PASS',JSON.stringify({bytes,...x}));
