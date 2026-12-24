import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {createChatAttachments} from '../src/core/chat-attachments.js';
import {createStore} from '../src/core/storage.js';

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
 assert.deepEqual((await fetch(f.url+'/attachments').then(r=>r.json())).attachments,[attachment]);
 const attachmentUrl=f.url+'/attachments/'+attachment.id;
 assert.equal(attachment.sessionId,f.s.id);
 assert.equal(attachment.size,Buffer.byteLength('Notes ไทย'));
 assert.equal((await fetch(other+'/attachments/'+attachment.id+'/download')).status,404);
 const stagedUpload=await upload(f.url,'unsent.txt','not submitted');
 assert.equal(stagedUpload.status,201);
 const stagedAttachment=(await stagedUpload.json()).attachment;
 const secondUpload=await upload(other,'preserved.txt','second session');
 assert.equal(secondUpload.status,201);
 const secondAttachment=(await secondUpload.json()).attachment;
 const crossSessionUpload=await upload(f.url,'cross-session.txt','referenced from another Session');
 assert.equal(crossSessionUpload.status,201);
 const crossSessionAttachment=(await crossSessionUpload.json()).attachment;
 const secondMessages=path.join(f.dir,'SessionGroups',f.g.id,'Sessions',second.id,'messages.jsonl');
 fs.appendFileSync(secondMessages,JSON.stringify({role:'user',content:'Reference from surviving Session',attachments:[crossSessionAttachment]})+'\n');
 const groupDir=path.join(f.dir,'Attachments',fs.readdirSync(path.join(f.dir,'Attachments')).find(name=>name.endsWith('--'+f.g.id)));
 const outputDir=path.join(groupDir,f.s.id,'Output',uuid());
 fs.mkdirSync(outputDir,{recursive:true});
 fs.writeFileSync(path.join(outputDir,'generated.txt'),'generated output');
 const activeOutputs=(await fetch(f.gurl+'/outputs').then(r=>r.json())).outputs;
 assert.equal(activeOutputs.length,1,'the Group output API lists files owned by live Sessions');
 assert.equal(activeOutputs[0].archived,false);
 assert.equal(await (await fetch(new URL(activeOutputs[0].downloadUrl,f.gurl))).text(),'generated output');
 assert.deepEqual((await fetch(other+'/attachments').then(r=>r.json())).attachments,[secondAttachment]);
 const reading=await fetch(attachmentUrl+'/view').then(r=>r.json());
 assert.equal(reading.text,'Notes ไทย');
 const requestId=uuid();
 const response=await post(f.url+'/chat',{requestId,content:'',attachmentIds:[attachment.id],useTools:false});
 assert.match(await response.text(),/event: done/);
 const saved=f.app.store.messages(f.g.id,f.s.id);
 assert.deepEqual(saved[0].attachments,[attachment]);
 assert.deepEqual((await fetch(f.url+'/attachments').then(r=>r.json())).attachments,[stagedAttachment],
  'saved-message attachments are excluded while unsent drafts remain staged');
 const replay=await post(f.url+'/chat',{requestId,content:'',attachmentIds:[attachment.id],useTools:false});
 assert.equal((await replay.json()).replayed,true);
 assert.equal((await post(f.url+'/chat',{requestId,content:'',attachmentIds:[uuid()],useTools:false})).status,409);
 assert.equal((await fetch(attachmentUrl,{method:'DELETE'})).status,409);

 assert.ok(fs.existsSync(path.join(groupDir,f.s.id,attachment.id,'original')));
 const deleteSession=f.app.store.deleteSession;
 f.app.store.deleteSession=()=>{throw Object.assign(new Error('injected Session deletion failure'),{status:500});};
 assert.equal((await post(f.url,{permanent:true,confirmTitle:f.s.title},'DELETE')).status,500);
 f.app.store.deleteSession=deleteSession;
 assert.ok(fs.existsSync(path.join(groupDir,f.s.id,attachment.id,'original')),
  'failed deletion rolls saved-message attachments back into the live Session');
 assert.ok(fs.existsSync(path.join(groupDir,f.s.id,stagedAttachment.id,'original')),
  'failed deletion restores staged files too');
 assert.ok(fs.existsSync(path.join(outputDir,'generated.txt')),
  'failed deletion restores generated outputs');
 assert.equal(fs.existsSync(path.join(groupDir,'Archive','Attachments',attachment.id)),false);
 assert.equal((await post(f.url,{permanent:true,confirmTitle:f.s.title},'DELETE')).status,200);
 assert.equal(fs.existsSync(path.join(groupDir,f.s.id)),false);
 assert.ok(fs.existsSync(path.join(groupDir,second.id)));
 assert.equal((await fetch(attachmentUrl+'/view')).status,200,
  'attachment metadata remains accessible through the original reference');
 assert.equal((await fetch(attachmentUrl+'/download')).status,200,
  'saved-message attachments remain accessible after their Session is deleted');
 assert.ok(fs.existsSync(path.join(groupDir,'Archive','Attachments',attachment.id)));
 assert.ok(fs.existsSync(path.join(groupDir,'Archive','Attachments',crossSessionAttachment.id)),
  'an attachment referenced only by another surviving Session is retained');
 const archived=(await fetch(f.gurl+'/attachments').then(r=>r.json())).attachments;
 assert.deepEqual(new Set(archived.map(item=>item.id)),new Set([attachment.id,crossSessionAttachment.id]),
  'the Group archive API lists retained attachments and excludes staged uploads');
 const archivedLink=archived.find(item=>item.id===attachment.id);
 assert.equal((await fetch(new URL(archivedLink.downloadUrl,f.gurl))).status,200,
  'the Group archive listing provides a usable download URL after Session deletion');
 assert.equal((await fetch(f.url+'/attachments/'+crossSessionAttachment.id+'/download')).status,200,
  'cross-Session references remain accessible after the original owner Session is deleted');
 assert.equal(fs.existsSync(path.join(groupDir,'Archive','Attachments',stagedAttachment.id)),false,
  'unsubmitted staged attachments are deleted with their Session');
 assert.ok(fs.existsSync(path.join(groupDir,'Archive','Output',f.s.id,path.basename(outputDir),'generated.txt')),
  'generated outputs remain Group-owned and are retained after Session deletion');
 const outputs=(await fetch(f.gurl+'/outputs').then(r=>r.json())).outputs;
 assert.equal(outputs.length,1,'the Group output API lists generated files after Session deletion');
 assert.equal(outputs[0].sessionId,f.s.id);
 assert.equal(outputs[0].archived,true);
 assert.equal(outputs[0].name,'generated.txt');
 const outputDownload=await fetch(new URL(outputs[0].downloadUrl,f.gurl));
 assert.equal(outputDownload.status,200,'archived Group output has a working download URL');
 assert.equal(await outputDownload.text(),'generated output');
 assert.notEqual((await fetch(f.gurl+'/outputs/'+f.s.id+'/download?path='+encodeURIComponent('../SessionGroups/'+f.g.id+'/group.json'))).status,200,
  'Group output download rejects traversal outside the archived Output directory');
 assert.equal((await fetch(f.url+'/attachments/'+stagedAttachment.id+'/download')).status,404);
 assert.equal((await post(f.gurl,{permanent:true,confirmName:f.g.name},'DELETE')).status,200);
 assert.equal(fs.existsSync(groupDir),false,
  'SessionGroup deletion removes active Sessions, archived attachments, staged files, and generated outputs');
});

