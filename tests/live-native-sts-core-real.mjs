import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const endpoint=process.argv[2],wavFile=process.argv[3];assert.ok(endpoint&&wavFile);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-native-real-')), events=[];let seen;
const backend={base:'mock://supervisor',models:async()=>['talk','analyze','work'].map(id=>({id,name:id})),async chat(options){if(options.messages[0]?.content.includes('Nori Role Understanding')){seen=JSON.parse(options.messages[1].content).events;return JSON.stringify({summary:'Arithmetic question',work:[]});}throw Error('Ordinary conversation generation was not expected');}};
const app=createApp({dataDir:dir,enableScopedSessions:true,enableAutomaticMemory:false,modelBackend:backend});
let receiver,lease,base;
try{
 await listenFetchSafe(app.server);base='http://127.0.0.1:'+app.server.address().port;const api=(url,method='GET',body)=>fetch(base+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),v='/api/live-voice';
 const catalog=await(await api(v+'/native-models?endpoint='+encodeURIComponent(endpoint))).json();assert.equal(catalog.available,true,JSON.stringify(catalog));const model=catalog.models[0];
 const {group}=await(await api('/api/groups','POST',{name:'Real STS QA'})).json(),gid=group.id,sid=group.rootSessionId;
 app.store.updateSession(gid,sid,{model:'talk'});app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode:'split_all',understanding:'analyze',working:'work'}});
 assert.equal((await api(v+'/settings','PUT',{mode:'sts',enabled:true,stsEndpoint:endpoint,stsModel:model.id,language:'en',silenceSeconds:2})).status,200);
 const start=await api(v+'/start','POST',{gid,sid});assert.equal(start.status,200);lease=(await start.json()).id;
 receiver=new AbortController();const read=await fetch(base+v+'/'+lease+'/events',{signal:receiver.signal});assert.equal(read.status,200);
 const drain=(async()=>{let buf='';const reader=read.body.getReader(),decoder=new TextDecoder();try{for(;;){const {value,done}=await reader.read();if(done)break;buf+=decoder.decode(value,{stream:true});let at;while((at=buf.indexOf('\n\n'))>=0){const e=buf.slice(0,at);buf=buf.slice(at+2);if(e.startsWith('data: '))events.push(JSON.parse(e.slice(6)));}}}catch(e){if(!receiver.signal.aborted)throw e;}})();
 const b=await fs.readFile(wavFile);let off=12,pcm,rate;while(off+8<=b.length){const id=b.toString('ascii',off,off+4),n=b.readUInt32LE(off+4);if(id==='fmt '){assert.equal(b.readUInt16LE(off+10),1);rate=b.readUInt32LE(off+12);assert.equal(b.readUInt16LE(off+22),16);}if(id==='data')pcm=b.subarray(off+8,off+8+n);off+=8+n+(n%2);}assert.equal(rate,16000);
 let seq=0;const frame=async p=>{const response=await api(v+'/'+lease+'/frame','POST',{seq:seq++,pcm:p.toString('base64')});assert.equal(response.status,200,await response.clone().text());const ack=await response.json();assert.equal(ack.final,undefined);};
 for(let i=0;i<pcm.length;i+=6400)await frame(pcm.subarray(i,i+6400));for(let i=0;i<10;i++)await frame(Buffer.alloc(6400));
 const began=Date.now();while(!events.some(e=>e.type==='native-committed'||e.type==='error')&&Date.now()-began<40000)await new Promise(r=>setTimeout(r,100));
 const messages=app.store.messages(gid,sid,50);console.log('REAL_STS_CORE_OBSERVED',JSON.stringify({events:events.map(e=>e.type),messages:messages.map(m=>({role:m.role,content:m.content})),error:events.find(e=>e.type==='error')}));
 assert.ok(events.some(e=>e.type==='native-committed'));assert.equal(messages.filter(m=>m.role==='user').length,1);assert.equal(messages.filter(m=>m.role==='assistant').length,1);assert.match(messages[0].content,/two|2/i);assert.match(messages[1].content,/five|5/i);
 for(let i=0;i<100&&!seen;i++)await new Promise(r=>setTimeout(r,20));assert.ok(seen?.some(e=>e.content===messages[0].content)&&seen?.some(e=>e.content===messages[1].content));
 const audioBytes=events.filter(e=>e.type==='chunk').reduce((n,e)=>n+Buffer.from(e.pcm,'base64').length,0);assert.ok(audioBytes>1000);assert.equal(events.filter(e=>e.type==='start').length,1);
 await api(v+'/'+lease+'/stop','POST',{});receiver.abort();await drain;console.log('REAL_STS_CORE_PASS',JSON.stringify({model:model.label,audioBytes,elapsedMs:Date.now()-began,supervisorSawBoth:true}));
}finally{receiver?.abort();if(lease&&base)await fetch(base+'/api/live-voice/'+lease+'/stop',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).catch(()=>{});if(app.server.listening)await new Promise(r=>app.server.close(r));await fs.rm(dir,{recursive:true,force:true});}
