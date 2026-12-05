import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const post=(url,body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const get=async(url)=>(await fetch(url)).json();
const deferred=()=>Promise.withResolvers();
const draft=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
const tool=(target,content)=>draft('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:target,content}});
const discover=draft('nori_find_plugins',{query:'local computer'});
const model='mock';
async function start(app){
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 return 'http://127.0.0.1:'+app.server.address().port;
}
async function stop(app){
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
}
async function fixture(t,{chat,adapter,webFetchImpl,webBrowserAdapter}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chat-tickets-'));
 const modelBackend={base:'mock://chat-ticket',models:async()=>[{id:model}],chat};
 const make=()=>createApp({dataDir,modelBackend,toolAdapter:adapter,webFetchImpl,webBrowserAdapter,enableAutomaticMemory:false});
 const app=make(),group=app.store.createGroup('Ticket Workspace');
 const session=app.store.createSession(group.id,'Initial Chat',model);
 app.store.setAutoRolloverSettings(group.id,session.id,{enabled:false,expectedRevision:0});
 let server=app;
 const groupUrl=async()=>awaitStart(server);
 async function awaitStart(instance){return (await start(instance))+'/api/groups/'+group.id;}
 t.after(async()=>{await stop(server);fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:8,retryDelay:80});});
 return {app,group,session,groupUrl:await groupUrl(),reopen:async()=>{await stop(server);server=make();return {app:server,groupUrl:await groupUrl()};}};
}
function streamEvents(text){
 return text.trim().split('\n\n').flatMap(block=>{
  const name=block.match(/^event: (.+)$/m)?.[1],data=block.match(/^data: (.+)$/m)?.[1];
  return name&&data?[[name,JSON.parse(data)]]:[];
 });
}

test('Ticket is persisted before routing, deduplicates requests and binds Stop to its own attempt',async t=>{
 const first=deferred(),second=deferred(),entered=deferred(),secondEntered=deferred();
 let calls=0;
 t.after(()=>{first.resolve('late model answer');second.resolve('one durable result');});
 const f=await fixture(t,{chat:async input=>{
  if(input.format==='json')return JSON.stringify({summary:'Verified fixture continuity summary.',nextSteps:[]});
  calls++;
  if(calls===1){entered.resolve();return first.promise;}
  secondEntered.resolve();return second.promise;
 }});
 const url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 const firstId=crypto.randomUUID(),secondId=crypto.randomUUID(),intent={requestId:firstId,content:'First input',model,useTools:false};
 const request=f.groupUrl+'/chat/requests/'+firstId;
 const pending=post(url,intent);
 await entered.promise;
 const active=(await get(request)).ticket;
 assert.equal(active.status,'running');
 assert.equal((await (await post(url,intent)).json()).ticket.id,active.id);
 assert.equal((await post(url,{...intent,content:'Conflicting input'})).status,409);
 assert.equal((await post(request+'/stop',{attemptId:crypto.randomUUID()})).status,409);
 assert.equal((await (await post(request+'/stop',{attemptId:active.attemptId})).json()).stopped,true);
 first.resolve('late model answer');
 assert.doesNotMatch(await (await pending).text(),/event: done/);
 assert.equal((await get(request)).ticket.status,'cancelled');

 const pendingNext=post(url,{...intent,requestId:secondId});
 await secondEntered.promise;
 assert.equal((await (await post(request+'/stop',{attemptId:active.attemptId})).json()).stopped,false);
 second.resolve('one durable result');
 const output=streamEvents(await (await pendingNext).text());
 const finished=output.find(([name])=>name==='done')[1];
 const repeated=(await get(f.groupUrl+'/chat/tickets/'+finished.ticketId)).ticket;
 assert.equal(repeated.assistant.content,'one durable result');
 assert.equal(repeated.status,'completed');
 assert.equal(f.app.store.messages(f.group.id,f.session.id).filter(message=>message.role==='user').length,2);
 const opened=await f.reopen();
 const recovered=(await get(opened.groupUrl+'/chat/tickets/'+repeated.id)).ticket;
 assert.equal(recovered.assistant.id,repeated.assistant.id);
 assert.equal(calls,2);
 const untouched=opened.app.store.createGroup('Other Workspace');
 const wrongGroup=opened.groupUrl.replace(f.group.id,untouched.id);
 assert.equal((await fetch(wrongGroup+'/chat/tickets/'+repeated.id)).status,404);
 assert.equal(opened.app.store.deleteGroup(f.group.id).deleted,true);
});

