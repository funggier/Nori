import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

async function fixture(t,modelBackend,toolAdapter){
  const dir=mkdtempSync(join(tmpdir(),'nori-chat-controls-'));
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend,toolAdapter,openRouterKey:'',openCodeKey:'',enableAutomaticMemory:false});
  await listenFetchSafe(app.server);
  const origin='http://127.0.0.1:'+app.server.address().port;
  t.after(async()=>{
    await new Promise(resolve=>app.server.close(resolve));
    await app.memory.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});
  });
  const group=app.store.createGroup('Operator chat');
  const session=app.store.createSession(group.id,'Chat');
  const route='/api/groups/'+group.id+'/sessions/'+session.id;
  const api=(url,method='GET',body)=>fetch(origin+url,{method,...(body?{
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  return {app,dir,group,session,route,api,chat:body=>api(route+'/chat','POST',body)};
}

test('chat operator status, pause, stop and replay work without a selected model',async t=>{
  const {app,group,session,chat}=await fixture(t,{models:async()=>[],chat:()=>assert.fail('Model must not run')});
  const task=app.durable.create(group.id,{goal:'ทดสอบแพ็กเกจ Windows',sessionId:session.id});
  const requestId=randomUUID();
  const status=await chat({content:'ขอสถานะครับ',requestId});
  assert.equal(status.status,200);
  const details=await status.json();
  assert.match(details.assistant.content,/แพ็กเกจ Windows/);
  const replay=await (await chat({content:'ขอสถานะครับ',requestId})).json();
  assert.equal(replay.replayed,true);
  assert.equal(replay.ticket.assistantId,details.assistant.id);
  assert.equal((await chat({content:'พักไว้ก่อน',requestId:randomUUID()})).status,200);
  assert.equal(app.durable.get(group.id,task.id).status,'paused');
  assert.equal((await chat({content:'หยุดงานนี้',requestId:randomUUID()})).status,200);
  assert.equal(app.durable.get(group.id,task.id).status,'cancelled');
  const resumed=await (await chat({content:'ทำต่อ',requestId:randomUUID()})).json();
  assert.match(resumed.assistant.content,/หยุดแล้ว/);
});

test('live chat status does not cancel the active attempt and pause settles the durable task',async t=>{
  let calls=0;
  const {app,api,group,session,chat}=await fixture(t,{models:async()=>[{id:'local',name:'Local'}],
    chat({signal}){
      calls++;
      signal.throwIfAborted();
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    }});
  const task=app.durable.create(group.id,{goal:'งานทดสอบแชท',sessionId:session.id});
  const requestId=randomUUID();
  const stream=await chat({content:'ทำงานตามที่อนุญาต',model:'local',useTools:false,taskId:task.id,requestId});
  assert.equal(stream.status,200);
  const route='/api/groups/'+group.id+'/chat/requests/'+requestId;
  const {ticket}=await (await api(route)).json();
  const status=await (await api(route+'/input','POST',{content:'ขอสถานะ',inputId:randomUUID(),attemptId:ticket.attemptId})).json();
  assert.match(status.assistant.content,/กำลังทำ/);
  assert.equal((await (await api(route)).json()).ticket.status,'running');
  const command={content:'พักไว้ก่อน',inputId:randomUUID(),attemptId:ticket.attemptId};
  const paused=await (await api(route+'/input','POST',command)).json();
  assert.match(paused.assistant.content,/รับคำขอพักแล้ว/);
  assert.match(paused.assistant.content,/กำลังรอ/);
  await stream.text();
  assert.equal(app.durable.get(group.id,task.id).status,'paused');
  assert.equal((await (await api(route+'/input','POST',command)).json()).replayed,true);
  assert.ok(calls<=1);
});

test('Chat model effort is validated, persisted, sent, and reset when the model changes',async t=>{
  const calls=[];
  const {api,route,chat}=await fixture(t,{
    models:async()=>[{id:'supports',name:'Supports'},{id:'default-only',name:'Default only'}],
    reasoningEfforts:async model=>model==='supports'?['low','high']:[],
    async chat({reasoningEffort,onToken}){
      calls.push(reasoningEffort);
      onToken?.('OK');
      return 'OK';
    }
  });
  const catalog=await (await api('/api/models/reasoning-efforts?model=supports')).json();
  assert.deepEqual(catalog.reasoningEfforts,['low','high']);
  const saved=await (await api(route,'PATCH',{model:'supports',reasoningEffort:'high'})).json();
  assert.equal(saved.session.reasoningEffort,'high');
  assert.equal((await (await api(route)).json()).session.reasoningEffort,'high');
  const response=await chat({content:'Test model effort',model:'supports',useTools:false,requestId:randomUUID()});
  assert.match(await response.text(),/OK/);
  assert.deepEqual(calls.filter(value=>value!==undefined),['high']);
  const changed=await (await api(route,'PATCH',{model:'default-only'})).json();
  assert.equal(changed.reasoningEffortReset,true);
  assert.equal(changed.session.reasoningEffort,'default');
  assert.equal((await api(route,'PATCH',{reasoningEffort:'high'})).status,400);
  assert.equal((await api(route,'PATCH',{model:'supports',thinkMode:'off',reasoningEffort:'high'})).status,400);
});


test('explicit chat path grant and revocation are recorded without a model call',async t=>{
  const {chat,dir,group,app}=await fixture(t,{models:async()=>[],chat:()=>assert.fail('Model must not run')},
    {invokeScopedLocalComputer:()=>assert.fail('Grant must not make a read call')});
  const targetPath=join(dir,'Project files');
  mkdirSync(targetPath);
  const target=await fs.realpath(targetPath);

  app.store.setPluginAccess(group.id,'LocalComputer',true,0);
  const grant=await (await chat({content:'อนุญาตพาธ "'+target+'"',requestId:randomUUID()})).json();
  assert.match(grant.assistant.content,/อนุญาตให้อ่าน/);
  assert.match(grant.assistant.content,/Project files/);
  const revoke=await (await chat({content:'ถอนสิทธิ์พาธ "'+target+'"',requestId:randomUUID()})).json();
  assert.match(revoke.assistant.content,/ถอนสิทธิ์อ่าน/);
  assert.equal(app.store.listGroups()[0].id,group.id);
});
