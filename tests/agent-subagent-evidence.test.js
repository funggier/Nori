import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';

const tool=(name,args)=>({content:'',tool_calls:[{id:'tool-'+name,function:{name,arguments:JSON.stringify(args)}}]});
const final=content=>({content,tool_calls:[]});
const terminalChild={session:{id:'child-1',status:'idle'},ticket:{requestId:'request-1',status:'completed'},messages:[{role:'assistant',content:'Exact output verified'}]};

async function exercise({script,control}){
 const events=[];let calls=0,published=0,controllerCalls=0;
 const result=await runAgentTurn({
  modelBackend:{chat:async()=>script[Math.min(calls++,script.length-1)]},
  model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Inspect the delegated child work and report verified status'}],
  registry:{discover:()=>[],readSkill:()=>null},groupId:'fixture',sessionId:'root-1',maxRounds:7,
  needsLiveEvidence:()=>true,
  subagentControl:async(name,args)=>{controllerCalls++;return control(name,args);},
  publishResponse:content=>{published++;return {id:'milestone',content};},
  onEvent:(event,data)=>events.push({event,data})
 });
 return {result,events,calls,published,controllerCalls};
}

test('Actual child report prevents a false unattempted-evidence retry in root final answer',async()=>{
 const r=await exercise({script:[tool('nori_read_subagent',{sessionId:'child-1',requestId:'request-1'}),final('Child completed; exact report observed.')],control:()=>terminalChild});
 assert.equal(r.controllerCalls,1);
 assert.equal(r.calls,2,'Root must not re-generate merely because a Core control is outside broker trace');
 assert.equal(r.result.content,'Child completed; exact report observed.');
 assert.ok(!r.events.some(e=>e.event==='provider_retry'&&e.data.reason==='unattempted_requested_evidence'));
});

test('Child observation licenses a progress milestone without treating the child claim as a broker effect',async()=>{
 const r=await exercise({script:[tool('nori_wait_subagent',{sessionId:'child-1',requestId:'request-1'}),tool('nori_publish_response',{content:'Child completed; report observed.'}),final('Root reviewed the report.')],control:()=>terminalChild});
 assert.equal(r.published,1);
 assert.equal(r.calls,3);
 assert.equal(r.result.trace.length,0,'Core control does not fabricate external broker effect receipts');
 assert.equal(r.result.content,'Root reviewed the report.');
});

test('Controller error is an attempt, not evidence that permits a success milestone',async()=>{
 const r=await exercise({script:[tool('nori_read_subagent',{sessionId:'missing'}),tool('nori_publish_response',{content:'Incorrect success'}),final('Child could not be read; outcome unverified.')],control:()=>{throw Error('Child not found');}});
 assert.equal(r.controllerCalls,1);
 assert.equal(r.published,0);
 assert.equal(r.calls,3);
 assert.equal(r.result.content,'Child could not be read; outcome unverified.');
 assert.ok(!r.events.some(e=>e.event==='provider_retry'&&e.data.reason==='unattempted_requested_evidence'));
});