test('A Workspace round limit pauses exactly at the configured cap',async t=>{
 let calls=0;
 const f=await fixture(t,{chat:async()=>{calls++;return discover;}});
 const workspace=f.app.store.getWorkspace(f.group.id);
 assert.equal(workspace.agentRoundLimit,null);
 f.app.store.updateWorkspace(f.group.id,{expectedRevision:workspace.revision,agentRoundLimit:12});
 const id=crypto.randomUUID(),url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 const output=streamEvents(await (await post(url,{requestId:id,content:'Bounded discovery',model,useTools:true})).text());
 const pause=output.find(([key])=>key==='paused')?.[1];
 assert.equal(pause?.reason,'round_limit');
 assert.equal(pause.assistant.status,'paused');
 assert.equal(output.some(([key])=>key==='done'),false);
 assert.equal((await get(f.groupUrl+'/chat/requests/'+id)).ticket.status,'paused');
 assert.equal(f.app.store.getCheckpoint(f.group.id,f.session.id).reason,'round_limit');
 assert.equal(calls,12);
});

test('Chat streams and saves provider thinking separately from the answer',async t=>{
 const f=await fixture(t,{chat:async input=>{
  assert.ok(input.messages.every(message=>!message.content.includes('Fixture reasoning')));
  if(input.format==='json')return JSON.stringify({summary:'Fixture summary',nextSteps:[]});
  if(input.returnMessage)return {content:'Agent answer',thinking:'Fixture reasoning for Agent',tool_calls:[]};
  input.onThinking?.('Fixture reasoning');
  input.onThinking?.(' for Chat');
  input.onToken?.('Chat answer');
  return 'Chat answer';
 }});
 const url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 for(const [useTools,thinkMode,expected] of [
  [false,'on','Fixture reasoning for Chat'],
  [true,'on','Fixture reasoning for Agent'],
  [false,'off',undefined]
 ]){
  const requestId=crypto.randomUUID();
  const response=await post(url,{requestId,content:'Show the answer',model,useTools,thinkMode});
  const output=streamEvents(await response.text());
  const thoughts=output.filter(([event])=>event==='thinking').map(([,data])=>data.text).join('');
  assert.equal(thoughts,expected??'');
  const {ticket}=await get(f.groupUrl+'/chat/requests/'+requestId);
  assert.equal(ticket.assistant.thinking,expected);
  assert.equal(ticket.assistant.content,useTools?'Agent answer':'Chat answer');
 }
});

test('Unlimited Chat can exceed the previous model and Tool limits',async t=>{
 const name='read_text_file',reads=[];
 const read=draft('nori_use_tool',{pluginId:'LocalComputer',name,arguments:{path:'fixture.txt'}});
 const rounds=[discover,draft('nori_read_skill',{pluginId:'LocalComputer'}),
  draft('nori_find_tools',{pluginId:'LocalComputer',query:name}),...Array(22).fill(read)];
 let calls=0;
 const f=await fixture(t,{chat:async input=>{
  if(input.format==='json')return JSON.stringify({summary:'Fixture readings',nextSteps:[]});
  return rounds[calls++]||{content:'All reads finished.',tool_calls:[]};
 },
  adapter:{
   async listLocalComputerTools(){return [{name,description:'Fixture read',inputSchema:{type:'object'},
    metadata:{safety:'read-only'}}];},
   async invokeLocalComputer(toolName,args){reads.push(args.path);return {isError:false,content:[{type:'text',text:'Fixture'}]};}
  }});
 assert.equal(f.app.store.getWorkspace(f.group.id).agentToolCallLimit,null);
 f.app.store.setPluginAccess(f.group.id,'LocalComputer',true,0);
 f.app.store.setPluginPermission(f.group.id,'LocalComputer','allow',1,true);
 const response=await post(f.groupUrl+'/sessions/'+f.session.id+'/chat',{
  requestId:crypto.randomUUID(),content:'Collect all fixture readings',model,useTools:true});
 const output=streamEvents(await response.text());
 assert.equal(output.filter(([event])=>event==='round_continued').length,2);
 assert.equal(output.find(([event])=>event==='done')?.[1].assistant.content,'All reads finished.');
 assert.equal(reads.length,22);
 assert.equal(calls,26);
});

