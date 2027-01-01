import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<100;i++){if(fn())return;await delay(20);}throw Error('Timed out waiting for speech job');}
test('real Core persistence triggers headless auto Read Aloud; manual only with live targeted stream',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-read-aloud-http-')),calls=[];
 const provider={describe:async()=>({id:'localpython',runtimeReady:true,models:[{id:'fake@1.0.0',label:'Fake audio fixture',available:true,voices:[{id:'test',label:'Test'}]}]}),async *synthesizeChunks({textSegments}){calls.push(textSegments.join(' '));yield {sampleRate:24000,pcm:Buffer.alloc(8,7)};},close:async()=>{}};
 const app=createApp({dataDir:dir,modelBackend:{base:'mock://tts',models:async()=>[]},readAloudProvider:provider,enableAutomaticMemory:false});
 const clientAbort=new AbortController();try{await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const post=(url,method,body)=>fetch(base+url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const group=app.store.createGroup('Speech'),session=app.store.createSession(group.id,'Main');
 const settings=await post('/api/read-aloud/settings','PUT',{enabled:true,autoRead:true,provider:'localpython',model:'fake@1.0.0',voice:'test'});assert.equal(settings.status,200);
 app.store.addMessage(group.id,session.id,'user','Never spoken');
 app.store.addMessage(group.id,session.id,'assistant','Headless automatic speech',{status:'complete'});
 await wait(()=>calls.length===1);assert.deepEqual(calls,['Headless automatic speech']);
 const manual=app.store.addMessage(group.id,session.id,'assistant','Later manual speech',{status:'interrupted'});
 await post('/api/read-aloud/settings','PUT',{autoRead:false});app.store.addMessage(group.id,session.id,'assistant','Not auto spoken',{status:'complete'});await delay(100);assert.equal(calls.length,1);
 const stream=await fetch(base+'/api/read-aloud/events?clientId=browser-test',{signal:clientAbort.signal});assert.equal(stream.status,200);const reader=stream.body.getReader(),decoder=new TextDecoder();
 const response=await post('/api/read-aloud/read','POST',{gid:group.id,sid:session.id,messageId:manual.id,clientId:'browser-test'});assert.equal(response.status,200);
 let buf='',data;for(let i=0;i<12;i++){const {value,done}=await reader.read();if(done)break;buf+=decoder.decode(value,{stream:true});if(buf.includes('"type":"end"'))break;}
 assert.match(buf,/"type":"start"/);assert.match(buf,/"type":"chunk"/);assert.match(buf,/"pcm":"BwcHBwcHBwc="/);assert.match(buf,/"type":"end"/);assert.equal(calls.length,2);assert.equal(calls[1],'Later manual speech');assert.doesNotMatch(buf,/Headless automatic speech/);
 clientAbort.abort();try{await reader.cancel();}catch{}
 }finally{clientAbort.abort();await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});
