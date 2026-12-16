import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createApp} from '../src/server.js';
import {reverseMessages} from '../src/core/message-pages.js';

const make=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-long-pages-'));
const clean=dir=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});

test('Paged JSONL scans exactly bounded chunks, retains UTF-8, order and cursor across 1250 messages',()=>{
 const dir=make();try{
  const store=createStore(path.join(dir,'Data'));
  const g=store.createGroup('Long'),s=store.createSession(g.id,'Messages');
  const ids=[];
  for(let i=0;i<1250;i++){
   ids.push(store.addMessage(g.id,s.id,i%2?'assistant':'user','ภาษาไทย 测试 emoji 😁 '+i+' — '+('z'.repeat(i===44?92000:16)),{status:'complete'}).id);
  }
  const page1=store.messagePage(g.id,s.id,{limit:80});
  assert.equal(page1.messages.length,80);
  assert.equal(page1.messages[0].id,ids[1170]);
  assert.equal(page1.messages.at(-1).id,ids[1249]);
  assert.equal(page1.paging.hasMore,true);
  assert.equal(page1.paging.nextCursor,ids[1170]);
  const next=store.messagePage(g.id,s.id,{limit:80,before:page1.paging.nextCursor});
  assert.deepEqual(next.messages.map(m=>m.id),ids.slice(1090,1170));
  const append=store.addMessage(g.id,s.id,'user','newer response after initial page');
  const again=store.messagePage(g.id,s.id,{limit:80,before:page1.paging.nextCursor});
  assert.deepEqual(again.messages.map(m=>m.id),next.messages.map(m=>m.id),
   'New Chat append must not shift cursor-based earlier pages');
  assert.equal(store.messages(g.id,s.id,2).at(-1).id,append.id);
  const ancient=store.messagePage(g.id,s.id,{limit:100,before:ids[101]});
  assert.equal(ancient.messages.length,100);
  assert.equal(ancient.messages[0].id,ids[1]);
  assert.equal(ancient.paging.hasMore,true);
  const oldest=store.messagePage(g.id,s.id,{limit:80,before:ids[1]});
  assert.deepEqual(oldest.messages.map(m=>m.id),[ids[0]]);
  assert.equal(oldest.paging.hasMore,false);
  assert.equal(oldest.paging.nextCursor,null);
  assert.throws(()=>store.messagePage(g.id,s.id,{before:'11111111-1111-4111-8111-111111111111'}),/cursor no longer exists/);
  assert.throws(()=>store.messagePage(g.id,s.id,{limit:999}),/Page limit/);
  assert.throws(()=>store.messagePage(g.id,s.id,{before:'../../private'}),/Invalid message cursor/);
  assert.equal(store.messageById(g.id,s.id,ids[44]).content.includes('😁 44'),true);
  assert.equal([...reverseMessages(path.join(dir,'Data','SessionGroups',g.id,'Sessions',s.id,'messages.jsonl'))].length,1251);
 }finally{clean(dir)}
});

test('Context window can choose exact older user/assistant messages beyond 500 and reports all eligible',()=>{
 const dir=make();try{
  const store=createStore(path.join(dir,'Data')),g=store.createGroup('Context'),s=store.createSession(g.id,'Deep');
  const ids=[];
  for(let i=0;i<880;i++){
   ids.push(store.addMessage(g.id,s.id,i%2?'assistant':'user','Message #'+i+' ไทย',{
     status:i%2===1&&i%11===1?'interrupted':'complete',model:'mock'
   }).id);
  }
  const users=store.contextWindow(g.id,s.id,{limit:4,offset:450,roles:'user'});
  assert.equal(users.eligibleCount,440);
  assert.equal(users.messages.length,0);
  const earlier=store.contextWindow(g.id,s.id,{limit:4,offset:200,roles:'user'});
  assert.equal(earlier.eligibleCount,440);
  assert.deepEqual(earlier.messages.map(x=>x.content),['Message #472 ไทย','Message #474 ไทย','Message #476 ไทย','Message #478 ไทย']);
  const assistants=store.contextWindow(g.id,s.id,{limit:3,offset:20,roles:'assistant'});
  assert.ok(assistants.eligibleCount<440);
  assert.ok(assistants.messages.every(x=>x.role==='assistant'&&x.status==='complete'));
  const all=store.contextWindow(g.id,s.id,{limit:3,offset:700,roles:'both'});
  assert.equal(all.messages.length,3);
  assert.ok(all.messages.every(x=>x.content.includes('Message #')));
  assert.throws(()=>store.contextWindow(g.id,s.id,{offset:100001}),/offset/);
  assert.throws(()=>store.contextWindow(g.id,s.id,{roles:'system'}),/roles/);
 }finally{clean(dir)}
});

test('HTTP paginated Message API is backwards compatible, cursor-bound and scoped',async()=>{
 const dir=make();
 const mock={base:'mock://pages',models:async()=>[],chat:async()=>''};
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'NoPlugins'),modelBackend:mock});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 try{
  const g=app.store.createGroup('A'),other=app.store.createGroup('B');
  const s=app.store.createSession(g.id,'Chat');
  for(let i=0;i<611;i++)app.store.addMessage(g.id,s.id,'user','older '+i);
  const end='/api/groups/'+g.id+'/sessions/'+s.id+'/messages';
  const older=await fetch(base+end+'?limit=100').then(r=>r.json());
  assert.equal(older.messages.length,100);
  assert.equal(older.messages[0].content,'older 511');
  assert.equal(older.paging.hasMore,true);
  const page=await fetch(base+end+'?limit=100&before='+older.paging.nextCursor).then(r=>r.json());
  assert.equal(page.messages[0].content,'older 411');
  const legacy=await fetch(base+end).then(r=>r.json());
  assert.equal(legacy.messages.length,200);
  const invalid=await fetch(base+end+'?limit=-1');
  assert.equal(invalid.status,400);
  const alien=await fetch(base+'/api/groups/'+other.id+'/sessions/'+s.id+'/messages?limit=10');
  assert.equal(alien.status,404);
  assert.equal((await fetch(base+end+'?limit=1000')).status,400);
 }finally{
  await new Promise(done=>app.server.close(done));
  for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[x]?.close?.();
  clean(dir);
 }
});