test('A Tool cap pauses before an extra Tool without requiring a round cap',async t=>{
 const name='read_text_file',reads=[];
 const read=draft('nori_use_tool',{pluginId:'LocalComputer',name,arguments:{path:'fixture.txt'}});
 const rounds=[discover,draft('nori_read_skill',{pluginId:'LocalComputer'}),
  draft('nori_find_tools',{pluginId:'LocalComputer',query:name}),read,read,read];
 let calls=0;
 const f=await fixture(t,{chat:async()=>rounds[calls++]||{content:'The third read should not happen.',tool_calls:[]},
  adapter:{
   async listLocalComputerTools(){return [{name,description:'Fixture read',inputSchema:{type:'object'},
    metadata:{safety:'read-only'}}];},
   async invokeLocalComputer(toolName,args){reads.push(args.path);return {isError:false,content:[{type:'text',text:'Fixture'}]};}
  }});
 const workspace=f.app.store.getWorkspace(f.group.id);
 f.app.store.updateWorkspace(f.group.id,{expectedRevision:workspace.revision,agentToolCallLimit:2});
 f.app.store.setPluginAccess(f.group.id,'LocalComputer',true,0);
 f.app.store.setPluginPermission(f.group.id,'LocalComputer','allow',1,true);
 const requestId=crypto.randomUUID();
 const response=await post(f.groupUrl+'/sessions/'+f.session.id+'/chat',{
  requestId,content:'Inspect these files',model,useTools:true});
 const output=streamEvents(await response.text());
 const pause=output.find(([event])=>event==='paused')?.[1];
 assert.equal(pause?.reason,'tool_limit');
 assert.match(pause.assistant.content,/2 ครั้ง/u);
 assert.equal((await get(f.groupUrl+'/chat/requests/'+requestId)).ticket.status,'paused');
 assert.equal(reads.length,2);
 assert.equal(calls,6);
});

test('Stop cancels an unlimited Agent turn after more than twelve rounds',async t=>{
 const reached=deferred(),release=deferred();
 let calls=0;
 t.after(()=>release.resolve());
 const f=await fixture(t,{chat:async()=>{
  if(++calls===25){reached.resolve();await release.promise;}
  return discover;
 }});
 const requestId=crypto.randomUUID(),url=f.groupUrl+'/chat/requests/'+requestId;
 const response=post(f.groupUrl+'/sessions/'+f.session.id+'/chat',{
  requestId,content:'Keep working until Stop',model,useTools:true});
 const completion=(await response).text();
 try{
  await Promise.race([reached.promise,completion.then(()=>{throw Error('Agent finished before Stop could be sent');})]);
  const {ticket}=await get(url);
  assert.equal(ticket.status,'running');
  assert.equal((await (await post(url+'/stop',{attemptId:ticket.attemptId})).json()).stopped,true);
 }finally{release.resolve();}
 assert.doesNotMatch(await completion,/event: done/);
 assert.equal((await get(url)).ticket.status,'cancelled');
 assert.equal(calls,25);
});

test('Same Ticket and Session resume after a settled write and do not repeat its file target',async t=>{
 const calls=[],inputs=[];
 const firstPath=path.join(os.tmpdir(),'nori-ticket-first.txt'),secondPath=path.join(os.tmpdir(),'nori-ticket-second.txt');
 const plans=[
  discover,draft('nori_read_skill',{pluginId:'LocalComputer'}),
  draft('nori_find_tools',{pluginId:'LocalComputer',query:'write_file'}),
  tool(firstPath,'first effect'),...Array(8).fill(discover),
  tool(firstPath,'attempted duplicate with different content'),tool(secondPath,'finish remaining effect'),
  {content:'Completed durable work.',tool_calls:[]}
 ];
 const f=await fixture(t,{chat:async input=>{
  inputs.push(input.messages.map(item=>({...item})));
  input.onUsage?.({promptTokens:900,completionTokens:10});
  return plans[inputs.length-1];
 },adapter:{
  async listLocalComputerTools(){return [{name:'write_file',description:'Fixture write',inputSchema:{type:'object'},
   metadata:{safety:'filesystem-write'}}];},
  async invokeLocalComputer(name,args){calls.push(args.path);return {isError:false,content:[{type:'text',text:args.content}]};}
 }});
 f.app.store.setPluginAccess(f.group.id,'LocalComputer',true,0);
 f.app.store.setPluginPermission(f.group.id,'LocalComputer','allow',1,true);
 const id=crypto.randomUUID(),content='Make both changes, retaining the receipt of the first.';
 const output=streamEvents(await (await post(f.groupUrl+'/sessions/'+f.session.id+'/chat',
   {requestId:id,content,model,useTools:true})).text());
 const continued=output.find(([key])=>key==='round_continued')?.[1];
 const ticket=(await get(f.groupUrl+'/chat/requests/'+id)).ticket;
 assert.equal(ticket.status,'completed',JSON.stringify(output.map(([key,event])=>[key,event.error])));
 assert.equal(continued?.ticketId,ticket.id);
 assert.equal(continued.sessionId,f.session.id);
 assert.equal(output.find(([key])=>key==='start')?.[1].attemptId,continued.attemptId);
 assert.equal(f.app.store.listSessions(f.group.id).length,1);
 assert.equal(inputs[12].at(-1).content,content);
 assert.match(inputs[12][0].content,/first effect/);
 assert.ok(ticket.checkpoint.understandingCheckpoint);
 assert.deepEqual(calls,[firstPath,secondPath]);
 assert.equal(inputs.length,15);
});

