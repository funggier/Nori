// Relocated Windows Portable QA for v0.20 cursor paging and old Context windows.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const target=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(target,'Runtime','node.exe')));
const {createStore}=await import(pathToFileURL(path.join(target,'src/core/storage.js')).href);
const {createApp}=await import(pathToFileURL(path.join(target,'src/server.js')).href);
const store=createStore(path.join(target,'Data'));
const g=store.createGroup('Synthetic older Context (relocated ZIP)');
const s=store.createSession(g.id,'Long Session','mock');
const ids=[];
try{
 for(let i=0;i<805;i++)
  ids.push(store.addMessage(g.id,s.id,'user','Test long Session context #'+i+' ไทย',{
   status:'complete'}).id);
 const latest=store.messagePage(g.id,s.id,{limit:80});
 assert.deepEqual(latest.messages.map(x=>x.id),ids.slice(-80));
 assert.equal(latest.paging.hasMore,true);
 const previous=store.messagePage(g.id,s.id,{limit:80,before:latest.paging.nextCursor});
 assert.deepEqual(previous.messages.map(x=>x.id),ids.slice(-160,-80));
 const oldest=store.contextWindow(g.id,s.id,{limit:1,offset:804,roles:'user'});
 assert.equal(oldest.eligibleCount,805);
 assert.equal(oldest.messages[0].id,ids[0]);
 assert.equal(store.messageById(g.id,s.id,ids[0]).id,ids[0]);
 const app=createApp({dataDir:path.join(target,'Data'),
  pluginDir:path.join(target,'Plugins'),webDir:path.join(target,'web'),
  modelBackend:{base:'mock://portable',models:async()=>[],chat:async()=>''},
  enableAutomaticMemory:false});
 try{
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port;
  const address=base+'/api/groups/'+g.id+'/sessions/'+s.id+'/messages?limit=80';
  const response=await fetch(address);
  assert.equal(response.status,200);
  const page=await response.json();
  assert.equal(page.paging.hasMore,true);
  assert.equal(page.messages.length,80);
  const oldResponse=await fetch(address+'&before='+page.paging.nextCursor);
  assert.equal(oldResponse.status,200);
  assert.equal((await oldResponse.json()).messages[0].id,ids[645]);
  const classic=await fetch(address.replace('?limit=80','')).then(r=>r.json());
  assert.equal(classic.messages.length,200);
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
    await app[key]?.close?.();
 }
 console.log('PORTABLE_LONG_SESSION_CONTEXT_PASS '+JSON.stringify({
  version:JSON.parse(fs.readFileSync(path.join(target,'package.json'),'utf8')).version,
  relocated:target,totalMessages:805,olderOffset:804,cursorStable:true,
  bundledNode:process.version,legacyApi:true}));
}finally{
 store.deleteSession(g.id,s.id);
 store.deleteGroup(g.id);
}
