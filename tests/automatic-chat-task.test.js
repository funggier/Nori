import test from 'node:test';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../src/server.js';
import {taskOriginalRequest} from '../src/core/automatic-chat-task.js';

const oldHead='a'.repeat(40),newHead='b'.repeat(40);
const sampleRoot=path.resolve(os.tmpdir(),'private-repo-fixture');
const secret='PRIVATE_BROKER_RESULT_FIXTURE';
const report=(value)=>({content:[{type:'text',text:JSON.stringify(value)}]});
const tool=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
const modelName='mock';
const post=(url,body)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function backend({withRead=false,rollover=false,forcePermission=null,route=()=>({intent:'reply',taskLabel:'unspecified'})}={}){
 const calls=[],prompts=[],routing=[];
 let app=null,group=null;
 const next=(name,args)=>tool('nori_use_tool',{pluginId:'LocalComputer',name,arguments:args});
 const discovery=[tool('nori_find_plugins',{query:'local computer'}),
  tool('nori_read_skill',{pluginId:'LocalComputer'}),tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_'})];
 const rounds=[...discovery,...(withRead?[next('git_status',{repo_path:sampleRoot,include_untracked:false})]:[]),
  next('git_commit',{repo_path:sampleRoot,message:'Fixture message'}),...(rollover?[next('git_commit',{
   repo_path:sampleRoot,message:'Discarded draft'})]:[])];
 const model={base:'mock://chat-task',models:async()=>[{id:modelName,name:'Mock'}],activeContextWindow:async()=>8192,
  async chat(input){
   if(input.format?.properties?.intent){
    assert.equal(input.tools,undefined);
    const context=JSON.parse(input.messages[1].content);
    routing.push(context);
    return JSON.stringify(route(context));
   }
   if(input.format)return JSON.stringify({summary:'Fixture conversation',nextSteps:[]});
   if(input.messages[0].content.includes('Whether the newest message asks to continue a Task is unclear'))
    return 'อธิบายแนวคิดตามที่คุยกัน';
   const index=prompts.length;
   prompts.push(input.messages[0].content);
   input.onUsage?.({promptTokens:rollover&&index===rounds.length-1?7500:320,completionTokens:12});
   return rounds[index]||{content:'Done.',tool_calls:[]};
  }};
 const adapter={
  async listLocalComputerTools(){
   return [['git_status','read-only'],['git_commit','git-mutation']].map(([name,safety])=>({name,description:name,
    inputSchema:{type:'object'},metadata:{family:'git',safety}}));
  },
  async invokeLocalComputer(name,args){
   calls.push(name);
   const tasks=app.durable.list(group.id);
   if(name==='git_status'){
    assert.equal(tasks.length,0);
    return report({repo_root:sampleRoot,head:oldHead,clean:true,entries:[secret]});
   }
   assert.equal(tasks.length,1,'The broker runs only after the automatic ledger exists');
   const current=app.durable.get(group.id,tasks[0].id);
   assert.equal(current.actions.at(-1).status,'dispatching');
   assert.notEqual(args.message,'Discarded draft');
   return report({repo_root:sampleRoot,committed:true,commit_sha:newHead,before_sha:oldHead,message:secret,output:secret});
  }
 };
 return {model,adapter,calls,prompts,routing,bind(a,g){
  app=a;group=g;
  if(forcePermission)app.store.setPluginPermission(group.id,'LocalComputer',forcePermission,1,forcePermission==='allow');
 }};
}
async function fixture(t,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-task-'));
 const b=backend(options);
 const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:b.model,toolAdapter:b.adapter,enableAutomaticMemory:false});
 const group=app.store.createGroup('A'),other=app.store.createGroup('B'),session=app.store.createSession(group.id,'Source',modelName);
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);b.bind(app,group);
 await listenFetchSafe(app.server);
 const origin='http://127.0.0.1:'+app.server.address().port,base=origin+'/api/groups/'+group.id,sessionUrl=base+'/sessions/'+session.id;
 t.after(async()=>{
  const sessions=app.store.listGroups().some(item=>item.id===group.id)?app.store.listSessions(group.id):[];
  for(const item of sessions){
   if(['running','pending_approval'].includes(item.status))
    await post(base+'/sessions/'+item.id+'/chat/stop',{}).catch(()=>{});
  }
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 });
 return {app,group,other,session,origin,base,sessionUrl,dir,...b};
}
async function *events(response){
 assert.equal(response.status,200);
 let buffer='';
 const decoder=new TextDecoder();
 for await(const chunk of response.body){
  buffer+=decoder.decode(chunk,{stream:true});
  let pos;
  while((pos=buffer.indexOf('\n\n'))!==-1){
   const event=buffer.slice(0,pos);buffer=buffer.slice(pos+2);
   const name=event.match(/^event: (.*)$/m)?.[1],data=event.match(/^data: (.*)$/m)?.[1];
   if(name&&data)yield [name,JSON.parse(data)];
  }
 }
}