test('Group Output listing and downloads reject file, directory, and Archive-parent symlinks',async t=>{
 const f=await fixture(t,async()=> 'Unused');
 await upload(f.url,'seed.txt','seed');
 const base=path.join(f.dir,'Attachments',fs.readdirSync(path.join(f.dir,'Attachments')).find(name=>name.endsWith('--'+f.g.id)),f.s.id,'Output');
 const ticket=path.join(base,uuid());
 fs.mkdirSync(ticket,{recursive:true});
 fs.writeFileSync(path.join(ticket,'safe.txt'),'safe output');
 const outside=path.join(f.dir,'outside');
 fs.mkdirSync(outside);
 fs.writeFileSync(path.join(outside,'secret.txt'),'outside secret');
 const fileLink=path.join(ticket,'linked-secret.txt');
 try{fs.symlinkSync(path.join(outside,'secret.txt'),fileLink,'file');}
 catch(error){
  if(['EPERM','EACCES','ENOTSUP','ENOSYS','UNKNOWN'].includes(error.code)){t.skip('Host does not permit creating symlinks');return;}
  throw error;
 }
 const directoryLink=path.join(ticket,'linked-directory');
 try{fs.symlinkSync(outside,directoryLink,'junction');}
 catch(error){
  if(['EPERM','EACCES','ENOTSUP','ENOSYS','UNKNOWN'].includes(error.code)){t.skip('Host does not permit creating directory symlinks');return;}
  throw error;
 }
 const listed=await fetch(f.gurl+'/outputs').then(response=>response.json());
 assert.deepEqual(listed.outputs.map(item=>item.path),[path.relative(base,path.join(ticket,'safe.txt')).split(path.sep).join('/')],
  'listing includes only regular files physically inside the Output tree');
 const download=(relative)=>f.gurl+'/outputs/'+f.s.id+'/download?path='+encodeURIComponent(relative);
 assert.equal((await fetch(download(path.relative(base,fileLink).split(path.sep).join('/')))).status,403,
  'direct file symlink downloads are rejected');
 assert.equal((await fetch(download(path.relative(base,path.join(directoryLink,'secret.txt')).split(path.sep).join('/')))).status,403,
  'directory symlink traversal is rejected');
 assert.equal((await fetch(download('../outside/secret.txt'))).status,400,
  'parent traversal is rejected before filesystem access');
 const safeRelative=path.relative(base,path.join(ticket,'safe.txt')).split(path.sep).join('/');
 assert.equal(await (await fetch(download(safeRelative))).text(),'safe output',
  'a regular file remains downloadable after malicious entries are present');
 // Deterministically replace the validated path immediately before open().
 // The response must not contain bytes from the replacement file.
 const safeFile=path.join(ticket,'safe.txt'),backupFile=path.join(ticket,'safe.original');
 const originalOpen=fsp.open;
 let swapped=false;
 fsp.open=async function(target,...args){
  if(!swapped&&path.resolve(String(target))===path.resolve(safeFile)){
   swapped=true;fs.renameSync(safeFile,backupFile);fs.writeFileSync(safeFile,'replacement secret');
  }
  return originalOpen.call(this,target,...args);
 };
 try{
  const raced=await fetch(download(safeRelative));
  assert.ok(swapped,'the test replaced the path between validation and open');
  assert.equal(raced.status,403,'a replacement file is rejected after the opened handle identity check');
  assert.doesNotMatch(await raced.text(),/replacement secret/,'replacement file bytes are never streamed');
 }finally{
  fsp.open=originalOpen;
  if(fs.existsSync(safeFile))fs.unlinkSync(safeFile);
  if(fs.existsSync(backupFile))fs.renameSync(backupFile,safeFile);
 }
 assert.equal(await (await fetch(download(safeRelative))).text(),'safe output',
  'the original file remains downloadable after the race test restores it');
 const groupRoot=path.resolve(base,'..','..'),archivedSessionId=uuid();
 fs.mkdirSync(path.join(outside,'Output',archivedSessionId),{recursive:true});
 fs.writeFileSync(path.join(outside,'Output',archivedSessionId,'secret.txt'),'outside archive secret');
 try{fs.symlinkSync(outside,path.join(groupRoot,'Archive'),'junction');}
 catch(error){
  if(['EPERM','EACCES','ENOTSUP','ENOSYS','UNKNOWN'].includes(error.code)){t.skip('Host does not permit Archive directory junction creation');return;}
  throw error;
 }
 assert.equal((await fetch(f.gurl+'/outputs')).status,403,
  'a Group Archive root junction is rejected during listing');
 assert.equal((await fetch(f.gurl+'/outputs/'+archivedSessionId+'/download?path=secret.txt')).status,403,
  'a Group Archive root junction is rejected during archived download');
 const deletion=await post(f.url,{permanent:true,confirmTitle:f.s.title},'DELETE');
 assert.equal(deletion.status,403,'Session deletion fails closed before moving data when its Archive parent is a junction');
 assert.ok(fs.existsSync(path.join(groupRoot,f.s.id)),'failed archive preflight leaves the live Session intact');
});

