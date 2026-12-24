import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {createStore} from '../src/core/storage.js';
import {summarizeContext} from '../src/core/context-budget.js';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-context-handoff-'));
const req=(base,method,url,body)=>fetch(base+url,{method,
  ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
const close=async(app,dir)=>{
  await new Promise(resolve=>app.server.close(resolve));
  await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
};

test('Context usage estimates are advisory, avoid claiming an accurate model tokenizer',()=>{
  const result=summarizeContext({messages:[{role:'user',content:'สวัสดีครับ'.repeat(6000)}],
    systemPrompt:'a system message',windowTokens:1024,
    lastUsage:{promptTokens:1234,completionTokens:15,source:'ollama_native'}});
  assert.equal(result.kind,'advisory');
  assert.equal(result.estimateIsTokenizerAccurate,false);
  assert.equal(result.status,'over_target');
  assert.equal(result.configuredWindowTokens,1024);
  assert.equal(result.lastOllamaUsage.promptTokens,1234);
  assert.equal(summarizeContext({messages:[],systemPrompt:''}).status,'unknown');
});

test('Handoff creates a clean Session and preserves other Sessions, global memory and group Tool boundaries',()=>{
  const dir=temp(),store=createStore(path.join(dir,'Data'));
  try {
    const g=store.createGroup('Handoff Group'),other=store.createGroup('Other Group');
    const s=store.createSession(g.id,'Original','model-a');
    store.updateSession(g.id,s.id,{contextWindow:8192,useTools:false,thinkMode:'off'});
    store.addMessage(g.id,s.id,'user','secret prior question');
    store.addMessage(g.id,s.id,'assistant','prior answer');
    store.recordContextUsage(g.id,s.id,{model:'model-a',promptTokens:100,completionTokens:22});
    const next=store.createHandoffSession(g.id,s.id,{summary:'Human reviewed current findings',taskId:null});
    assert.notEqual(s.id,next.id);
    assert.equal(store.messages(g.id,next.id).length,0);
    assert.equal(store.messages(g.id,s.id).length,2);
    assert.equal(next.handoff.sourceSessionId,s.id);
    assert.equal(next.handoff.summary,'Human reviewed current findings');
    assert.equal(store.getSession(g.id,s.id).contextHandoffCount,1);
    assert.equal(store.getSession(g.id,next.id).contextHandoffCount,1);
    const compacted=store.recordContextHandoff(g.id,next.id,'round:42:compact');
    const duplicate=store.recordContextHandoff(g.id,next.id,'round:42:compact');
    assert.equal(compacted.count,2);assert.equal(duplicate.count,2);assert.equal(duplicate.duplicate,true);
    assert.equal(store.getSession(g.id,next.id).contextHandoffCount,2);
    assert.equal(createStore(path.join(dir,'Data')).getSession(g.id,next.id).contextHandoffCount,2,'Context Handoff count survives reopening Storage');
    assert.equal(next.contextWindow,8192);
    assert.equal(next.useTools,false);
    assert.equal(next.thinkMode,'off');
    assert.equal(next.lastUsage,null);
    assert.equal(store.getSession(g.id,next.id).handoff.summary,'Human reviewed current findings');
    assert.equal(store.listSessions(other.id).length,0);
    assert.throws(()=>store.getSession(other.id,next.id),e=>e.status===404);
  }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
});

test('Handoff HTTP requires consent, current revisions, same Group Task and safe checkpoint',async()=>{
  const dir=temp();const model={base:'fake://',async models(){return[]},async chat(){return 'okay'}};
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:model,enableAutomaticMemory:false});
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  try{
    const g=app.store.createGroup('Main'),b=app.store.createGroup('Another');
    const s=app.store.createSession(g.id,'Earlier','mock');
    const task=app.durable.create(g.id,{goal:'Finish local app',sessionId:s.id,steps:['Build']});
    const other=app.durable.create(b.id,{goal:'Other group task'});
    const url='/api/groups/'+g.id+'/sessions/'+s.id+'/handoff';
    const data={confirmed:true,expectedSourceUpdatedAt:s.updatedAt,
      summary:'Operator checked the old answers',taskId:task.id,expectedTaskRevision:task.revision};
    let res=await req(base,'POST',url,{...data,confirmed:false});
    assert.equal(res.status,400);
    res=await req(base,'POST',url,{...data,expectedSourceUpdatedAt:'stale'});
    assert.equal(res.status,409);
    res=await req(base,'POST',url,{...data,taskId:other.id});
    assert.equal(res.status,404);
    res=await req(base,'POST',url,{...data,expectedTaskRevision:666});
    assert.equal(res.status,409);
    const running=app.durable.startTurn(g.id,task.id,s.id);
    res=await req(base,'POST',url,{...data,expectedTaskRevision:running.task.revision});
    assert.equal(res.status,409);
    app.durable.finishTurn(g.id,task.id,running.runId);
    const ready=app.durable.get(g.id,task.id);
    res=await req(base,'POST',url,{...data,expectedTaskRevision:ready.revision});
    assert.equal(res.status,201);
    const result=await res.json();
    // A repeated click with the same source revision is not another handoff.
    const replay=await req(base,'POST',url,{...data,expectedTaskRevision:ready.revision});
    assert.equal(replay.status,409);
    assert.equal(result.session.handoff.taskId,task.id);
    assert.equal(result.session.handoff.taskRevision,ready.revision);
    assert.equal(app.durable.listForSession(g.id,s.id).length,0);
    assert.equal(app.durable.listForSession(g.id,result.session.id).length,1);
    assert.equal(result.session.contextHandoffCount,1);
    const refreshed=await req(base,'GET','/api/groups/'+g.id+'/sessions/'+result.session.id);
    const refreshedData=await refreshed.json();
    assert.equal(refreshedData.workItems[0].goal,'Finish local app');
    assert.equal(refreshedData.contextHandoffCount,1);
    assert.equal(app.store.messages(g.id,result.session.id).length,0);
    assert.equal(app.durable.list(g.id).length,1);
    assert.equal(app.store.listSessions(g.id).length,2);
    // A successfully saved handoff may be read after process reconstruction.
    assert.equal(createStore(app.store.baseDir).getSession(g.id,result.session.id).handoff.taskId,task.id);
    const deleteSource=await req(base,'DELETE','/api/groups/'+g.id+'/sessions/'+s.id,{permanent:true,confirmTitle:s.title});
    assert.equal(deleteSource.status,200);
    assert.equal(app.durable.listForSession(g.id,result.session.id).length,1);
    const deleteSuccessor=await req(base,'DELETE','/api/groups/'+g.id+'/sessions/'+result.session.id,{permanent:true,confirmTitle:result.session.title});
    assert.equal(deleteSuccessor.status,200);
    assert.equal(app.durable.list(g.id).length,0);
  }finally{await close(app,dir)}
});

