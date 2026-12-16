import test from 'node:test';
import assert from 'node:assert/strict';
import {createContextTelemetry,createContextPublisher} from '../src/core/context-telemetry.js';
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
