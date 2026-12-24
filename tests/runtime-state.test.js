import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createPluginRegistry} from '../src/core/plugins.js';
import {runAgentTurn} from '../src/core/agent.js';

const plugins=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','Plugins');
const groupId='00000000-0000-4000-8000-000000000001';

test('Agent can read a bounded read-only Runtime State snapshot from Core',async()=>{
 const snapshot={group:{id:groupId,name:'Runtime Group'},
  session:{id:'00000000-0000-4000-8000-000000000002',title:'Runtime Session',status:'running',provider:'ollama',model:'qwen3:4b'},
  execution:{active:true,round:3,autoRollover:{enabled:true,thresholdPercent:85}},
  context:{liveUsage:{model:'qwen3:4b',promptTokens:6000,contextTokens:6200,estimated:false},nativeUsage:{promptTokens:6000}},
  activity:{events:[{id:12,event:'tool_result',status:'success',summary:'Read-only inspection completed'}],hasMore:false}};
 let calls=0,observed=null;
 const modelBackend={async chat({messages,tools}){
  calls++;
  if(calls===1){
   assert(tools.some(tool=>tool.function?.name==='nori_read_runtime_state'));
   return {content:'',tool_calls:[{function:{name:'nori_read_runtime_state',arguments:{}}}]};
  }
  const result=messages.find(message=>message.role==='tool'&&message.tool_name==='nori_read_runtime_state');
  assert(result,'Core read result must be returned to the model');
  observed=JSON.parse(result.content);
  return {content:'Runtime state inspected.',tool_calls:[]};
 }};
 const result=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect your runtime state.'}],
  registry:createPluginRegistry(plugins),broker:{},groupId,readRuntimeState:()=>snapshot,maxRounds:3});
 assert.equal(result.content,'Runtime state inspected.');
 assert.equal(observed.session.id,snapshot.session.id);
 assert.equal(observed.context.liveUsage.promptTokens,6000);
 assert.equal(observed.activity.events[0].summary,'Read-only inspection completed');
 assert.equal(calls,2);
});
