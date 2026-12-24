import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createContextTelemetry,createContextPublisher,createContextPersister} from '../src/core/context-telemetry.js';
test('Live context includes prompt, tool schemas and incremental output; native counts reconcile without rewriting estimated Understanding',()=>{
 const understanding=['Current project knowledge'];
 const meter=createContextTelemetry({messages:[{role:'system',content:understanding[0]},{role:'user',content:'Work'}],tools:[{function:{name:'inspect'}}],understanding,windowTokens:8192,round:2});
 const start=meter.snapshot();
 assert.ok(start.promptTokens>start.understandingTokens);
 assert.equal(start.round,2);assert.equal(start.estimated,true);
 assert.equal(start.contextTokens,start.promptTokens);
 meter.append('hello world');meter.append('thinking');
 assert.ok(meter.snapshot().contextTokens>start.contextTokens);
 meter.reconcile({promptTokens:100,completionTokens:20});
 const end=meter.snapshot();
 assert.equal(end.contextTokens,120);assert.equal(end.estimated,false);
 assert.equal(end.understandingTokens,start.understandingTokens);assert.equal(end.understandingEstimated,true);
});
test('Unknown context window and image counts are not invented',()=>{
 const meter=createContextTelemetry({messages:[{role:'user',content:'Image',images:['a'.repeat(10000)]}]});
 const usage=meter.snapshot();
 assert.equal(usage.windowTokens,null);assert.equal(usage.multimodalEstimateIncomplete,true);
 assert.ok(usage.promptTokens<1000);
});

test('Core persists live Context snapshots and restores them after Store reconstruction',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-context-'));
 try{
  const store=createStore(dir),group=store.createGroup('Persistent Context'),session=store.createSession(group.id,'Active','ollama:test');
  const snapshot={provider:'ollama',model:'ollama:test',round:3,phase:'execution',promptTokens:6400,completionTokens:120,
   contextTokens:6520,understandingTokens:900,understandingEstimated:true,estimated:false,windowTokens:8192,
   windowSource:'ollama_active_runtime',basePromptTokens:6000,baseEstimated:false,freshHeadroomTokens:2192};
  const saved=store.recordLiveContext(group.id,session.id,snapshot);
  assert.equal(saved.promptTokens,6400);assert.equal(saved.recordedAt!==undefined,true);
  const restored=createStore(dir).getSession(group.id,session.id);
  assert.deepEqual(restored.lastContext,saved);
  assert.throws(()=>store.recordLiveContext(group.id,session.id,{promptTokens:1}),/Invalid live Context snapshot/);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}
});

test('Live publication retains the latest burst for polling immediately and emits one trailing update',()=>{
 let time=1000,active=true,id=0;const pending=new Map(),updates=[],events=[];
 const clock=()=>time;
 const schedule=(fn,ms)=>{pending.set(++id,{fn,at:time+ms});return id};
 const cancel=key=>pending.delete(key);
 const advance=ms=>{time+=ms;for(const [key,item] of [...pending])if(item.at<=time){pending.delete(key);item.fn();}};
 const p=createContextPublisher({clock,schedule,cancel,active:()=>active,update:x=>updates.push(x),emit:x=>events.push(x)});
 p.publish(1,true);advance(10);p.publish(2);advance(10);p.publish(3);
 assert.deepEqual(updates,[1,2,3]);assert.deepEqual(events,[1]);assert.equal(pending.size,1);
 advance(130);assert.deepEqual(events,[1,3]);
 p.publish(4);p.publish(5,true);assert.deepEqual(events,[1,3,5]);assert.equal(pending.size,0);
 p.publish(6);p.close();advance(500);assert.deepEqual(events,[1,3,5]);assert.equal(pending.size,0);
 const q=createContextPublisher({clock,schedule,cancel,active:()=>active,update:x=>updates.push(x),emit:x=>events.push(x)});
 q.publish(7,true);q.publish(8);active=false;advance(500);
 assert.equal(events.at(-1),7);q.publish(9);assert.equal(updates.at(-1),8);q.close();
});

test('Durable Context persistence is throttled independently from live UI publication and flushes the final snapshot',()=>{
 let time=0;const writes=[];
 const persister=createContextPersister({persist:snapshot=>writes.push({...snapshot}),interval:2000,tokenDelta:128,clock:()=>time});
 const base={provider:'ollama',model:'qwen3:4b',round:1,phase:'execution',promptTokens:1000,completionTokens:0,
  contextTokens:1000,understandingTokens:200,estimated:true,windowTokens:8192,windowSource:'ollama_active_runtime'};
 assert.equal(persister.publish(base),true,'first live snapshot is durable immediately');
 time=150;
 assert.equal(persister.publish({...base,contextTokens:1100}),false,'small deltas inside the interval do not write');
 time=300;
 assert.equal(persister.publish({...base,contextTokens:1200}),true,'material token growth can persist before the interval');
 time=450;
 assert.equal(persister.publish({...base,contextTokens:1220,estimated:false}),true,'native usage reconciliation persists immediately');
 time=600;
 const final={...base,contextTokens:1250,estimated:false};
 assert.equal(persister.flush(final),true,'final snapshot is always persisted');
 assert.equal(persister.flush(final),false,'an identical final snapshot is not written twice');
 time=2700;
 assert.equal(persister.publish({...final,contextTokens:1260}),true,'the maximum persistence interval is honored');
 assert.deepEqual(writes.map(item=>item.contextTokens),[1000,1200,1220,1250,1260]);
});
test('Context persistence retries after a transient storage failure',()=>{
 let fail=true,writes=0;
 const persister=createContextPersister({persist:()=>{if(fail)return false;writes++;return true;},clock:()=>1000});
 const snapshot={provider:'ollama',model:'qwen3:4b',round:1,phase:'execution',contextTokens:1000,understandingTokens:200,
  estimated:true,windowTokens:8192,windowSource:'ollama_active_runtime'};
 assert.equal(persister.publish(snapshot),false);
 fail=false;
 assert.equal(persister.publish(snapshot),true);
 assert.equal(writes,1);
});