test('Group Output download remains bound to its opened Windows file handle after path replacement',async t=>{
 const f=await fixture(t,async()=> 'Unused');
 await upload(f.url,'seed.txt','seed');
 const groupRoot=path.join(f.dir,'Attachments',fs.readdirSync(path.join(f.dir,'Attachments')).find(name=>name.endsWith('--'+f.g.id)));
 const outputRoot=path.join(groupRoot,f.s.id,'Output'),ticket=path.join(outputRoot,uuid());
 fs.mkdirSync(ticket,{recursive:true});
 const file=path.join(ticket,'stable.txt'),backup=path.join(ticket,'opened-original.txt');
 fs.writeFileSync(file,'original handle bytes');
 const originalOpen=fsp.open;
 let swapped=false;
 fsp.open=async function(target,...args){
  const handle=await originalOpen.call(this,target,...args);
  if(path.resolve(String(target))!==path.resolve(file))return handle;
  const createReadStream=handle.createReadStream.bind(handle);
  handle.createReadStream=(...streamArgs)=>{
   // Windows permits rename while this read handle remains open. Replace the
   // pathname only after readOutput has completed all path/handle checks.
   fs.renameSync(file,backup);
   fs.writeFileSync(file,'replacement secret bytes');
   swapped=true;
   return createReadStream(...streamArgs);
  };
  return handle;
 };
 try{
  const relative=path.relative(outputRoot,file).split(path.sep).join('/');
  const response=await fetch(f.gurl+'/outputs/'+f.s.id+'/download?path='+encodeURIComponent(relative));
  assert.ok(swapped,'the pathname was replaced after validation and after opening the file handle');
  assert.equal(response.status,200);
  assert.equal(await response.text(),'original handle bytes',
   'the response streams from the validated open handle, not the replacement pathname');
 }finally{
  fsp.open=originalOpen;
  if(fs.existsSync(file))fs.unlinkSync(file);
  if(fs.existsSync(backup))fs.renameSync(backup,file);
 }
});