test('Restart reconciles saved results and unknown Tool effects without running the model',async t=>{
 let calls=0;
 const f=await fixture(t,{chat:async()=>{calls++;throw Error('Recovery must not send a new model request');}});
 const resultId=crypto.randomUUID();
 const result=f.app.chatTickets.accept(f.group.id,f.session.id,resultId,{content:'Saved answer before delivery'}).ticket;
 const assistant=f.app.store.addMessage(f.group.id,f.session.id,'assistant','Persisted before shutdown',
  {status:'complete',chatTicketId:result.id,chatAttemptId:result.attemptId});

 const task=f.app.durable.create(f.group.id,{goal:'Uncertain external write'});
 const {runId}=f.app.durable.startTurn(f.group.id,task.id,f.session.id);
 const unknownId=crypto.randomUUID();
 const unknown=f.app.chatTickets.accept(f.group.id,f.session.id,unknownId,{content:'Pending outcome'}).ticket;
 f.app.chatTickets.update(f.group.id,unknown.id,unknown.attemptId,{taskId:task.id});
 const action=f.app.durable.beforeAction(f.group.id,task.id,runId,
  {pluginId:'LocalComputer',toolName:'fixture_write',args:{target:'fixture.txt'},risk:'filesystem-write'});
 f.app.durable.actionState(f.group.id,task.id,runId,action.id,'dispatching');

 const opened=await f.reopen();
 const saved=(await get(opened.groupUrl+'/chat/requests/'+resultId)).ticket;
 assert.equal(saved.status,'completed');
 assert.equal(saved.assistant.id,assistant.id);
 const review=(await get(opened.groupUrl+'/chat/requests/'+unknownId)).ticket;
 assert.equal(review.status,'failed');
 assert.equal(review.reason,'tool_outcome_uncertain');
 assert.equal(opened.app.durable.get(f.group.id,task.id).actions.at(-1).status,'uncertain');
 assert.equal(calls,0);
});

test('An admitted resume reports an unresolved Tool effect in Chat without a Task screen',async t=>{
 let modelCalls=0;
 const latest='ทำต่อครับ';
 const f=await fixture(t,{chat:async input=>{
  modelCalls++;
  if(!input.format)return {content:'No observation collected.',tool_calls:[]};
  const context=JSON.parse(input.messages.at(-1).content);
  assert.equal(context.newestMessage,latest);
  assert.ok(!context.sessionMessages.some(message=>message.text===latest));
  return JSON.stringify({intent:'resume',taskLabel:'task_1'});
 }});
 const task=f.app.durable.create(f.group.id,{goal:'Review an uncertain click',sessionId:f.session.id});
 f.app.store.bindAutomaticTask(f.group.id,f.session.id,task.id);
 const {runId}=f.app.durable.startTurn(f.group.id,task.id,f.session.id);
 const action=f.app.durable.beforeAction(f.group.id,task.id,runId,
  {pluginId:'WebAccess',toolName:'web_browser_click',args:{selector:'.fixture'},risk:'website-interaction'});
 f.app.durable.actionState(f.group.id,task.id,runId,action.id,'dispatching');
 f.app.durable.actionState(f.group.id,task.id,runId,action.id,'uncertain');
 f.app.durable.finishTurn(f.group.id,task.id,runId,{result:'interrupted'});
 const requestId=crypto.randomUUID();
 const intent={requestId,content:latest,model,useTools:true};
 const url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 const response=await post(url,intent);
 assert.equal(response.status,200);
 const events=streamEvents(await response.text());
 const {ticket}=events.find(([event])=>event==='failed')[1];
 assert.equal(ticket.status,'failed');
 assert.equal(ticket.reason,'tool_outcome_uncertain');
 assert.equal(ticket.taskId,task.id);
 const {messages}=await get(f.groupUrl+'/sessions/'+f.session.id+'/messages');
 assert.deepEqual(messages.map(m=>m.id),[ticket.userMessageId,ticket.assistantId]);
 assert.equal(messages[0].content,latest);
 assert.equal(messages[1].status,'error');
 assert.match(messages[1].content,/ยังยืนยันผล/u);
 const duplicate=await (await post(url,intent)).json();
 assert.equal(duplicate.ticket.id,ticket.id);
 assert.equal(modelCalls,2);
 assert.equal(f.app.durable.get(f.group.id,task.id).actions.length,1);
});

