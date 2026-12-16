import test from 'node:test';
import assert from 'node:assert/strict';
import {createContextTelemetry} from '../src/core/context-telemetry.js';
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