test('Interrupted Session deletion recovers or finalizes Group-owned archives after restart',async t=>{
 const f=await fixture(t,async()=> 'Saved');
 const root=path.join(f.dir,'Attachments');
 let groupDir;
 const simulateInterruptedDelete=(sid,attachment,ownerDeleted)=>{
  const sessionDir=path.join(groupDir,sid),trash=path.join(root,'.deleting-'+uuid()),payload=path.join(trash,'files');
  const manifest={gid:f.g.id,sid,relative:path.relative(root,sessionDir),preserveIds:[attachment.id],preserveOutput:false};
  fs.mkdirSync(trash);
  fs.writeFileSync(path.join(trash,'owner.json'),JSON.stringify(manifest));
  fs.cpSync(sessionDir,payload,{recursive:true});
  fs.rmSync(sessionDir,{recursive:true,force:true});
  const archive=path.join(groupDir,'Archive','Attachments',attachment.id);
  fs.mkdirSync(path.dirname(archive),{recursive:true});
  fs.renameSync(path.join(payload,attachment.id),archive);
  if(ownerDeleted)f.app.store.deleteSession(f.g.id,sid);
  return {trash,payload,archive,sessionDir};
 };
 const first=await upload(f.url,'recover.txt','recover after restart');
 const firstAttachment=(await first.json()).attachment;
 groupDir=path.join(root,fs.readdirSync(root).find(name=>name.endsWith('--'+f.g.id)));
 const rollback=simulateInterruptedDelete(f.s.id,firstAttachment,false);
 createChatAttachments({store:createStore(f.dir),runtimeDir:f.dir}).cleanup();
 assert.ok(fs.existsSync(rollback.sessionDir), 'a still-existing Session is restored from its tombstone');
 assert.ok(fs.existsSync(path.join(rollback.sessionDir,firstAttachment.id,'original')),
  'archived sent attachments are restored when the Session deletion did not commit');
 assert.equal(fs.existsSync(rollback.trash),false,'successfully recovered tombstones are removed');
 const second=f.app.store.createSession(f.g.id,'Deleted during interruption','model');
 const secondUrl=f.gurl+'/sessions/'+second.id;
 const secondUpload=await upload(secondUrl,'finalize.txt','finalize after restart');
 const secondAttachment=(await secondUpload.json()).attachment;
 const finalized=simulateInterruptedDelete(second.id,secondAttachment,true);
 createChatAttachments({store:createStore(f.dir),runtimeDir:f.dir}).cleanup();
 assert.equal(fs.existsSync(finalized.sessionDir),false,'a deleted Session is not recreated during recovery');
 assert.ok(fs.existsSync(finalized.archive), 'a deleted Session finalizes sent attachments into the Group archive');
 assert.equal(fs.existsSync(finalized.trash),false,'finalized tombstones are removed');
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
 assert.deepEqual((await fetch(f.url+'/attachments').then(r=>r.json())).attachments,[],
  'a rejected upload must not appear as a staged draft');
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
