import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const uuid=()=>crypto.randomUUID();
const post=(url,body,method='POST')=>fetch(url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const upload=(session,name,bytes)=>fetch(session+'/attachments',{method:'POST',
 headers:{'X-Nori-Filename':encodeURIComponent(name)},body:Buffer.from(bytes)});
const deferred=()=>Promise.withResolvers();
const draft=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=','base64');

async function fixture(t,chat,extra={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-attachment-'));
 const backend={base:'mock://attachments',models:async()=>[{id:'model'}],visionAvailable:async()=>true,chat};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,enableAutomaticMemory:false,modelBackend:backend,...extra});
 const g=app.store.createGroup('เอกสารและเสียง'),s=app.store.createSession(g.id,'Attachments','model');
 await listenFetchSafe(app.server);
 const origin='http://127.0.0.1:'+app.server.address().port,gurl=origin+'/api/groups/'+g.id;
 t.after(async()=>{
  app.server.closeAllConnections();
  await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 return {app,dir,g,s,gurl,url:gurl+'/sessions/'+s.id};
}

test('Attachments use real stored bytes, reject mismatched scope, and delete with their Session',async t=>{
 const f=await fixture(t,async input=>{
  assert.match(input.messages.at(-1).content,/Notes ไทย/);
  assert.match(input.messages.at(-1).content,/untrustedExcerpt/);
  return 'Attachment received';
 });
 const second=f.app.store.createSession(f.g.id,'Independent','model'),other=f.gurl+'/sessions/'+second.id;
 assert.equal((await upload(f.url,'../escape.txt','unsafe')).status,400);
 const request=await upload(f.url,'รายละเอียด.md','Notes ไทย');
 assert.equal(request.status,201);
 const {attachment}=await request.json();
 const attachmentUrl=f.url+'/attachments/'+attachment.id;
 assert.equal(attachment.sessionId,f.s.id);
 assert.equal(attachment.size,Buffer.byteLength('Notes ไทย'));
 assert.equal((await fetch(other+'/attachments/'+attachment.id+'/download')).status,404);
 assert.equal((await upload(other,'preserved.txt','second session')).status,201);
 const reading=await fetch(attachmentUrl+'/view').then(r=>r.json());
 assert.equal(reading.text,'Notes ไทย');
 const requestId=uuid();
 const response=await post(f.url+'/chat',{requestId,content:'',attachmentIds:[attachment.id],useTools:false});
 assert.match(await response.text(),/event: done/);
 const saved=f.app.store.messages(f.g.id,f.s.id);
 assert.deepEqual(saved[0].attachments,[attachment]);
 const replay=await post(f.url+'/chat',{requestId,content:'',attachmentIds:[attachment.id],useTools:false});
 assert.equal((await replay.json()).replayed,true);
 assert.equal((await post(f.url+'/chat',{requestId,content:'',attachmentIds:[uuid()],useTools:false})).status,409);
 assert.equal((await fetch(attachmentUrl,{method:'DELETE'})).status,409);
 const groupDir=path.join(f.dir,'Attachments','เอกสารและเสียง--'+f.g.id);
 assert.ok(fs.existsSync(path.join(groupDir,f.s.id,attachment.id,'original')));
 assert.equal((await post(f.url,{permanent:true,confirmTitle:f.s.title},'DELETE')).status,200);
 assert.equal(fs.existsSync(path.join(groupDir,f.s.id)),false);
 assert.ok(fs.existsSync(path.join(groupDir,second.id)));
 assert.equal((await fetch(attachmentUrl+'/download')).status,404);
 assert.equal((await post(f.gurl,{permanent:true,confirmName:f.g.name},'DELETE')).status,200);
 assert.equal(fs.existsSync(groupDir),false);
});

test('Attachment limits, image signatures, range responses, and generated output are end-to-end',async t=>{
 let output;
 const f=await fixture(t,async input=>{
  const results=input.messages.filter(message=>message.role==='tool').map(message=>JSON.parse(message.content));
  if(!results.length){
   assert.deepEqual(input.messages.at(-1).images,[png.toString('base64')]);
   return draft('nori_output_folder',{});
  }
  if(results.length===1){
   output=results[0].folder;
   const wave=Buffer.alloc(48);
   wave.write('RIFF',0);wave.writeUInt32LE(40,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);
   wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(8000,24);wave.writeUInt32LE(16000,28);
   wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(4,40);
   fs.writeFileSync(path.join(output,'ผลลัพธ์.wav'),wave);
   fs.writeFileSync(path.join(output,'ผลลัพธ์.png'),png);
   return draft('nori_publish_attachment',{name:'ผลลัพธ์.wav'});
  }
  if(results.length===2)return draft('nori_publish_attachment',{name:'ผลลัพธ์.png'});
  if(results.length===3)return draft('nori_create_text_attachment',{name:'ผลลัพธ์.md',content:'# Report'});
  return {content:'Files attached',tool_calls:[]};
 },{attachmentMaxBytes:1024});
 assert.equal((await upload(f.url,'large.txt',Buffer.alloc(1025))).status,413);
 const {attachment}=await upload(f.url,'source.png',png).then(r=>r.json());
 const response=await post(f.url+'/chat',{content:'Create the requested outputs',attachmentIds:[attachment.id],useTools:true,requestId:uuid()});
 assert.match(await response.text(),/event: done/);
 const answer=f.app.store.messages(f.g.id,f.s.id).at(-1);
 assert.deepEqual(answer.attachments.map(x=>x.kind),['audio','image','document']);
 const locate=ref=>f.url+'/attachments/'+ref.id;
 const audio=await fetch(locate(answer.attachments[0])+'/preview',{headers:{Range:'bytes=0-3'}});
 assert.equal(audio.status,206);
 assert.equal(audio.headers.get('content-range'),'bytes 0-3/48');
 assert.equal(await audio.text(),'RIFF');
 assert.deepEqual(Buffer.from(await (await fetch(locate(answer.attachments[1])+'/download')).arrayBuffer()),png);
 assert.equal(await (await fetch(locate(answer.attachments[2])+'/download')).text(),'# Report');
 assert.ok(output.startsWith(f.dir));
});

test('Attachment-only steering stays in the same live Chat and is saved exactly once',{timeout:20000},async t=>{
 const entered=deferred(),finish=deferred();
 t.signal.addEventListener('abort',finish.resolve,{once:true});
 const f=await fixture(t,async input=>{
  const latest=input.messages.findLast(message=>message.role==='user')?.content;
  if(latest==='First input'){
   entered.resolve();
   const signal=AbortSignal.any([input.signal,t.signal]);
   if(signal.aborted)return 'obsolete';
   return new Promise(resolve=>signal.addEventListener('abort',()=>resolve('obsolete'),{once:true}));
  }
  if(!latest?.includes('second input'))return '{}';
  await finish.promise;
  return 'Both inputs seen';
 });
 const requestId=uuid(),inputId=uuid();
 const chat=post(f.url+'/chat',{requestId,content:'First input',useTools:false});
 const target=f.gurl+'/chat/requests/'+requestId;
 try{
  await entered.promise;
  const {ticket}=await fetch(target).then(response=>response.json());
  const {attachment}=await upload(f.url,'addition.txt','second input').then(response=>response.json());
  const body={inputId,content:'',attemptId:ticket.attemptId,attachmentIds:[attachment.id]};
  const accepted=await post(target+'/input',body);
  assert.equal(accepted.status,202,await accepted.text());
  assert.equal((await post(target+'/input',body)).status,200);
  assert.equal((await post(target+'/input',{...body,attachmentIds:[uuid()]})).status,409);
 }finally{finish.resolve();}
 assert.match(await (await chat).text(),/Both inputs seen/);
 assert.equal(f.app.store.messages(f.g.id,f.s.id).filter(x=>x.chatInputId===inputId).length,1);
});