test('Normal Chat automatically journals a permitted change, follows the same Task across Sessions and learns isolated Git facts',async t=>{
 const {app,group,other,session,origin,base,sessionUrl,calls,prompts}=await fixture(t,{
  withRead:true,rollover:true,forcePermission:'allow',
  route:({newestMessage})=>({intent:newestMessage.startsWith('ขอทราบ')?'reply':'resume',taskLabel:'unspecified'})});
 const request='จัดการ Git ให้เสร็จตามที่คุยกัน';
 const result=await post(sessionUrl+'/chat',{model:modelName,content:request});
 let successor,linked;
 for await(const [event,data] of events(result)){
  assert.notEqual(event,'error',data.error);
  assert.notEqual(event,'approval_required');
  if(event==='session_continued')successor=data.sessionId;
  if(event==='done')linked=data.taskId;
 }
 assert.ok(successor&&linked);
 const task=app.durable.get(group.id,linked);
 assert.equal(task.source.kind,'chat-tool');
 assert.equal(task.goal,request);
 assert.equal(task.source.messageId,app.store.messages(group.id,session.id)[0].id);
 assert.equal(app.store.getSession(group.id,session.id).automaticTaskId,linked);
 assert.equal(app.store.getSession(group.id,successor).handoff.provenance.automaticTask,true);
 assert.deepEqual(calls,['git_status','git_commit']);
 assert.equal(task.actions.length,1);
 const saved=(await fetch(base+'/knowledge/observations').then(result=>result.json())).observations;
 assert.deepEqual(saved.map(item=>item.kind),['git_commit','git_status']);
 assert.equal(saved[0].head,newHead);
 assert.equal(saved[0].previousHead,oldHead);
 assert.equal(saved[0].source.taskId,linked);
 assert.equal(saved[0].source.actionId,task.actions[0].externalActionId);
 assert.equal(saved[1].includesUntracked,false);
 assert.equal(saved[1].clean,true);
 assert.ok(!JSON.stringify(saved).includes(secret));
 assert.ok(!JSON.stringify(saved).includes(sampleRoot));
 assert.equal((await fetch(origin+'/api/groups/'+other.id+'/knowledge/observations').then(result=>result.json())).observations.length,0);
 assert.equal((await app.memory.read(group.id)).exists,false);

 const next=base+'/sessions/'+successor;
 let plainDone=null;
 for await(const [event,data] of events(await post(next+'/chat',{model:modelName,content:'ขอทราบว่าตอนนี้จำอะไรได้บ้าง'}))){
  if(event==='done')plainDone=data;
 }
 assert.equal(plainDone.taskId,null);
 assert.equal(app.durable.list(group.id).length,1);

 assert.equal(app.durable.list(group.id).length,1);
 assert.match(prompts.at(-1),/Recent private Workspace Git observations/);
 assert.match(prompts.at(-1),new RegExp(newHead));
 const oldRun=task.checkpoint.runId;
 let resumed=null;
 for await(const [event,data] of events(await post(next+'/chat',{model:modelName,content:'โอเค ทำต่อครับ'}))){
  if(event==='done')resumed=data;
 }
 assert.equal(resumed.taskId,linked);
 assert.notEqual(app.durable.get(group.id,linked).checkpoint.runId,oldRun);
 assert.equal(app.durable.list(group.id).length,1);

 app.durable.deleteForSession(group.id,session.id);
 app.store.deleteSession(group.id,session.id);
 app.durable.deleteForSession(group.id,successor);
 app.store.deleteSession(group.id,successor);
 const fresh=app.store.createSession(group.id,'Fresh Session',modelName);
 const freshUrl=base+'/sessions/'+fresh.id+'/chat';
 let afterDeletion=null;
 for await(const [event,data] of events(await post(freshUrl,{model:modelName,content:'Hello Nori'}))){
  if(event==='done')afterDeletion=data;
 }
 assert.notEqual(afterDeletion.taskId,linked);
 assert.equal(app.durable.list(group.id).length,0);

 app.durable.create(group.id,{goal:'Another open workstream',sessionId:fresh.id});
 const ambiguousSession=app.store.createSession(group.id,'No active work in this Chat',modelName);
 const ambiguous=await post(base+'/sessions/'+ambiguousSession.id+'/chat',{
  model:modelName,content:'ทำต่อจากที่ค้างอยู่ครับ'});
 assert.equal(ambiguous.status,409);
 assert.match((await ambiguous.json()).error,/ยังไม่พบงาน/);
});