test('Chat can read public evidence while leaving the uncertain click untouched',async t=>{
 const reads=[],browserCalls=[],newest='ทำต่อครับ';
 const proposals=[
  draft('nori_find_plugins',{query:'web access'}),
  draft('nori_read_skill',{pluginId:'WebAccess'}),
  draft('nori_find_tools',{pluginId:'WebAccess',query:''}),
  draft('nori_use_tool',{pluginId:'WebAccess',name:'web_browser_click',arguments:{selector:'.fixture'}}),
  draft('nori_use_tool',{pluginId:'WebAccess',name:'web_browser_close',arguments:{}}),
  draft('nori_use_tool',{pluginId:'WebAccess',name:'web_read',arguments:{url:'https://example.com/fixture'}})
 ];
 let step=0;
 const f=await fixture(t,{
  chat:async input=>{
   if(input.format)return JSON.stringify({intent:'resume',taskLabel:'task_1'});
   return proposals[step++]||{content:'พบข้อมูลจากแหล่งที่อ่าน',tool_calls:[]};
  },
  webFetchImpl:async url=>{
   reads.push(url);
   return {url,redirects:[],contentType:'text/plain',body:Buffer.from('A public fixture about the Task')};
  },
  webBrowserAdapter:{
   click(){browserCalls.push('click');throw Error('Unexpected click');},
   close(){browserCalls.push('close');throw Error('Unexpected close');},
   closeAll(){}
  }
 });
 const {app,group,session}=f;
 app.store.setPluginAccess(group.id,'WebAccess',true,0);
 app.store.setPluginPermission(group.id,'WebAccess','allow',1,true);
 const task=app.durable.create(group.id,{goal:'Read a public page',sessionId:session.id});
 app.store.bindAutomaticTask(group.id,session.id,task.id);
 const {runId}=app.durable.startTurn(group.id,task.id,session.id);
 const action=app.durable.beforeAction(group.id,task.id,runId,
  {pluginId:'WebAccess',toolName:'web_browser_click',args:{selector:'.fixture'},risk:'website-interaction'});
 app.durable.actionState(group.id,task.id,runId,action.id,'dispatching');
 app.durable.actionState(group.id,task.id,runId,action.id,'uncertain');
 const before=app.durable.finishTurn(group.id,task.id,runId,{result:'interrupted'});
 const requestId=crypto.randomUUID();
 const response=await post(f.groupUrl+'/sessions/'+session.id+'/chat',{requestId,content:newest,model,useTools:true});
 assert.equal(response.status,200);
 const events=streamEvents(await response.text());
 assert.ok(events.some(([name])=>name==='checking_evidence'));
 assert.ok(events.some(([name])=>name==='failed'));
 const {ticket}=await get(f.groupUrl+'/chat/requests/'+requestId);
 assert.equal(ticket.executionMode,'lookup');
 assert.match(ticket.assistant.content,/พบข้อมูล.*\s+ยังยืนยันผล/su);
 assert.equal(ticket.status,'failed');
 assert.equal(ticket.taskId,task.id);
 assert.deepEqual(reads,['https://example.com/fixture']);
 assert.deepEqual(browserCalls,[]);
 assert.deepEqual(app.durable.get(group.id,task.id),before);
});


