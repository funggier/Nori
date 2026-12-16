import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tool=(name,args)=>({function:{name,arguments:args}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

test('Live HTTP Chat memory writes wait for Ask approval and Allow All does not prompt',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ou-http-'));
 const modelBackend={base:'mock://provider',async models(){return[{id:'mock',name:'mock'}]},async chat({messages,returnMessage}){
   assert(returnMessage);
   const tools=messages.filter(m=>m.role==='tool');
   const user=messages.filter(m=>m.role==='user').at(-1)?.content||'';
   const note=user.includes('second')?'Another durable decision':'First durable decision';
   const steps=[
     tool('nori_find_plugins',{query:'OngoingUnderstanding'}),
     tool('nori_read_skill',{pluginId:'OngoingUnderstanding'}),
     tool('nori_read_understanding',{}),
     tool('nori_record_understanding',{kind:'decision',text:note,expectedRevision:tools.length>=3?JSON.parse(tools[2].content).revision:0})
   ];
   if(tools.length<4)return{role:'assistant',content:'',tool_calls:[steps[tools.length]]};
   return{role:'assistant',content:'Memory step complete',tool_calls:[]};
 }};
 const {server,store,tools,memory}=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(temp,'Data'),pluginDir:path.join(root,'Plugins'),modelBackend});
 let base='';
 const request=async(p,method='GET',data)=>{const res=await fetch(base+p,{method,headers:data?{'content-type':'application/json'}:undefined,body:data?JSON.stringify(data):undefined});return{status:res.status,body:await res.json()}};
 try{
   await listenFetchSafe(server);
   base='http://127.0.0.1:'+server.address().port;
   const group=store.createGroup('Persist decisions');
   store.setPluginPermission(group.id,'OngoingUnderstanding','ask',0);
   const s=store.createSession(group.id,'Chat','mock');
   const chat=content=>fetch(base+'/api/groups/'+group.id+'/sessions/'+s.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'mock',thinkMode:'off',useTools:true})}).then(async res=>({status:res.status,text:await res.text()}));
   const first=chat('remember first');
   let pending;
   for(let i=0;i<130;i++){
     const data=await request('/api/groups/'+group.id+'/sessions/'+s.id+'/chat/pending');
     if(data.body.pending){pending=data.body.pending;break}
     await sleep(10);
   }
   assert(pending,'ask permission should create pending approval');
   assert.equal(pending.plugin,'Ongoing Understanding');
   assert.equal(pending.toolName,'nori_record_understanding');
   assert.equal((await memory.read(group.id)).revision,0,'pending approval must not prematurely write SQLite');
   const approved=await request('/api/groups/'+group.id+'/sessions/'+s.id+'/chat/approve','POST',{ticketId:pending.ticketId,approved:true});
   assert.equal(approved.status,200);
   const answer=await first;
   assert.equal(answer.status,200);
   assert.match(answer.text,/event: approval_required/);
   assert.match(answer.text,/event: approval_resolved/);
   assert.match(answer.text,/event: done/);
   assert.equal((await memory.read(group.id)).revision,1);
   assert.equal((await request('/api/groups/'+group.id+'/sessions/'+s.id+'/chat/approve','POST',{ticketId:pending.ticketId,approved:true})).status,404);
   const allow=await request('/api/groups/'+group.id+'/plugins/OngoingUnderstanding/permission','PUT',
      {permission:'allow',expectedRevision:1,acknowledgedRisk:true});
   assert.equal(allow.status,200);
   const second=await chat('remember second');
   assert.equal(second.status,200);
   assert.doesNotMatch(second.text,/event: approval_required/);
   assert.equal((await memory.read(group.id)).revision,2);
   assert.deepEqual((await memory.read(group.id)).understanding.decisions,['First durable decision','Another durable decision']);
   const disabled=await request('/api/groups/'+group.id+'/plugins/OngoingUnderstanding/enable','PUT',{enabled:false,expectedRevision:2});
   assert.equal(disabled.status,200);
   const third=await chat('remember third');
   assert.doesNotMatch(third.text,/event: approval_required/);
   assert.equal((await memory.read(group.id)).revision,2);
 }finally{
   await new Promise(resolve=>server.close(resolve));await tools.close();await memory.close();
   fs.rmSync(temp,{recursive:true,force:true});
 }
});