test('Context can route the same reply to different outcomes, and unknown model selections do not start work',async t=>{
 const {app,group,base,session,sessionUrl,calls,routing}=await fixture(t,{forcePermission:'allow',route:context=>{
  if(context.newestMessage==='เลือกงานที่ไม่มีในรายการ')return {intent:'resume',taskLabel:'task_99'};
  return {intent:context.sessionMessages.at(-1)?.text.includes('ลงมือ')?'resume':'uncertain',taskLabel:'unspecified'};
 }});
 let linked;
 for await(const [event,data] of events(await post(sessionUrl+'/chat',{model:modelName,content:'แก้ตัวอย่าง Git'}))){
  if(event==='done')linked=data.taskId;
 }
 assert.ok(linked);
 assert.equal(routing.length,0,'No model routing for a workspace without open tasks');
 const explain=app.store.createSession(group.id,'Explain',modelName);
 const work=session;
 app.store.addMessage(group.id,explain.id,'assistant','ถ้าพร้อมผมจะอธิบายแนวคิด Git ให้ฟัง');
 app.store.addMessage(group.id,work.id,'assistant','Task แก้ตัวอย่าง Git มีขั้นถัดไปพร้อมให้ลงมือ');
 const text='เอาตามนั้นเลยครับ';
 for(const [session,expected] of [[explain,null],[work,linked]]){
  let done,usedTools;
  for await(const [event,data] of events(await post(base+'/sessions/'+session.id+'/chat',{model:modelName,content:text}))){
   if(event==='start')usedTools=data.useTools;
   if(event==='done')done=data;
  }
  assert.equal(done.taskId,expected);
  assert.equal(usedTools,true);
  assert.equal(app.store.getSession(group.id,session.id).useTools,true);
 }
 assert.equal(routing.length,1);
 assert.deepEqual(routing.map(context=>context.newestMessage),[text]);
 assert.match(routing[0].sessionMessages[0].text,/Git/);
 const url=base+'/sessions/'+work.id+'/chat';
 const rejected=await post(url,{model:modelName,content:'เลือกงานที่ไม่มีในรายการ'});
 assert.equal(rejected.status,502);
 assert.match((await rejected.json()).error,/นอกเหนือจากรายการ/);
 let explicit;
 for await(const [event,data] of events(await post(url,{model:modelName,taskId:linked,content:'ระบุ Task โดยตรง'}))){
  if(event==='done')explicit=data;
 }
 assert.equal(explicit.taskId,linked);
 assert.equal(routing.length,2,'Explicit Task selection skips the routing model');
 assert.deepEqual(calls,['git_commit']);
 assert.equal(app.durable.list(group.id).length,1);
});

