import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {executionContextWindow} from '../src/core/context-budget.js';
import {foregroundModelSignal} from '../src/core/model-providers.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const tool=(name,args)=>({role:'assistant',content:'',tool_calls:[{function:{name,arguments:args}}]});
const analysis={interpretation:'Inspect fixtures',goal:'Inspect two fixtures',context:'Original request retained',
 uncertainty:'Check receipts',approach:'Inspect with tools',continuation:false,answerFirst:false,evidenceRequired:true};
const events=(output,kind)=>[...output.matchAll(new RegExp('event: '+kind+'\\s+data: (.+)','g'))].map(m=>JSON.parse(m[1]));

test('The execution budget respects a smaller operator request, smaller runtime, configured-only or unknown size; cloud ignores Ollama override',()=>{
 assert.deepEqual(executionContextWindow({configured:16384,reported:32768}),{configuredWindowTokens:16384,reportedWindowTokens:32768,windowTokens:16384,windowSource:'operator_requested'});
 assert.equal(executionContextWindow({configured:32768,reported:16384}).windowTokens,16384);
 assert.equal(executionContextWindow({configured:16384,reported:null}).windowSource,'operator_requested');
 assert.equal(executionContextWindow({configured:null,reported:8192}).windowTokens,8192);
 assert.equal(executionContextWindow({configured:null,reported:null}).windowTokens,null);
 assert.deepEqual(executionContextWindow({provider:'openrouter',configured:16384,reported:65536}),{configuredWindowTokens:null,reportedWindowTokens:65536,windowTokens:65536,windowSource:'openrouter_model_catalog'});
});

test('Foreground Ollama inherits caller cancellation; hosted still has its bounded analysis deadline',async t=>{
 const parent=new AbortController(),real=AbortSignal.timeout.bind(AbortSignal);
 const deadlines=t.mock.method(AbortSignal,'timeout',ms=>real(ms===120000?10:ms));
 assert.equal(foregroundModelSignal('fixture',parent.signal),parent.signal);
 assert.equal(deadlines.mock.callCount(),0);
 const cloud=foregroundModelSignal('openrouter://fixture',parent.signal);
 await new Promise(resolve=>setTimeout(resolve,30));
 assert.ok(cloud.aborted);assert.equal(cloud.reason.name,'TimeoutError');assert.equal(parent.signal.aborted,false);
 assert.equal(deadlines.mock.calls[0].arguments[0],120000);
 parent.abort();assert.equal(foregroundModelSignal('fixture',parent.signal).reason.name,'AbortError');
});

