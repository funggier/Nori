import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const pluginDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Plugins');
const data=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-delete-'));

async function launch(dataDir,modelBackend){
 const app=createApp({enableUnderstandingLifecycle:false,dataDir,pluginDir,modelBackend});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 async function request(route,method='GET',body){
   const res=await fetch(base+route,{method,
     headers:body?{'Content-Type':'application/json'}:undefined,
     body:body?JSON.stringify(body):undefined});
   const content=res.headers.get('content-type')||'';
   return {status:res.status,data:content.includes('json')?await res.json():await res.text()};
 }
 async function close(){await new Promise(r=>app.server.close(r));await app.tools.close();await app.memory.close()}
 return {...app,request,base,close};
}
test('DELETE Session permanently deletes only that Session, and DELETE Group deletes its own SQLite without touching Global or other groups',async()=>{
 const dir=data();
 const fake={base:'mock://offline',async models(){return []},async chat(){return ''}};
 let app=await launch(path.join(dir,'Data'),fake);
 try{
   const {store,request,memory}=app;
   const group=store.createGroup('Alpha with memory');
   const another=store.createGroup('Beta preserved');
   const first=store.createSession(group.id,'The first Session');
   const second=store.createSession(group.id,'Session to delete');
   const other=store.createSession(another.id,'Beta Session');
   store.addMessage(group.id,first.id,'user','Keep Alpha messages');
   store.addMessage(group.id,second.id,'user','Delete only this conversation');
   store.appendAgentEvent(group.id,second.id,{event:'model_thinking',provider:'ollama',model:'mock',status:'partial',summary:'Provider-exposed Thinking'});
   store.addMessage(another.id,other.id,'user','Keep Beta messages');
   store.updateGlobal({expectedRevision:0,preferences:'Prefer portable apps',notes:'Keep this data'});
   await memory.note(group.id,{kind:'decision',text:'Alpha requires versioned memory',expectedRevision:0});
   await memory.note(another.id,{kind:'fact',text:'Beta independent',expectedRevision:0});
   const alphaSql=path.join(store.baseDir,'SessionGroups',group.id,'OngoingUnderstanding','understanding.sqlite');
   const betaSql=path.join(store.baseDir,'SessionGroups',another.id,'OngoingUnderstanding','understanding.sqlite');
   const deletedDir=path.join(store.baseDir,'SessionGroups',group.id,'Sessions',second.id);
   assert(fs.existsSync(alphaSql)&&fs.existsSync(betaSql));
   assert(fs.existsSync(path.join(deletedDir,'agent-events.jsonl')),'Thinking/Activity Journal must be stored inside its Session directory');
   assert.equal((await request('/api/groups/'+group.id+'/sessions/'+second.id,'DELETE',
     {confirmTitle:'Wrong title',permanent:true})).status,400);
   assert(fs.existsSync(deletedDir));
   assert.equal((await request('/api/groups/'+group.id+'/sessions/'+second.id,'DELETE',
     {confirmTitle:second.title,permanent:false})).status,400);
   const gone=await request('/api/groups/'+group.id+'/sessions/'+second.id,'DELETE',
     {confirmTitle:second.title,permanent:true});
   assert.equal(gone.status,200);assert.equal(gone.data.deleted,true);
   assert(!fs.existsSync(deletedDir),'Session directory must be physically deleted');
   assert.equal((await request('/api/groups/'+group.id+'/sessions/'+second.id)).status,404);
   assert.equal(store.messages(group.id,first.id)[0].content,'Keep Alpha messages');
   assert.equal((await memory.read(group.id)).revision,1,'Deleting a Session cannot delete/alter Group Understanding');
   assert(fs.existsSync(alphaSql),'Group SQLite remains after Session deletion');
   assert.equal(store.getGlobal().preferences,'Prefer portable apps');

   assert.equal((await request('/api/groups/'+group.id,'DELETE',
     {confirmName:'Typo',permanent:true})).status,400);
   assert.equal((await request('/api/groups/'+group.id,'DELETE',
     {confirmName:group.name,permanent:false})).status,400);
   const removed=await request('/api/groups/'+group.id,'DELETE',
     {confirmName:group.name,permanent:true});
   assert.equal(removed.status,200);assert.equal(removed.data.sessionCount,1);
   assert(!fs.existsSync(path.join(store.baseDir,'SessionGroups',group.id)));
   assert(!fs.existsSync(alphaSql),'Group SQLite must be deleted with Group');
   assert.equal((await request('/api/groups/'+group.id)).status,404);
   assert.equal((await request('/api/groups/'+group.id,'DELETE',
     {confirmName:group.name,permanent:true})).status,404);
   assert(fs.existsSync(betaSql),'Other Group SQLite must not be removed');
   assert.equal(store.messages(another.id,other.id)[0].content,'Keep Beta messages');
   assert.equal((await memory.verify(another.id)).valid,true);
   assert.equal(store.getGlobal().notes,'Keep this data');
   assert.deepEqual(store.listGroups().map(g=>g.id),[another.id]);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('DELETE is rejected for active Chat until it is stopped, including parent SessionGroup deletion',async()=>{
 const dir=data();
 const backend={
   base:'mock://slow',
   async models(){return[{id:'mock',name:'mock'}]},
   async chat({signal}){
     return new Promise((resolve,reject)=>{
       if(signal?.aborted){reject(Object.assign(new Error('aborted'),{name:'AbortError'}));return}
       signal?.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})),{once:true});
     });
   }
 };
 const app=await launch(path.join(dir,'Data'),backend);
 try{
   const group=app.store.createGroup('Active Group'),session=app.store.createSession(group.id,'Ongoing chat','mock');
   const result=await fetch(app.base+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({content:'Continue work',model:'mock',thinkMode:'off',useTools:false})
   });
   assert.equal(result.status,200);
   const s=await app.request('/api/groups/'+group.id+'/sessions/'+session.id,'DELETE',
     {confirmTitle:session.title,permanent:true});
   assert.equal(s.status,409,'cannot delete active Session while model works');
   const g=await app.request('/api/groups/'+group.id,'DELETE',
     {confirmName:group.name,permanent:true});
   assert.equal(g.status,409,'cannot delete Group with active Session');
   assert.equal(app.store.getSession(group.id,session.id).id,session.id);
   const stop=await app.request('/api/groups/'+group.id+'/sessions/'+session.id+'/chat/stop','POST',{});
   assert.equal(stop.status,200);
   await result.text();
   const removed=await app.request('/api/groups/'+group.id,'DELETE',
     {confirmName:group.name,permanent:true});
   assert.equal(removed.status,200,'after Stop resolves, deletion may proceed');
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true})}
});