test('A Session owns its automatic Chat Task; deleting it removes the work',async t=>{
 const {app,group,base,session,sessionUrl,prompts}=await fixture(t,{forcePermission:'allow',
  route:({newestMessage})=>({intent:newestMessage==='ช่วยเก็บงานเดิมต่อให้ครบครับ'?'resume':'reply',taskLabel:'unspecified'})});
 const requirement='เงื่อนไขหลังตรวจ Git ให้สรุปเฉพาะรายการสีครามรหัส P2-INDIGO-341';
 let taskId;
 for await(const [event,data] of events(await post(sessionUrl+'/chat',{model:modelName,content:'จัดการตัวอย่าง Git\n'+requirement}))){
  if(event==='done')taskId=data.taskId;
 }
 assert.ok(taskId);
 const origin=app.store.messages(group.id,session.id).find(message=>message.role==='user');
 const otherThread=app.store.createSession(group.id,'Other conversation',modelName);
 for(let i=0;i<4;i++){
  const unrelated=app.store.addMessage(group.id,otherThread.id,'user','ขอคุยเรื่องอื่น '+i);
  const answer=app.store.addMessage(group.id,otherThread.id,'assistant','ตอบเรื่องอื่น '+i,{status:'complete'});
  app.store.recordGroupTurn(group.id,{sessionId:otherThread.id,userMessage:unrelated,assistantMessage:answer});
 }
 const fresh=app.store.createSession(group.id,'Fresh Session',modelName);
 const url=base+'/sessions/'+fresh.id+'/chat';
 for await(const [event,data] of events(await post(url,{model:modelName,content:'ขอทราบเรื่องใหม่ครับ'}))){
  if(event==='done')assert.equal(data.taskId,null);
 }
 assert.ok(!prompts.at(-1).includes(requirement),'Ordinary Chat should not receive the older Task request');

 for(const retained of []){
  if(!retained)app.store.deleteSession(group.id,session.id);
  let resumed;
  for await(const [event,data] of events(await post(url,{model:modelName,content:'ช่วยเก็บงานเดิมต่อให้ครบครับ'}))){
   if(event==='done')resumed=data.taskId;
  }
  assert.equal(resumed,taskId);
  const taskContext=JSON.parse(prompts.at(-1).split('Durable Task context for this Chat turn (Group-scoped): ')[1].split('\n\n')[0]);
  assert.equal(taskContext.originalRequest?.messageId,origin.id);
  assert.equal(taskContext.originalRequest?.sessionId,session.id);
  assert.equal(taskContext.originalRequest?.excerpt,origin.content);
  assert.equal(taskContext.originalRequest?.via,retained?'session-message':'workspace-checkpoint');
 }
 app.durable.deleteForSession(group.id,session.id);
 app.store.deleteSession(group.id,session.id);
 assert.equal(app.durable.list(group.id).length,0);
});

test('A declined mutation leaves no automatic Task or Knowledge',async t=>{
 const {app,group,sessionUrl,calls}=await fixture(t);
 let asked=false;
 for await(const [event,data] of events(await post(sessionUrl+'/chat',{
  model:modelName,content:'Make the change if approved'}))){
  if(event==='approval_required'){
   asked=true;
   assert.equal(app.durable.list(group.id).length,0);
   assert.equal((await post(sessionUrl+'/chat/approve',{ticketId:data.ticketId,approved:false})).status,200);
  }
  if(event==='done')assert.equal(data.taskId,null);
 }
 assert.equal(asked,true);
 assert.deepEqual(calls,[]);
 assert.deepEqual(app.durable.list(group.id),[]);
 assert.deepEqual(app.workspaceKnowledge.list(group.id),[]);
});