for(const reported of [32768,null])test('Ollama wire settings survive two same-Session renewals when runtime reports '+reported,async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-round-settings-'));
 const model='round-settings:fixture',calls=[],reads=[];
 // Accelerate only the old hardcoded 120s deadline, not Ollama's configured
 // transport timeout. A slow structured response must not be cut off by it.
 const realTimeout=AbortSignal.timeout.bind(AbortSignal);
 const deadlines=t.mock.method(AbortSignal,'timeout',ms=>realTimeout(ms===120000?10:ms));
 let action=0,app,group,session,sibling,base,backendError=null,checked=false;
 const patch=async(url,body,method='PATCH')=>fetch(base+url,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const server=http.createServer(async(req,res)=>{
  try{
   let raw='';for await(const chunk of req)raw+=chunk;
   const body=raw?JSON.parse(raw):{};
   const send=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value)+'\n');};
   if(req.url==='/api/tags')return send({models:[{name:model}]});
   if(req.url==='/api/show')return send({thinking:{values:['low','high']},capabilities:['completion','tools','thinking']});
   if(req.url==='/api/ps')return send({models:reported?[{name:model,context_length:reported}]:[]});
   assert.equal(req.url,'/api/chat');
   const system=body.messages[0].content;
   let message,usage=2500,phase;
   if(system.includes('pre-action Understanding Analysis module')){
    phase='analysis';message={role:'assistant',content:JSON.stringify(analysis)};
   }else if(system.includes('Maintain the CURRENT understanding')){
    phase='consolidation';message={role:'assistant',content:JSON.stringify({summary:'Inspected two fixtures; retain observed results only.',nextSteps:[],userQuotes:[]})};
   }else if(system.includes('Nori Context handoff synthesis')){
    phase='handoff';message={role:'assistant',content:JSON.stringify({progress:'Observed fixture read, preserve the evidence',nextStep:'Check remaining authorized fixture',uncertainties:'Do not repeat settled reads'})};
   }else if(!body.tools?.length){
    phase='plain';message={role:'assistant',content:'Plain answer'};
   }else{
    phase='action';action++;
    if(action===1)message=tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
    else if(action===2)message=tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:path.join(root,'first')}});
    else if(action===3||action===5){
     usage=15000;
     message=tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:path.join(root,'discarded-'+action)}});
    }else if(action===4){
     assert.match(system,/preceding unexecuted tool proposal was discarded/);
     // An idle sibling Session cannot race the Group-wide Chat policy.
     const prefix='/api/groups/'+group.id;
     for(const body of [{contextWindow:4096},{model:'other',thinkMode:'off',useTools:false},{agentRoundLimit:1},{agentToolCallLimit:1}])
      assert.equal((await patch(prefix+'/sessions/'+sibling.id,body)).status,409);
     assert.equal((await patch(prefix+'/sessions/'+sibling.id+'/auto-rollover',{enabled:false,expectedRevision:0},'PUT')).status,409);
     const current=app.store.getWorkspace(group.id);
     assert.equal((await patch(prefix+'/workspace',{expectedRevision:current.revision,contextWindow:4096},'PUT')).status,409);
     assert.equal(current.contextWindow,16384);assert.equal(current.reasoningEffort,'high');
     checked=true;
     message=tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:path.join(root,'second')}});
    }else{
     assert.equal(action,6);assert.match(system,/2 settled broker receipts/);
     message={role:'assistant',content:'Two fixture checks completed',tool_calls:[]};
    }
   }
   if(phase==='analysis'||phase==='consolidation')await new Promise(resolve=>setTimeout(resolve,35));
   calls.push({phase,model:body.model,options:body.options,think:body.think,tools:body.tools?.map(t=>t.function.name)??[]});
   send({message,done:true,done_reason:'stop',prompt_eval_count:usage,eval_count:20});
  }catch(error){backendError=error;res.statusCode=500;res.end(JSON.stringify({error:error.message}));}
 });
 await listenFetchSafe(server);
 const adapter={
   async listLocalComputerTools(){return [{name:'git_status',description:'Read fixture status',inputSchema:{type:'object',properties:{repo_path:{type:'string'}},required:['repo_path']},metadata:{family:'git',safety:'read-only'}}];},
   async invokeLocalComputer(name,args){assert.equal(name,'git_status');reads.push(args.repo_path);return {content:[{type:'text',text:JSON.stringify({status:'fixture read',path:args.repo_path})}]};}
 };
 app=createApp({dataDir:path.join(root,'Data'),ollamaUrl:'http://127.0.0.1:'+server.address().port,toolAdapter:adapter,enableAutomaticMemory:false});
 t.after(async()=>{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  if(server.listening)await new Promise(resolve=>server.close(resolve));
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 });
 await listenFetchSafe(app.server);base='http://127.0.0.1:'+app.server.address().port;
 group=app.store.createGroup('Context policy');session=app.store.createSession(group.id,'Current',model);sibling=app.store.createSession(group.id,'Idle sibling',model);
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 const prefix='/api/groups/'+group.id,route=prefix+'/sessions/'+session.id;
 const configured=await patch(prefix+'/sessions/'+session.id,{model,thinkMode:'on',reasoningEffort:'high',contextWindow:16384,useTools:true,agentRoundLimit:10,agentToolCallLimit:3});
 assert.equal(configured.status,200,await configured.text());
 const before=app.store.getWorkspace(group.id);
 const response=await patch(route+'/chat',{requestId:crypto.randomUUID(),content:'Inspect two fixture directories',maxTokens:512},'POST');
 assert.equal(response.status,200);
 const output=await response.text();
 assert.ifError(backendError);
 assert.match(output,/event: done/);
 assert.equal(checked,true);
 const renewals=events(output,'round_continued');
 assert.equal(renewals.length,2);
 for(const entry of renewals){
  assert.equal(entry.sessionId,session.id);assert.equal(entry.windowTokens,16384);
  assert.equal(entry.configuredWindowTokens,16384);assert.equal(entry.reportedWindowTokens,reported);
  assert.equal(entry.windowSource,'operator_requested');
 }
 assert.deepEqual(reads,[path.join(root,'first'),path.join(root,'second')]);
 assert.deepEqual(calls.map(x=>x.phase),['analysis','action','action','action','handoff','action','action','handoff','action','consolidation']);
 for(const call of calls){
  assert.equal(call.model,model);assert.equal(call.options.num_ctx,16384);
  if(call.phase==='action'){assert.equal(call.think,'high');assert.equal(call.options.num_predict,512);assert.ok(call.tools.includes('nori_find_tools'));}
  else{assert.equal(call.think,false);assert.equal(call.tools.length,0);}
 }
 const stored=app.store.getSession(group.id,session.id);
 assert.equal(stored.lastContext.round,3);assert.equal(stored.lastContext.windowTokens,16384);
 assert.equal(stored.lastContext.configuredWindowTokens,16384);assert.equal(stored.lastContext.reportedWindowTokens,reported);
 assert.equal(stored.thinkMode,'on');assert.equal(stored.reasoningEffort,'high');assert.equal(stored.model,model);assert.equal(stored.useTools,true);
 assert.equal(app.store.getWorkspace(group.id).revision,before.revision);
 assert.equal(app.store.getWorkspace(group.id).agentRoundLimit,10);assert.equal(app.store.getWorkspace(group.id).agentToolCallLimit,3);
 assert.equal(app.store.listSessions(group.id).length,2);
 // The user can change the policy normally after the interaction ends.
 const after=await patch(prefix+'/sessions/'+sibling.id,{contextWindow:null,thinkMode:'off',useTools:false});
 assert.equal(after.status,200,await after.text());
 assert.equal(app.store.getSession(group.id,session.id).contextWindow,null);
 const beforePlain=calls.length;
 const plain=await patch(route+'/chat',{requestId:crypto.randomUUID(),content:'A plain question with tools off',maxTokens:128},'POST');
 assert.equal(plain.status,200);
 const plainOutput=await plain.text();assert.match(plainOutput,/event: done/);assert.doesNotMatch(plainOutput,/event: round_continued/);
 assert.ifError(backendError);
 const newCalls=calls.slice(beforePlain);
 assert.deepEqual(newCalls.map(x=>x.phase),['analysis','plain','consolidation']);
 assert.deepEqual(newCalls.map(x=>x.phase),['analysis','plain','consolidation']);
 for(const call of newCalls.slice(0,2))
  assert.equal(Object.hasOwn(call.options,'num_ctx'),false,'Blank setting keeps provider-default behavior for pre-action Analysis and Main Chat');
 if(reported!==null)
  assert.equal(newCalls[2].options.num_ctx,reported,'Auxiliary consolidation preserves the active Runtime allocation reported by Main Chat');
 else
  assert.equal(Object.hasOwn(newCalls[2].options,'num_ctx'),false,'Unknown Runtime allocation leaves provider default unchanged');
 for(const call of newCalls){assert.equal(call.think,false);assert.equal(call.tools.length,0);}
 assert.equal(newCalls[1].options.num_predict,128);
 assert.equal(deadlines.mock.calls.filter(c=>c.arguments[0]===120000).length,0,'Foreground Ollama must not receive the hidden deadline');
});
