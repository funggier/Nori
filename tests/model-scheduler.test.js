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
