import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const plain=content=>({content,tool_calls:[]});
const childId='created-exact-child';
function fixture(responses,request){
 const observed=[],messages=[],steps=[];
 const run=runAgentTurn({modelBackend:{chat:async options=>{
  messages.push(structuredClone(options.messages));
  return responses.shift()??plain('Unexpected extra generation');
 }}, model:'mock',messages:[{role:'system',content:'Work from user request and actual outcomes.'},{role:'user',content:request}],registry:{discover:()=>[]},groupId:'group',sessionId:'root',needsLiveEvidence:()=>true,subagentControl:async(name,args)=>{
   observed.push({name,args});
   if(name==='nori_create_subagent')return {status:'created',session:{id:childId,title:'Child',status:'idle'}};
   if(name==='nori_start_subagent')return {status:'admitted',sessionId:childId,requestId:'ticket',ticketStatus:'running'};
   throw Error('unexpected tool');
 },onEvent:(type,data)=>steps.push({type,data}),maxRounds:8});
 return {run,observed,messages,steps};
}
test('An idle newly created child triggers a bounded final review, not automatic assignment',async()=>{
 const f=fixture([tool('nori_create_subagent',{title:'Child'}),plain('Wait while the child works.'),tool('nori_start_subagent',{sessionId:childId,content:'Write the requested JSON'}),plain('The child assignment is admitted; result not confirmed.')],'Create Child and give it a JSON writing assignment.');
 const result=await f.run;
 assert.equal(f.observed.length,2);assert.equal(f.observed[1].name,'nori_start_subagent');assert.equal(f.observed[1].args.sessionId,childId);
 assert.match(JSON.stringify(f.messages[2]),/created-exact-child/);assert.match(JSON.stringify(f.messages[2]),/not started|not launched/i);
 assert.match(result.content,/admitted/);
 assert.equal(f.steps.filter(e=>e.type==='agent_step'&&e.data.step==='review_unstarted_subagents').length,1);
});
test('Creation-only is a valid end state; no auto-start and final answer discloses idle state',async()=>{
 const f=fixture([tool('nori_create_subagent',{title:'Child'}),plain('Created.'),plain('Child created; no assignment requested.')],'Create Child only; do not start it.');
 const result=await f.run;
 assert.equal(f.observed.length,1);assert.equal(f.messages.length,3);
 assert.match(result.content,/no assignment|not started/i);
 assert.match(result.content,/Child/);
});