test('Private Git observations are bounded to validated broker evidence, deduplicated and retained independently of Groups',async t=>{
 const {app,group,other,session,base,dir}=await fixture(t);
 const observe=(head,clean,extra={})=>app.workspaceKnowledge.observe(group.id,{
  sessionId:session.id,pluginId:'LocalComputer',args:extra.args,
  execution:{success:extra.success!==false,actionId:crypto.randomUUID(),toolName:'git_status',
   result:report({repo_root:sampleRoot,head,clean,neverSave:secret})}
 });
 assert.equal(observe('not-a-sha',true),false);
 assert.equal(observe(oldHead,true,{success:false}),false);
 assert.equal(observe(oldHead,true),true);
 assert.equal(observe(oldHead,true),false);
 assert.equal(observe(oldHead,true,{args:{include_untracked:false}}),true);
 assert.equal(observe(oldHead,false,{args:{include_untracked:false}}),true);
 assert.equal(app.workspaceKnowledge.list(group.id).length,3);
 assert.deepEqual(app.workspaceKnowledge.list(other.id),[]);
 const grant=app.store.getPluginAccess(group.id);
 app.store.setPluginAccess(group.id,'EpiWeave',false,grant.revision);
 assert.equal(observe(newHead,true),false);
 assert.equal(app.workspaceKnowledge.prompt(group.id),'');
 assert.equal((await fetch(base+'/knowledge/observations').then(result=>result.json())).enabled,false);
 app.store.deleteSession(group.id,session.id);
 assert.equal(app.workspaceKnowledge.list(group.id).length,3);
 const deleted=await fetch(base,{method:'DELETE',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({permanent:true,confirmName:group.name})});
 assert.equal(deleted.status,200);
 assert.equal((await fetch(base+'/knowledge/observations')).status,404);
 const file=path.join(dir,'Global','workspace-knowledge.sqlite');
 const snapshot=new DatabaseSync(file,{readOnly:true});
 try{
  assert.equal(snapshot.prepare('SELECT count(*) AS n FROM git_observations WHERE group_id=?').get(group.id).n,3);
 }finally{snapshot.close();}
});

test('Ask mode journals an approved mutation before dispatch and a failed bind blocks its Tool',async t=>{
 const {app,group,sessionUrl,calls}=await fixture(t);
 app.store.bindAutomaticTask=()=>{throw Error('Synthetic binding failure');};
 let approvals=0;
 for await(const [event,data] of events(await post(sessionUrl+'/chat',{model:modelName,content:'Change synthetic fixture'}))){
  if(event==='approval_required'){
   approvals++;
   assert.equal(app.durable.list(group.id).length,0);
   assert.equal((await post(sessionUrl+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
  }
 }
 assert.equal(approvals,1);
 assert.deepEqual(calls,[]);
 assert.equal(app.durable.list(group.id).length,1);
 const record=app.durable.get(group.id,app.durable.list(group.id)[0].id);
 assert.equal(record.status,'paused');
 assert.deepEqual(record.actions,[]);
 assert.deepEqual(app.workspaceKnowledge.list(group.id),[]);
});

test('An approved Ask creates one Task and avoids copying a credential-shaped Chat goal',async t=>{
 const {app,group,sessionUrl,calls}=await fixture(t);
 const credential='sk-fixture-do-not-copy-1234';
 let done=null;
 for await(const [event,data] of events(await post(sessionUrl+'/chat',{
  model:modelName,content:'API key '+credential+' and make the approved change'}))){
  if(event==='approval_required'){
   assert.equal(app.durable.list(group.id).length,0);
   assert.equal((await post(sessionUrl+'/chat/approve',{ticketId:data.ticketId,approved:true})).status,200);
  }
  if(event==='done')done=data;
 }
 assert.deepEqual(calls,['git_commit']);
 const task=app.durable.get(group.id,done.taskId);
 assert.equal(task.goal,'Work requested in Chat');
 assert.equal(task.actions[0].status,'succeeded');
 assert.ok(!JSON.stringify(task).includes(credential));
 assert.equal(taskOriginalRequest(app.store,group.id,task),undefined);
 app.store.deleteSession(group.id,task.originSessionId);
 assert.equal(taskOriginalRequest(app.store,group.id,task),undefined);
});
