import test from 'node:test';import assert from 'node:assert/strict';import {createNativeAgentProvider} from '../src/core/live-voice/native-agent-provider.js';
const settings={stsEndpoint:'http://127.0.0.1:19847',stsModel:'LFM3-Audio-2B-Q4_K_M.gguf',language:'en'};
const catalog={models:[{id:settings.stsModel,label:'LFM3-Audio-2B-Q4_K_M.gguf',available:true,audioInput:true,audioOutput:true,context:4096}]};
const json=x=>new Response(JSON.stringify(x),{status:200,headers:{'content-type':'application/json'}});
test('same native model handles verified tools through ordinary chat schema',async()=>{
 const calls=[];const provider=createNativeAgentProvider({readSettings:()=>settings,nativeSTS:{catalog:async()=>catalog},fetchImpl:async(url,options)=>{calls.push({url,options});return json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'c1',type:'function',function:{name:'read_status',arguments:'{"project":"Nori"}'}}]}}]});}});
 assert.equal(provider.configured,true);assert.equal((await provider.modelInfo(settings.stsModel)).toolsAvailable,true);
 const response=await provider.chat({model:settings.stsModel,messages:[{role:'user',content:'Read Nori status'}],returnMessage:true,tools:[{type:'function',function:{name:'read_status',parameters:{type:'object'}}}],signal:new AbortController().signal});
 assert.equal(response.tool_calls[0].function.arguments,'{"project":"Nori"}');assert.equal(calls.length,1);assert.equal(calls[0].url,settings.stsEndpoint+'/v1/chat/completions');assert.equal(JSON.parse(calls[0].options.body).model,settings.stsModel);assert.equal(calls[0].options.headers.Authorization,undefined);
 await assert.rejects(provider.chat({model:'other',messages:[]}),/selected|configured/i);
});
test('unknown or unreachable STS models do not become verified LiveAgent models',async()=>{
 const other={...settings,stsModel:'unknown'};const provider=createNativeAgentProvider({readSettings:()=>other,nativeSTS:{catalog:async()=>({models:[{id:'unknown',available:true,audioInput:true,audioOutput:true}]})}});
 assert.equal((await provider.catalog()).models.length,0);await assert.rejects(provider.modelInfo('unknown'),/verified|support/i);
});

test('LiveAgent recognition and speech pin same selected model rather than separate providers',async()=>{
 let seen=[];const provider=createNativeAgentProvider({readSettings:()=>settings,nativeSTS:{catalog:async()=>catalog,transcribe:async(s,pcm)=>{seen.push(s.stsModel);return {text:'User request'};},speak:async(s,text,{onAudio})=>{seen.push(s.stsModel);onAudio(Buffer.alloc(4),24000);return {audioBytes:4};}}});
 const signal=new AbortController().signal,recognition=await provider.transcribe({model:settings.stsModel,pcm:Buffer.alloc(4),signal});assert.equal(recognition.text,'User request');let bytes=0;await provider.speak({model:settings.stsModel,text:'Verified result',signal,onAudio:(x)=>bytes+=x.length});assert.deepEqual(seen,[settings.stsModel,settings.stsModel]);assert.equal(bytes,4);
});