test('An uncertain change fences subsequent writes but permits evidence in the same Chat turn',async t=>{
 const effects=[],reads=[];
 const sample=path.join(os.tmpdir(),'nori-uncertain-write.txt');
 const other=path.join(os.tmpdir(),'nori-uncertain-other.txt');
 const plan=[
  discover,draft('nori_read_skill',{pluginId:'LocalComputer'}),
  draft('nori_find_tools',{pluginId:'LocalComputer',query:''}),
  tool(sample,'first write'),
  tool(other,'blocked while the first is uncertain'),
  draft('nori_use_tool',{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:sample}}),
  {content:'The file contents were observed.',tool_calls:[]}
 ];
 let step=0;
 const f=await fixture(t,{chat:async()=>plan[step++],adapter:{
  async listLocalComputerTools(){return [
   {name:'write_file',description:'Fixture write',inputSchema:{type:'object'},metadata:{safety:'filesystem-write'}},
   {name:'read_text_file',description:'Fixture read',inputSchema:{type:'object'},metadata:{safety:'read-only'}}
  ];},
  async invokeLocalComputer(name,args){
   if(name==='write_file'){
    effects.push(args.path);
    return {isError:true,content:[{type:'text',text:'Fixture lost the receipt'}]};
   }
   reads.push(args.path);
   return {isError:false,content:[{type:'text',text:'Observed state'}]};
  }
 }});
 f.app.store.setPluginAccess(f.group.id,'LocalComputer',true,0);
 f.app.store.setPluginPermission(f.group.id,'LocalComputer','allow',1,true);
 const requestId=crypto.randomUUID(),url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 const output=streamEvents(await (await post(url,{requestId,content:'Write and inspect',model,useTools:true})).text());
 const ticket=(await get(f.groupUrl+'/chat/requests/'+requestId)).ticket;
 assert.ok(output.some(([name])=>name==='checking_evidence'));
 assert.ok(output.some(([name])=>name==='failed'));
 assert.equal(ticket.status,'failed');
 assert.equal(ticket.executionMode,'action');
 assert.deepEqual(effects,[sample]);
 assert.deepEqual(reads,[sample]);
 assert.match(ticket.assistant.content,/The file contents were observed/);
 assert.equal(f.app.durable.get(f.group.id,ticket.taskId).actions.at(-1).status,'uncertain');
});

test('A staged Chat saves ordered checkpoints and follows the pending stage in a new request',async t=>{
 const f=await fixture(t,{chat:async input=>{
  if(input.format)return JSON.stringify({intent:'resume',taskLabel:'task_1'});
  const user=input.messages.findLast(message=>message.role==='user').content;
  const results=input.messages.filter(message=>message.role==='tool');
  const checkpoint=(stage,summary)=>draft('nori_checkpoint_work_stage',{stage,summary});
  if(user==='Continue work'){
   assert.match(input.messages[0].content,/Gather requirements.*checkpointed/);
   if(!results.length)return checkpoint(2,'Delivery scope documented');
   return {content:'Both stages recorded.',tool_calls:[]};
  }
  if(!results.length)return draft('nori_plan_work',{stages:['Gather requirements','Document delivery scope']});
  if(results.length===1)return checkpoint(2,'Incorrect ordering');
  if(results.length===2){
   assert.match(results.at(-1).content,/next pending stage/);
   return checkpoint(1,'Requirements identified');
  }
  return {content:'Premature final answer',tool_calls:[]};
 }});
 const url=f.groupUrl+'/sessions/'+f.session.id+'/chat';
 const run=async content=>{
  const response=await post(url,{requestId:crypto.randomUUID(),content,model,useTools:true});
  assert.equal(response.status,200);
  return streamEvents(await response.text());
 };
 const first=await run('Plan and document the delivery');
 assert.ok(first.some(([event])=>event==='workflow_planned'));
 const paused=first.find(([event])=>event==='paused')[1];
 assert.equal(paused.ticket.reason,'workflow_incomplete');
 assert.equal(paused.ticket.executionMode,'staged');
 assert.equal(first.filter(([event])=>event==='workflow_checkpoint').length,1);
 const persisted=f.app.durable.get(f.group.id,paused.ticket.taskId);
 assert.deepEqual(persisted.workflow.stages.map(stage=>stage.status),['checkpointed','pending']);
 const second=await run('Continue work');
 const finished=second.find(([event])=>event==='done')[1];
 assert.equal(finished.taskId,persisted.id);
 assert.equal(f.app.durable.get(f.group.id,persisted.id).status,'completed');
 assert.deepEqual(f.app.durable.get(f.group.id,persisted.id).workflow.stages.map(stage=>stage.summary),
  ['Requirements identified','Delivery scope documented']);
});
