import test from 'node:test';
import assert from 'node:assert/strict';
import {createSafeSuspension} from '../src/core/safe-suspension.js';
import {runAgentTurn} from '../src/core/agent.js';
import path from 'node:path';

test('pause interrupts model generation without aborting the work signal',async()=>{
 const suspension=createSafeSuspension();
 const work=new AbortController();
 let observed=false;
 const result=await suspension.watchGeneration(work.signal,async signal=>new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>{observed=true;reject(signal.reason)},{once:true});
  setTimeout(()=>resolve('late model result'),1000);
  setTimeout(()=>suspension.requestPause(),5);
 }));
 assert.deepEqual(result,{suspended:true});
 assert.equal(observed,true);
 assert.equal(work.signal.aborted,false);
 assert.equal(suspension.requested,true);
 assert.equal(suspension.markSuspended({rounds:1}),true);
 assert.equal(suspension.snapshot().state,'suspended');
});

test('pause requested during an operation does not cancel that operation',async()=>{
 const suspension=createSafeSuspension();
 let settled=false;
 const operation=(async()=>{await new Promise(resolve=>setTimeout(resolve,10));settled=true;return 'receipt';})();
 suspension.requestPause();
 assert.equal(await operation,'receipt');
 assert.equal(settled,true);
 assert.equal(suspension.markSuspended({receipt:'receipt'}),true);
});

test('force stop is distinct from safe suspension',()=>{
 const suspension=createSafeSuspension();
 suspension.forceStop();
 assert.equal(suspension.snapshot().state,'force_stopped');
 assert.equal(suspension.requestPause().accepted,false);
});

test('pause during an asynchronous context-continuation decision remains Safe Suspension', {timeout:5000}, async()=>{
 const suspension=createSafeSuspension();
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const modelBackend={async chat(options){
  options.onUsage?.({promptTokens:32,completionTokens:8});
  return {content:'',tool_calls:[{function:{name:'nori_continue_execution',
   arguments:{progress:'Current work is checkpointed',nextStep:'Continue the remaining inspection'}}}]};
 }};
 const pending=runAgentTurn({
  modelBackend,model:'fixture',
  messages:[{role:'system',content:'Continue the requested work safely.'},{role:'user',content:'Continue the inspection.'}],
  registry:{discover:()=>[]},broker:null,groupId:'fixture',
  suspension,allowEmptyContinuation:true,maxRounds:3,
  beforeToolRound:async()=>{
   entered.resolve();
   await release.promise;
   return null;
  }
 });
 await entered.promise;
 suspension.requestPause();
 release.resolve();
 const result=await pending;
 assert.equal(result.reason,'suspended');
 assert.equal(suspension.requested,true);
});

test('pause during output-limit continuation remains Safe Suspension', {timeout:5000}, async()=>{
 const suspension=createSafeSuspension();
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const modelBackend={async chat(options){
  options.onUsage?.({promptTokens:32,completionTokens:0});
  return {content:'Incomplete draft',tool_calls:[],finishReason:'length'};
 }};
 const pending=runAgentTurn({
  modelBackend,model:'fixture',
  messages:[{role:'system',content:'Continue the requested work safely.'},{role:'user',content:'Continue the inspection.'}],
  registry:{discover:()=>[]},broker:null,groupId:'fixture',
  suspension,allowEmptyContinuation:true,maxRounds:3,
  beforeToolRound:async()=>{
   entered.resolve();
   await release.promise;
   return null;
  }
 });
 await entered.promise;
 suspension.requestPause();
 release.resolve();
 const result=await pending;
 assert.equal(result.reason,'suspended');
 assert.equal(suspension.requested,true);
});