test('Context API and Ollama telemetry persist real counts and num_ctx; handoff Task auto-bootstrap stays operator-confirmed',async()=>{
  const dir=temp(),calls=[];
  const model={base:'fake://',async models(){return[{id:'mock',name:'mock'}]},
    async chat(payload){
      calls.push(payload);
      payload.onUsage?.({promptTokens:456,completionTokens:78});
      return 'Test provider completed';
    }};
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:model,enableAutomaticMemory:false});
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  try{
    const g=app.store.createGroup('Context Check');
    const source=app.store.createSession(g.id,'Original','mock');
    app.store.updateSession(g.id,source.id,{contextWindow:8192,useTools:false});
    const fresh=app.store.getSession(g.id,source.id);
    const task=app.durable.create(g.id,{goal:'Continue after handoff',sessionId:source.id,steps:['Wait for user proof']});
    const res=await req(base,'POST','/api/groups/'+g.id+'/sessions/'+source.id+'/handoff',
      {confirmed:true,expectedSourceUpdatedAt:fresh.updatedAt,summary:'Continue with existing approved Task only',
        taskId:task.id,expectedTaskRevision:task.revision});
    assert.equal(res.status,201);
    const migrated=(await res.json()).session;
    const contextUrl='/api/groups/'+g.id+'/sessions/'+migrated.id+'/context';
    let ctx=await(await req(base,'GET',contextUrl)).json();
    assert.equal(ctx.context.configuredWindowTokens,8192);
    assert.equal(ctx.context.lastOllamaUsage,null);
    const chat=await req(base,'POST','/api/groups/'+g.id+'/sessions/'+migrated.id+'/chat',
      {content:'Please summarize our goal, do not use tools',model:'mock',useTools:false});
    assert.equal(chat.status,200);
    const stream=await chat.text();
    assert.match(stream,/event: done/);
    assert.match(stream,/context_usage/);
    assert.equal(calls.length,1);
    assert.equal(calls[0].numCtx,8192);
    assert.match(calls[0].messages[0].content,/Continue after handoff/);
    assert.match(calls[0].messages[0].content,/Operator-supplied summary/);
    const t=app.durable.get(g.id,task.id);
    assert.equal(t.status,'paused');
    assert.equal(t.actions.length,0);
    assert.equal(t.steps[0].status,'pending');
    ctx=await(await req(base,'GET',contextUrl)).json();
    assert.equal(ctx.context.lastOllamaUsage.promptTokens,456);
    assert.equal(ctx.context.lastOllamaUsage.completionTokens,78);
    const persisted=createStore(app.store.baseDir).getSession(g.id,migrated.id);
    assert.equal(persisted.lastUsage.source,'ollama_native');
    const invalid=await req(base,'PATCH','/api/groups/'+g.id+'/sessions/'+migrated.id,
      {contextWindow:300});
    assert.equal(invalid.status,400);
  }finally{await close(app,dir)}
});

test('Uncertain Tool outcomes prevent handoff and never create a new Session',async()=>{
  const dir=temp(),model={base:'fake://',async models(){return[]},async chat(){return ''}};
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(dir,'Data'),modelBackend:model,enableAutomaticMemory:false});
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  try{
    const g=app.store.createGroup('Uncertain');
    const s=app.store.createSession(g.id,'Original','mock');
    const t=app.durable.create(g.id,{goal:'Inspect side effects'});
    const run=app.durable.startTurn(g.id,t.id,s.id);
    const a=app.durable.beforeAction(g.id,t.id,run.runId,{pluginId:'LocalComputer',
      toolName:'write_file',args:{path:'x'},risk:'write'});
    app.durable.actionState(g.id,t.id,run.runId,a.id,'dispatching');
    app.durable.actionState(g.id,t.id,run.runId,a.id,'uncertain');
    const current=app.durable.get(g.id,t.id);
    const res=await req(base,'POST','/api/groups/'+g.id+'/sessions/'+s.id+'/handoff',
      {confirmed:true,summary:'Uncertain write must be reconciled',taskId:t.id,
        expectedTaskRevision:current.revision,expectedSourceUpdatedAt:s.updatedAt});
    assert.equal(res.status,409);
    assert.equal(app.store.listSessions(g.id).length,1);
  }finally{await close(app,dir)}
});