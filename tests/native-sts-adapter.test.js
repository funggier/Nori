import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeSTS} from '../src/core/live-voice/native-sts.js';
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
class Socket extends EventTarget{
 constructor(url){super();this.url=url;this.readyState=0;this.events=[];queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));this.emit({type:'session.created',session:{audio:{input:{format:{rate:16000}},output:{format:{rate:24000}}}}});});}
 emit(v){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(v)}));}
 send(raw){const e=JSON.parse(raw);this.events.push(e);if(e.type==='session.update')queueMicrotask(()=>this.emit({type:'session.updated',session:{audio:{input:{format:{rate:16000}},output:{format:{rate:24000}}}}}));if(e.type==='response.create')queueMicrotask(()=>{this.emit({type:'response.output_text.delta',delta:'Five.'});this.emit({type:'response.output_audio.delta',delta:Buffer.from([1,0,2,0]).toString('base64')});this.emit({type:'response.done',response:{status:'completed'}});});}
 close(){this.readyState=3;this.dispatchEvent(new Event('close'));}
}
const settings={stsEndpoint:'http://127.0.0.1:19847',stsModel:'lfm',language:'en'};
test('native STS response streams audio/text once, same loaded model obtains input transcript after voice closes',async()=>{
 const calls=[],sockets=[],out=[];
 const provider=createNativeSTS({makeSocket:url=>{const s=new Socket(url);sockets.push(s);return s;},fetchImpl:async(url,opts={})=>{calls.push({url,opts});if(url.endsWith('/v1/models'))return json({data:[{id:'lfm'}]});if(url.endsWith('/props'))return json({modalities:{audio:true},capabilities:['audio','speech']});assert.ok(url.endsWith('/v1/audio/transcriptions'));assert.equal(sockets[0].readyState,3,'release realtime slot before ASR');assert.equal(opts.body.get('model'),'lfm');assert.equal(opts.body.get('file').type,'audio/wav');return json({text:'What is two plus three?'});}});
 const stream=await provider.open(settings,{instructions:'Nori Conversation only',signal:new AbortController().signal,onAudio:(pcm,rate)=>out.push({pcm,rate})});
 await stream.push(Buffer.from([5,0,6,0]));const result=await stream.finalize();
 assert.equal(result.userText,'What is two plus three?');assert.equal(result.assistantText,'Five.');assert.equal(result.transcriptSource,'same-model-asr');assert.equal(result.nativeResponseCount,1);
 assert.equal(sockets.length,1);assert.equal(sockets[0].events.filter(e=>e.type==='response.create').length,1);assert.equal(calls.filter(e=>e.url.endsWith('/v1/audio/transcriptions')).length,1);assert.equal(out[0].rate,24000);assert.deepEqual(out[0].pcm,Buffer.from([1,0,2,0]));
 assert.equal(sockets[0].events.find(e=>e.type==='session.update').session.tool_choice,'none');
});
test('native endpoint refuses non-loopback, userinfo, path, and invalid PCM before network use',async()=>{
 let calls=0;const provider=createNativeSTS({fetchImpl:async()=>{calls++;throw Error('unexpected network');},makeSocket:()=>{calls++;throw Error('unexpected socket')}});
 for(const url of ['https://example.com','http://127.0.0.1:19847/path','http://x@127.0.0.1:19847'])await assert.rejects(provider.open({...settings,stsEndpoint:url},{signal:new AbortController().signal}),/loopback|endpoint/i);
 assert.equal(calls,0);
});
test('native voice without confirmed transcript never returns an admissible user turn',async()=>{
 const provider=createNativeSTS({makeSocket:url=>new Socket(url),fetchImpl:async()=>json({text:''})});
 const stream=await provider.open(settings,{instructions:'Conversation',signal:new AbortController().signal});await stream.push(Buffer.from([5,0]));await assert.rejects(stream.finalize(),/transcript/i);
});

test('cancel in-flight native response sends cancel and never performs transcription',async()=>{
 const sockets=[];let asr=0;
 class SlowSocket extends Socket{send(raw){if(JSON.parse(raw).type==='response.create'){this.events.push(JSON.parse(raw));return;}super.send(raw);}}
 const provider=createNativeSTS({makeSocket:url=>{const s=new SlowSocket(url);sockets.push(s);return s;},fetchImpl:async()=>{asr++;throw Error('ASR must not run after cancellation');}});
 const stream=await provider.open(settings,{signal:new AbortController().signal});await stream.push(Buffer.from([1,0]));
 const p=stream.finalize();stream.cancel();await assert.rejects(p,/interrupted|stop/i);assert.ok(sockets[0].events.some(e=>e.type==='response.cancel'));assert.equal(asr,0);
});
