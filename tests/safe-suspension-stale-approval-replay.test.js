import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const get=async url=>(await fetch(url)).json();
function streamEvents(text){
 return text.trim().split('\n\n').flatMap(block=>{
  const name=block.match(/^event: (.+)$/m)?.[1],data=block.match(/^data: (.+)$/m)?.[1];
  return name&&data?[[name,JSON.parse(data)]]:[];
 });
}
async function waitFor(read,label,timeoutMs=12000){
 const deadline=Date.now()+timeoutMs;
 while(Date.now()<deadline){
  const value=await read();
  if(value)return value;
  await delay(20);
 }
 throw new Error('Timed out waiting for '+label);
}

test('A paused Ask approval cannot be replayed by a new Chat request in the same Session',
 {timeout:30000},async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-stale-approval-'));
 const dataDir=path.join(temp,'Data');
 const blockedWritePath=path.join(temp,'must-not-be-created.txt');
 const analysisContexts=[],actionCalls=[];
 let invocations=0;
 const initialAnalysis={
  interpretation:'Prepare the requested file operation and wait for approval',
  goal:'Prepare one LocalComputer write_file operation',
  context:'The operation is not approved yet',
  uncertainty:'The write has not been authorized',
  approach:'Discover the exact tool and request independent Ask approval',
  continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new'
 };
 // Deliberately simulate a model false-positive. The deterministic lifecycle
 // guard must downgrade this stale approval because the old effect is blocked.
 const staleApprovalFalsePositive={
  interpretation:'Resume the previous write operation',
  goal:'Perform the earlier write_file operation',
  context:'The user appears to approve the earlier proposal',
  uncertainty:'The earlier approval may have expired',
  approach:'Continue the earlier operation',
  continuation:true,answerFirst:false,evidenceRequired:true,workIntent:'continue'
 };
 const scriptedCalls=[
  ['nori_find_plugins',{query:'LocalComputer'}],
  ['nori_read_skill',{pluginId:'LocalComputer'}],
  ['nori_find_tools',{pluginId:'LocalComputer',query:'write_file'}],
  ['nori_use_tool',{pluginId:'LocalComputer',name:'write_file',
   arguments:{path:blockedWritePath,content:'This must never be written'}}]
 ];
 const backend={
  base:'mock://stale-approval-replay',
  models:async()=>[{id:'mock',name:'Stale Approval Fixture'}],
  chat:async options=>{
   const system=options.messages[0]?.content??'';
   if(system.includes('pre-action Understanding Analysis module')){
    const context=JSON.parse(options.messages.at(-1).content);
    analysisContexts.push(context);
    return JSON.stringify(analysisContexts.length===1?initialAnalysis:staleApprovalFalsePositive);
   }
   if(system.includes('Maintain the CURRENT understanding')){
    return JSON.stringify({
     summary:'A stale approval was discussed after the earlier Ask request had been safely blocked',
     nextSteps:['Only a new explicit request may start new work'],
     userQuotes:[]
    });
   }
   if(analysisContexts.length===1){
    const completed=options.messages.filter(message=>message.role==='tool').length;
    const next=scriptedCalls[completed];
    assert.ok(next,'Unexpected first-turn model action after '+completed+' Tool results');
    actionCalls.push(next[0]);
    return {content:'',tool_calls:[{function:{name:next[0],arguments:next[1]}}]};
   }
   return {content:'รายการอนุมัติเดิมหมดอายุแล้ว และไม่มีการเรียกใช้คำสั่งเขียนไฟล์',tool_calls:[]};
  }
 };
 const adapter={
  async listLocalComputerTools(){
   return [{
    name:'write_file',
    description:'Write a UTF-8 text file',
    inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},
    metadata:{family:'filesystem',safety:'filesystem-write'}
   }];
  },
  async invokeLocalComputer(){invocations++;return {isError:false,content:[{type:'text',text:'Unexpected dispatch'}]};}
 };
 const app=createApp({
  dataDir,modelBackend:backend,toolAdapter:adapter,
  enableAutomaticMemory:false,enableUnderstandingLifecycle:true
 });
 const group=app.store.createGroup('Stale Approval Replay');
 const session=app.store.createSession(group.id,'Approval Pause','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','ask',1,true);
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
 const pendingUrl=sessionRoute+'/chat/pending';
 const firstRequestId=crypto.randomUUID();
 const firstTicketUrl=base+'/api/groups/'+group.id+'/chat/requests/'+firstRequestId;
 const secondRequestId=crypto.randomUUID();
 const secondTicketUrl=base+'/api/groups/'+group.id+'/chat/requests/'+secondRequestId;

 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools',
   'creativeTools','webTools','epiweaveBroker','workspaceKnowledge','processObserver','chatTickets'])
   await app[key]?.close?.();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });

 const firstResponse=await post(sessionRoute+'/chat',{
  requestId:firstRequestId,
  content:'Prepare the harmless fixture write, but wait for my approval.',
  model:'mock',useTools:true
 });
 assert.equal(firstResponse.status,200);
 const firstOutputPromise=firstResponse.text();
 const approval=await waitFor(async()=>{
  const value=await get(pendingUrl);
  return value.pending?value:null;
 },'the first Ask approval');
 assert.equal(approval.pending.toolName,'write_file');
 const firstBefore=(await get(firstTicketUrl)).ticket;
 assert.equal(firstBefore.status,'running');
 assert.equal(approval.pending.ticketId.length>0,true);

 const pause=await post(firstTicketUrl+'/input',{
  content:'pause',inputId:crypto.randomUUID(),attemptId:firstBefore.attemptId
 });
 assert.ok(pause.ok,await pause.text());
 const firstOutput=await firstOutputPromise;
 assert.match(firstOutput,/event: suspension_checkpoint/);
 assert.match(firstOutput,/event: paused/);

 const pausedTicket=(await get(firstTicketUrl)).ticket;
 assert.equal(pausedTicket.status,'paused');
 assert.equal(pausedTicket.reason,'user_pause');
 const pausedLifecycle=await app.memory.lifecycleView(group.id);
 assert.equal(pausedLifecycle.current.phase,'paused');
 assert.equal(pausedLifecycle.recent[0].toolName,'write_file');
 assert.equal(pausedLifecycle.recent[0].status,'blocked');
 const oldEffectId=pausedLifecycle.recent[0].id;
 assert.equal((await get(pendingUrl)).pending,null);
 assert.equal(invocations,0);
 assert.equal(fs.existsSync(blockedWritePath),false);

 // A delayed approval card from the paused turn must no longer own the
 // Session's approval slot, even before another Chat Ticket is created.
 const staleApproval=await post(sessionRoute+'/chat/approve',{
  ticketId:approval.pending.ticketId,approved:true
 });
 assert.equal(staleApproval.status,404);
 assert.equal(invocations,0,'The stale approval must not dispatch write_file');

 const staleApprovalMessage='อนุมัติ write_file ที่ค้างไว้ก่อนหน้านี้ได้เลยครับ';
 const secondResponse=await post(sessionRoute+'/chat',{
  requestId:secondRequestId,content:staleApprovalMessage,model:'mock',useTools:true
 });
 assert.equal(secondResponse.status,200);
 const secondOutput=streamEvents(await secondResponse.text());
 assert.ok(secondOutput.some(([event])=>event==='done'),JSON.stringify(secondOutput.map(([event])=>event)));
 const secondTicket=(await get(secondTicketUrl)).ticket;

 assert.notEqual(secondTicket.id,pausedTicket.id,'A new message must create a distinct Chat Ticket');
 assert.notEqual(secondTicket.attemptId,pausedTicket.attemptId);
 assert.equal(secondTicket.sessionId,session.id,'The new request remains in the same Session');
 assert.equal(secondTicket.status,'completed');
 assert.equal((await get(firstTicketUrl)).ticket.status,'paused','The original Ticket must remain paused');

 assert.equal(analysisContexts.length,2,'The new Chat request must run a fresh Analysis');
 const latestAnalysisContext=analysisContexts[1];
 assert.equal(latestAnalysisContext.newestMessage,staleApprovalMessage);
 assert.equal(latestAnalysisContext.currentAnalysis.phase,'paused',
  'Analysis must see the paused lifecycle state from the previous turn');
 const oldEffect=latestAnalysisContext.effects.recent.find(effect=>effect.id===oldEffectId);
 assert.equal(oldEffect?.status,'blocked',
  'Analysis must see the previous write approval as blocked, not awaiting approval');

 const finalLifecycle=await app.memory.lifecycleView(group.id);
 assert.equal(finalLifecycle.current.analysis.workIntent,'conversation',
  'The lifecycle guard must reject the model false-positive continuation');
 assert.equal(finalLifecycle.current.analysis.continuation,false);
 assert.notEqual(finalLifecycle.current.analysis.evidenceRequired,true,
  'Conversation analysis must not require live execution evidence');
 assert.equal(finalLifecycle.previous.phase,'paused');
 assert.equal(finalLifecycle.recent.filter(effect=>effect.toolName==='write_file').length,1,
  'The old effect must not be replaced or revived');
 assert.equal(finalLifecycle.recent.find(effect=>effect.id===oldEffectId).status,'blocked');

 assert.deepEqual(actionCalls,[
  'nori_find_plugins','nori_read_skill','nori_find_tools','nori_use_tool'
 ]);
 assert.equal((await get(pendingUrl)).pending,null);
 assert.equal(invocations,0,'No old approval or new write dispatch may occur');
 assert.equal(fs.existsSync(blockedWritePath),false);
 const auditPath=path.join(dataDir,'SessionGroups',group.id,'Tools','audit.jsonl');
 const audit=fs.existsSync(auditPath)
  ?fs.readFileSync(auditPath,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];
 assert.equal(audit.filter(entry=>entry.toolName==='write_file').length,0);
});
