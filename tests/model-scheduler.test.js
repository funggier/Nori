import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createModelProviders} from '../src/core/model-providers.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const gate=()=>Promise.withResolvers();
const response=value=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
test('Model scheduler preserves single default and opt-in provider pools, group cap, local cap and exact queued cancellation',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-scheduler-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir),first=store.createGroup('Single group'),second=store.createGroup('Parallel group');
 const localA=gate(),localB=gate(),enteredA=gate(),enteredB=gate(),calls=[];
 const provider=createModelProviders({store,chatGPTAuth:{visible:()=>({sharing:false})},openRouterKey:'fixture-not-real',ollama:{async chat(options){
   assert.equal(Object.hasOwn(options,'scheduling'),false);
   calls.push(options.model);
   if(options.model==='hold-a'){enteredA.resolve();await localA.promise;}
   if(options.model==='hold-b'){enteredB.resolve();await localB.promise;}
   return options.model;
 }},openRouterFetch:async(url,options)=>{
   if(url.endsWith('/key'))return response({data:{label:'fixture'}});
   if(url.endsWith('/models'))return response({data:[{id:'test/model',name:'Fixture',context_length:8192,supported_parameters:[]}]});
   calls.push('hosted');
   assert.equal(Object.hasOwn(JSON.parse(options.body),'scheduling'),false);
   return response({choices:[{message:{role:'assistant',content:'cloud'},finish_reason:'stop'}]});
 }});
 const ask=(model,group,mode='parallel',signal)=>provider.chat({model,messages:[{role:'user',content:'test'}],stream:false,scheduling:{groupId:group.id,mode},signal});
 assert.equal(provider.visible().scheduler.mode,'single');
 provider.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2,openrouter:1,opencode:1,chatgpt:1}}});
 assert.equal(provider.visible().scheduler.capacities.ollama,2);
 const a=ask('hold-a',first,'single');await enteredA.promise;
 const cancel=new AbortController();
 const blocked=ask('group-blocked',first,'single',cancel.signal);
 const b=ask('hold-b',second);await enteredB.promise;
 const third=ask('pool-blocked',second);
 const cloud=ask('openrouter://test/model',second);
 assert.equal(await cloud,'cloud');
 assert.deepEqual(calls,['hold-a','hold-b','hosted']);
 assert.throws(()=>provider.update({expectedRevision:1,provider:'scheduler',scheduler:{mode:'single'}}),/active|queue/i);
 cancel.abort();await assert.rejects(blocked,{name:'AbortError'});
 localB.resolve();assert.equal(await b,'hold-b');assert.equal(await third,'pool-blocked');
 localA.resolve();assert.equal(await a,'hold-a');
 await sleep(5);
 assert.equal(provider.visible().scheduler.runtime.active,0);
 assert.equal(provider.visible().scheduler.runtime.queued,0);
 assert.equal(store.readModelProviderSettings().scheduler.mode,'provider_parallel');
 assert.equal(createModelProviders({store,chatGPTAuth:{visible:()=>({sharing:false})},ollama:{chat:async()=>''}}).visible().scheduler.capacities.ollama,2);
 provider.update({expectedRevision:1,provider:'scheduler',scheduler:{mode:'single'}});
 assert.equal(provider.visible().scheduler.mode,'single');
});

// The same exact model must wait without consuming another configured pool slot.
test('Provider/model identity queues same model while different models and providers run independently',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-model-identity-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir),a=store.createGroup('A'),b=store.createGroup('B'),c=store.createGroup('C');
 const hold=gate(),entered=gate(),different=gate(),otherEntered=gate();const calls=[],states=[];
 const provider=createModelProviders({store,chatGPTAuth:{visible:()=>({sharing:false})},openRouterKey:'fixture-not-real',ollama:{async chat(options){calls.push(options.model);if(options.model==='same'){entered.resolve();await hold.promise;}else if(options.model==='different'){otherEntered.resolve();await different.promise;}return options.model;}},openRouterFetch:async(url)=>{
 if(url.endsWith('/key'))return response({data:{label:'fixture'}});if(url.endsWith('/models'))return response({data:[{id:'test/model',name:'Fixture',context_length:8192,supported_parameters:[]}]});calls.push('cloud');return response({choices:[{message:{role:'assistant',content:'cloud'},finish_reason:'stop'}]});}});
 provider.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2,openrouter:1}}});
 const ask=(model,group,onSchedulingState)=>provider.chat({model,messages:[{role:'user',content:'fixture'}],stream:false,scheduling:{groupId:group.id,mode:'parallel'},onSchedulingState});
 try{
 const first=ask('same',a);await entered.promise;
 const second=ask('same',b,s=>states.push(s));await sleep(20);
 assert.deepEqual(calls,['same'],'same model must remain queued while generation already active');
 assert.equal(states.at(-1)?.reason,'model_busy');assert.equal(states.at(-1)?.model,'same');
 const third=ask('different',b);await otherEntered.promise;assert.equal(await ask('openrouter://test/model',c),'cloud');
 assert.deepEqual(calls,['same','different','cloud']);assert.equal(provider.visible().scheduler.runtime.queued,1);
 different.resolve();assert.equal(await third,'different');hold.resolve();assert.equal(await first,'same');assert.equal(await second,'same');
 assert.equal(states.filter(s=>s.state==='generating').length,1);
 }finally{hold.resolve();different.resolve();}
});

 test('Ollama explicitly permits three contexts on one model without changing other providers or Single groups',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-parallel-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir),group=store.createGroup('Role parallel'),gates=[gate(),gate(),gate(),gate()];let count=0;
 const provider=createModelProviders({store,chatGPTAuth:{visible:()=>({sharing:false})},ollama:{async chat(){const index=count++;await gates[index].promise;return String(index);}}});
 provider.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:4},ollamaPerModel:3}});
 const ask=()=>provider.chat({model:'same',messages:[{role:'user',content:'test'}],stream:false,scheduling:{groupId:group.id,mode:'parallel'}});
 const requests=[ask(),ask(),ask(),ask()];
 try{await sleep(20);assert.equal(count,3);assert.equal(provider.visible().scheduler.runtime.queued,1);
 gates[0].resolve();await requests[0];await sleep(10);assert.equal(count,4);
 }finally{gates.forEach(g=>g.resolve());await Promise.allSettled(requests);}
 assert.throws(()=>provider.update({expectedRevision:1,provider:'scheduler',scheduler:{ollamaPerModel:0}}),/parallel|integer/i);
 });

 test('role lanes serialize combined Understanding and Working even when same-model Ollama parallel is three',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-lanes-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir),group=store.createGroup('Role lanes'),a=gate(),b=gate(),c=gate(),entered=[];
 const provider=createModelProviders({store,chatGPTAuth:{visible:()=>({sharing:false})},ollama:{async chat({messages}){const label=messages[0].content,slot={understand:a,work:b,talk:c}[label];entered.push(label);await slot.promise;return label;}}});
 const ask=(label,lane)=>provider.chat({model:'same',messages:[{role:'user',content:label}],stream:false,scheduling:{groupId:group.id,mode:'parallel',lane}});
 provider.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:3},ollamaPerModel:3}});
 const pending=[ask('understand','background'),ask('work','background'),ask('talk','conversation')];
 try{await sleep(20);assert.deepEqual(entered,['understand','talk']);a.resolve();await pending[0];await sleep(10);assert.deepEqual(entered,['understand','talk','work']);}
 finally{a.resolve();b.resolve();c.resolve();await Promise.allSettled(pending);}
 });
