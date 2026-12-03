// Relocated Nori runtime QA for v0.19 long-session and deferred queue reliability.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const target=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(target,'Runtime','node.exe')));
const {createStore}=await import(pathToFileURL(path.join(target,'src/core/storage.js')).href);
const {createAutoMemory}=await import(pathToFileURL(path.join(target,'src/core/auto-profile-memory.js')).href);
const store=createStore(path.join(target,'Data'));
const group=store.createGroup('Synthetic deferred relocation');
const session=store.createSession(group.id,'Queue long transcript','mock');
let busy=true,processed=0;
const extractor={base:'mock://synthetic-queue',chat:async()=>{processed++;return JSON.stringify({items:[]})}};
const worker=createAutoMemory({store,modelBackend:extractor,isChatBusy:()=>busy});
try{
 let first=null;
 for(let i=0;i<126;i++){
  const m=store.addMessage(group.id,session.id,'user','Synthetic local preference test '+i);
  if(!first)first=m;
  assert.equal(worker.enqueue({groupId:group.id,sessionId:session.id,message:m,model:'mock'}).queued,true);
 }
 let status=worker.status(group.id);
 assert.equal(status.queued,120);
 assert.equal(status.deferred,6);
 assert.equal(status.outstanding,120);
 for(let n=0;n<550;n++)store.addMessage(group.id,session.id,'assistant','filler '+n,{status:'complete'});
 assert.equal(store.messages(group.id,session.id,500).some(x=>x.id===first.id),false);
 assert.equal(store.messageById(group.id,session.id,first.id).id,first.id);
 busy=false;worker.chatFinished();await worker.idle();
 status=worker.status(group.id);
 assert.equal(processed,126);
 assert.equal(status.deferred,0);
 assert.equal(status.outstanding,0);
 assert.equal(status.failed,0);
 assert.equal(status.done,80);
 assert.equal(status.queueOverflowCount,6);
 const autoSettings=worker.getSettings();
 assert.equal(autoSettings.enabled,true);
 console.log('PORTABLE_AUTOMEMORY_RELIABILITY_PASS '+JSON.stringify({
  version:JSON.parse(fs.readFileSync(path.join(target,'package.json'),'utf8')).version,
  relocated:target,messages:126,processed,deferredDrained:true,olderThan500Resolved:true}));
}finally{
 await worker.close();
 store.deleteSession(group.id,session.id);
 store.deleteGroup(group.id);
}
