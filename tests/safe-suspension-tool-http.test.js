import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const report=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});

test('Safe Suspension waits for an admitted tool, records its receipt and fences the next model round', {timeout:10000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-tool-'));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const phases=[];
 let executions=0,actionRounds=0;
 const analysis={interpretation:'Understand the request',goal:'Complete the requested inspection',context:'Use the current workspace',uncertainty:'Tool execution may be active',approach:'Use the authorized tool and verify its receipt',continuation:false};
 const backend={
  base:'mock://safe-suspension-tool',
  models:async()=>[{id:'mock',name:'Mock'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    phases.push('analysis');
    return JSON.stringify(analysis);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    phases.push('consolidation');
    return JSON.stringify({summary:'Suspended after the admitted tool settled',nextSteps:['Continue remaining work'],userQuotes:[]});
   }
   phases.push('action');
   actionRounds++;
   const completed=options.messages.filter(message=>message.role==='tool').length;
   if(completed===0)return tool('nori_find_plugins',{query:'LocalComputer'});
   if(completed===1)return tool('nori_read_skill',{pluginId:'LocalComputer'});
   if(completed===2)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'slow_write'});
   if(completed===3)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'slow_write',arguments:{value:'fixture'}});
   return {content:'Unexpected follow-up round',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){return [{name:'slow_write',description:'Fixture mutation that waits for an external receipt',inputSchema:{type:'object',properties:{value:{type:'string'}},required:['value']},metadata:{family:'filesystem',safety:'filesystem-write'}}];},
  async invokeLocalComputer(name,args){
   assert.equal(name,'slow_write');
   assert.deepEqual(args,{value:'fixture'});
   executions++;
   entered.resolve();
   await release.promise;
   return report({written:true,value:'fixture'});
  }
 };
 const dataDir=path.join(root,'Data');
 const app=createApp({dataDir,modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('Safe Suspension tool fixture');
 const session=app.store.createSession(group.id,'First','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const requestId=crypto.randomUUID();
 let reopened=null;
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const ticketRoute=base+'/api/groups/'+group.id+'/chat/requests/'+requestId;
 const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 t.after(async()=>{
  release.resolve();
  if(reopened?.server.listening)await new Promise(done=>reopened.server.close(done));
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const target of [reopened,app])for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await target?.[key]?.close?.();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 const response=await post(sessionRoute+'/chat',{requestId,content:'Perform the fixture operation, then continue',model:'mock',useTools:true});
 try{
  await entered.promise;
  const before=await (await fetch(ticketRoute)).json();
  assert.equal(before.ticket.status,'running');
  const pause=await post(ticketRoute+'/input',{content:'พักไว้ก่อนครับ',inputId:crypto.randomUUID(),attemptId:before.ticket.attemptId});
  assert.ok(pause.ok,await pause.text());
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(executions,1,'The admitted tool remains in flight until its receipt settles');
  release.resolve();
  const output=await response.text();
  assert.match(output,/event: suspension_state/);
  assert.match(output,/event: suspension_checkpoint/);
  assert.match(output,/event: paused/);
  const after=await (await fetch(ticketRoute)).json();
  assert.equal(after.ticket.status,'paused');
  assert.equal(after.ticket.reason,'user_pause');
  assert.equal(executions,1,'No tool is dispatched twice');
  assert.equal(actionRounds,4,'No subsequent model round is started after the tool settles');
  assert.equal(phases[0],'analysis');
  assert.ok(phases.slice(1).every(phase=>phase==='action'));
  assert.equal(phases.includes('consolidation'),false,'Semantic consolidation must be skipped');
  const lifecycle=await app.memory.lifecycleView(group.id);
  assert.equal(lifecycle.current.phase,'paused');
  assert.ok(lifecycle.current.workCheckpoint);
  assert.ok(lifecycle.current.workCheckpoint.effectIds.length>=1);
  assert.equal(lifecycle.recent[0].status,'succeeded');
  assert.equal((await app.memory.read(group.id)).revision,0);
  reopened=createApp({dataDir,modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
  await listenFetchSafe(reopened.server);
  const recovered=await reopened.memory.lifecycleView(group.id);
  assert.equal(recovered.current.phase,'paused');
  assert.ok(recovered.current.workCheckpoint);
  assert.ok(recovered.current.workCheckpoint.effectIds.length>=1);
  assert.equal(recovered.recent[0].status,'succeeded');
  const reopenedBase='http://127.0.0.1:'+reopened.server.address().port;
  const recoveredTicket=await (await fetch(reopenedBase+'/api/groups/'+group.id+'/chat/requests/'+requestId)).json();
  assert.equal(recoveredTicket.ticket.status,'paused');
  assert.equal(executions,1,'Core restart must not replay the settled Tool');
 }finally{
  release.resolve();
  const current=await (await fetch(ticketRoute)).json().catch(()=>null);
  if(current?.ticket?.status==='running')await post(ticketRoute+'/stop',{attemptId:current.ticket.attemptId}).catch(()=>{});
 }
});
