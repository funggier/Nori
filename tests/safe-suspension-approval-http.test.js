import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});

test('evidenceRequired action intent does not bypass pending Ask approval; suspension blocks mutation dispatch', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-approval-'));
 const phases=[];
 let invocations=0;
 const analysis={interpretation:'Understand the request',goal:'Perform one authorized mutation',context:'Approval is required',uncertainty:'The operation has not been approved',approach:'Request the operation and wait for the independent Ask approval gate',continuation:false,evidenceRequired:true,workIntent:'new'};
 const backend={
  base:'mock://safe-suspension-approval',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'Suspended before approval; mutation was not dispatched',nextSteps:['Resume after a new explicit user request'],userQuotes:[]});
   }
   phases.push('action');
   const count=options.messages.filter(message=>message.role==='tool').length;
   if(count===0)return tool('nori_find_plugins',{query:'LocalComputer'});
   if(count===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
   if(count===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'slow_write'});
   return tool('nori_use_tool',{pluginId:'LocalComputer',name:'slow_write',arguments:{value:'fixture'}});
  }
 };
 const adapter={
  async listLocalComputerTools(){return [{name:'slow_write',description:'Fixture mutation requiring Ask approval',inputSchema:{type:'object',properties:{value:{type:'string'}},required:['value']},metadata:{family:'filesystem',safety:'filesystem-write'}}];},
  async invokeLocalComputer(){invocations++;return {content:[{type:'text',text:'Must never be dispatched'}]};}
 };
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension approval fixture');
 const session=app.store.createSession(group.id,'First','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','ask',1,true);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID(),attemptId=null;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Perform the fixture operation',model:'mock',useTools:true});
 try{
  let pending=null;
  for(let i=0;i<100;i++){
   pending=(await (await fetch(sessionRoute+'/chat/pending')).json()).pending;
   if(pending)break;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(pending,'The model proposal must reach the real pending-approval wait');
  assert.equal(pending.toolName,'slow_write');
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'pause',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  const output=await response.text();
  assert.match(output,/event: suspension_state/);
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output,/event: paused/);
  assert.equal(invocations,0,'The pending mutation must never be dispatched');
  assert.equal((await (await fetch(sessionRoute+'/chat/pending')).json()).pending,null);
  const after=await (await fetch(ticketRoute)).json();
  assert.equal(after.ticket.status,'paused');
  assert.equal(after.ticket.reason,'user_pause');
  assert.deepEqual(phases,['analysis','action','action','action','action']);
  const lifecycle=await app.memory.lifecycleView(group.id);
  assert.equal(lifecycle.current.phase,'paused');
  assert.ok(lifecycle.current.workCheckpoint);
  assert.equal(lifecycle.unresolved.length,0);
  assert.equal(lifecycle.recent[0].status,'blocked');
  assert.equal((await app.memory.read(group.id)).revision,0);
 }finally{
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});
