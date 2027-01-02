import test from 'node:test';
import assert from 'node:assert/strict';
import {createTyphoonRuntime} from '../src/core/live-voice/typhoon-runtime.js';
const id='typhoon2-audio-8b-q4-cpu';
const settings={stsEndpoint:'http://127.0.0.1:11445',stsApiKey:'a'.repeat(43),stsModel:id,language:'th'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
function wave(pcm){const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm]);}
function fixture(){
 const calls=[],jobs=new Map();let sequence=0;
 const fetchImpl=async(url,options={})=>{
  assert.equal(new URL(url).origin,settings.stsEndpoint);assert.equal(options.headers.Authorization,'Bearer '+settings.stsApiKey);
  const path=new URL(url).pathname,body=options.body?JSON.parse(options.body):null;calls.push({path,body});
  if(path==='/api/models')return reply({models:[{id,checkpoint_present:true,native_audio_input:true,native_speech_output:true,text_input:true,text_output:true,streaming:false}]});
  if(path==='/api/status')return reply({status:'ready',resident:{state:'unloaded'},model:{id}});
  if(path.startsWith('/api/model/'))return reply({state:path.endsWith('/load')?'loading':'unloaded'});
  if(path==='/api/turns'){const jid=String(++sequence).padStart(32,'0');jobs.set(jid,body);return reply({id:jid,status:'queued'},202);}
  const [_,jid,suffix]=/\/api\/turns\/([0-9a-f]+)(?:\/(audio|cancel))?/.exec(path);
  if(suffix==='audio')return new Response(wave(Buffer.alloc(6400,1)),{headers:{'content-type':'audio/wav'}});
  if(suffix==='cancel')return reply({id:jid,status:'cancelled'});
  const job=jobs.get(jid);return reply({id:jid,status:'complete',text:job.speech?'5':'2 บวก 3 เท่ากับเท่าไหร่ครับ',tokens:job.speech?2:16,audio_url:job.speech?'/api/turns/'+jid+'/audio':undefined});
 };
 return {calls,runtime:createTyphoonRuntime({fetchImpl,pollMs:1})};
}
test('Typhoon catalog exposes installed actual native audio; no unverified tool support; control selects model',async()=>{
 const {runtime,calls}=fixture();const catalog=await runtime.catalog(settings);
 assert.equal(catalog.models[0].id,id);assert.equal(catalog.models[0].toolsAvailable,false);assert.equal(catalog.models[0].streaming,false);
 assert.equal((await runtime.status(settings)).resident.state,'unloaded');
 await runtime.control(settings,'load');await runtime.control(settings,'unload');
 assert.deepEqual(calls.slice(-2).map(x=>x.body),[{model:id},{model:id}]);
});
test('Typhoon native voice is one speech response plus separate same-model transcript, correct WAV and model ID',async()=>{
 const {runtime,calls}=fixture(),audio=[];
 const stream=await runtime.open(settings,{instructions:'Answer in Thai.',onAudio:(pcm,rate)=>audio.push({pcm,rate})});
 await stream.push(Buffer.alloc(12800,1));const result=await stream.finalize();
 assert.equal(result.assistantText,'5');assert.equal(result.userText,'2 บวก 3 เท่ากับเท่าไหร่ครับ');assert.equal(result.nativeResponseCount,1);assert.equal(result.transcriptSource,'same-model-asr');
 assert.equal(audio.reduce((n,x)=>n+x.pcm.length,0),6400);assert.equal(audio[0].rate,16000);
 const turns=calls.filter(x=>x.path==='/api/turns');
 assert.equal(turns.length,2);assert.equal(turns[0].body.speech,true);assert.equal(turns[1].body.speech,false);
 assert.ok(turns.every(x=>x.body.model===id));assert.equal(Buffer.from(turns[0].body.audio_wav_base64,'base64').subarray(0,4).toString(),'RIFF');
});
test('Typhoon text chat rejects tool calls; emits actual completion once',async()=>{
 const {runtime}=fixture();let output='';
 const result=await runtime.chat(settings,{model:id,messages:[{role:'user',content:'hello'}],onToken:t=>output+=t});
 assert.equal(output,result);
 await assert.rejects(runtime.chat(settings,{model:id,messages:[{role:'user',content:'x'}],tools:[{}]}),/tool/i);
});
test('Typhoon abort after admission cancels only exact accepted turn',async()=>{
 const calls=[],ctl=new AbortController(),jid='a'.repeat(32);
 const runtime=createTyphoonRuntime({pollMs:1,fetchImpl:async(url,o)=>{
  const p=new URL(url).pathname;calls.push(p);
  if(p==='/api/turns'){ctl.abort(Error('stop'));return reply({id:jid,status:'queued'},202);}
  if(p.endsWith('/cancel'))return reply({id:jid,status:'cancelled'});
  throw Error('unexpected request');
 }});
 await assert.rejects(runtime.transcribe(settings,Buffer.alloc(12800),ctl.signal),/stop/i);
 assert.ok(calls.includes('/api/turns/'+jid+'/cancel'));
});