test('pause waits for an admitted exact-file read and does not return through the direct-file shortcut', {timeout:5000}, async()=>{
 const suspension=createSafeSuspension();
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const filename=path.resolve('safe-suspension-exact-file.txt');
 const request='Please first give a short preliminary answer, then read `'+filename+'` and show the exact text contents, and only read this one file.';
 const tool={name:'read_text_file',description:'Read one text file',
  inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},
  metadata:{safety:'read-only',family:'filesystem'}};
 const plugin={id:'LocalComputer',name:'Local Computer',description:'Local filesystem tools'};
 const broker={
  async tools(_groupId,query){assert.equal(query,'read_text_file');return [tool];},
  async prepare(_groupId,name,args){return {plugin:'Local Computer',toolName:name,ticketId:'read-ticket',
   risk:'read-only',requiresConfirmation:false,permission:'allow',arguments:args};},
  async execute(){
   entered.resolve();
   await release.promise;
   return {success:true,toolName:'read_text_file',actionId:'read-receipt',
    result:{content:[{type:'text',text:'Exact fixture file contents'}]}};
  },
  discard(){}
 };
 let modelCalls=0;
 const modelBackend={async chat(){
  modelCalls++;
  return {content:'I will inspect the named file first.',tool_calls:[]};
 }};
 const pending=runAgentTurn({
  modelBackend,model:'fixture',
  messages:[{role:'system',content:'Use the exact named file and preserve its contents.'},{role:'user',content:request}],
  registry:{discover:()=>[plugin]},broker,groupId:'fixture',
  isPluginEnabled:()=>true,
  prepareAnswerFirst:async()=>true,
  publishResponse:()=>({id:'preliminary-answer'}),
  suspension,maxRounds:4
 });
 await entered.promise;
 suspension.requestPause();
 release.resolve();
 const result=await pending;
 assert.equal(modelCalls,1,'The direct file path must not start another model round');
 assert.equal(result.reason,'suspended');
 assert.equal(result.trace.length,1);
 assert.equal(result.trace[0].status,'success','The admitted read must settle before suspension');
 assert.equal(result.trace[0].readOnly,true);
});

test('parent cancellation supersedes a pending Safe Suspension request',async()=>{
 const suspension=createSafeSuspension();
 const parent=new AbortController();
 const entered=Promise.withResolvers();
 const reason=Object.assign(new Error('Parent cancellation'),{name:'AbortError'});
 const pending=suspension.watchGeneration(parent.signal,async signal=>{
  entered.resolve();
  await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 });
 await entered.promise;
 assert.equal(suspension.requestPause().accepted,true);
 parent.abort(reason);
 await assert.rejects(pending,error=>error===reason);
 assert.equal(suspension.state,'force_stopped');
 assert.equal(suspension.suspended,false);
});

test('an already-aborted parent prevents a new generation from starting',async()=>{
 const suspension=createSafeSuspension();
 const parent=new AbortController();
 const reason=Object.assign(new Error('Parent already cancelled'),{name:'AbortError'});
 parent.abort(reason);
 let invoked=false;
 await assert.rejects(suspension.watchGeneration(parent.signal,async()=>{invoked=true;}),error=>error===reason);
 assert.equal(invoked,false);
});

test('parent cancellation after generation resolution still wins over Safe Suspension',async()=>{
 const suspension=createSafeSuspension();
 const parent=new AbortController();
 const reason=Object.assign(new Error('Parent cancelled during completion'),{name:'AbortError'});
 await assert.rejects(suspension.watchGeneration(parent.signal,async()=>{
  queueMicrotask(()=>parent.abort(reason));
  return 'finished';
 }),error=>error===reason);
 assert.equal(suspension.state,'force_stopped');
});

test('a force-stopped suspension cannot start another generation',async()=>{
 const suspension=createSafeSuspension();
 suspension.forceStop();
 let invoked=false;
 await assert.rejects(suspension.watchGeneration(undefined,async()=>{invoked=true;}),error=>error.code==='SAFE_SUSPENSION');
 assert.equal(invoked,false);
});

test('an auxiliary steering cancellation does not become a parent force stop',async()=>{
 const suspension=createSafeSuspension();
 const parent=new AbortController();
 const steering=new AbortController();
 const reason=Object.assign(new Error('New steering input'),{name:'AbortError'});
 const pending=suspension.watchGeneration(parent.signal,signal=>new Promise((resolve,reject)=>{
  const combined=AbortSignal.any([signal,steering.signal]);
  combined.addEventListener('abort',()=>reject(combined.reason),{once:true});
 }));
 steering.abort(reason);
 await assert.rejects(pending,error=>error===reason);
 assert.equal(suspension.state,'running');
 assert.equal(suspension.requested,false);
});
