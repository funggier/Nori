import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';

const publishCall=()=>({content:'',tool_calls:[{id:'publish',function:{name:'nori_publish_response',arguments:JSON.stringify({content:'The task is complete.'})}}]});
const finalReply={content:'The request remains unverified; no tool result was obtained.',tool_calls:[]};

test('Evidence-required turns cannot publish a milestone before an observed tool outcome',async()=>{
 const requests=[];let published=0;
 const modelBackend={chat:async options=>{
  requests.push(options);
  if(requests.length===1)return publishCall();
  const feedback=requests[1].messages.find(message=>message.role==='tool')?.content??'';
  assert.match(feedback,/requires live evidence/i);
  assert.match(feedback,/cannot be published/i);
  return finalReply;
 }};
 const result=await runAgentTurn({modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Inspect the live system'}],
  registry:{discover:()=>[],readSkill:()=>null},groupId:'fixture',maxRounds:3,
  needsLiveEvidence:()=>true,publishResponse:()=>{published++;return {id:'milestone'};}});
 assert.equal(published,0,'A milestone must not be persisted without evidence');
 assert.match(result.content,/remains unverified/);
 assert.equal(requests.length,3);
});

test('A real successful tool outcome unlocks an evidence-required response milestone',async()=>{
 const requests=[];let published=0,executed=0;
 const entry={id:'LocalComputer',name:'LocalComputer',capabilities:{skill:true,tools:true}};
 const fileTool={name:'read_text_file',description:'Read a text file',inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},metadata:{family:'filesystem',safety:'read-only'}};
 const broker={
  tools:async()=>[fileTool],
  prepare:async(_group,name,args)=>({toolName:name,arguments:args,ticketId:'read-ticket',risk:'read-only',permission:'allow',requiresConfirmation:false}),
  execute:async()=>{executed++;return {success:true,toolName:'read_text_file',actionId:'read-action',result:{content:[{type:'text',text:'OBSERVED-FILE-CONTENT'}]}};}
 };
 const modelBackend={chat:async options=>{
  requests.push(options);
  const toolMessages=options.messages.filter(message=>message.role==='tool');
  if(toolMessages.length===0)return {content:'',tool_calls:[{id:'find',function:{name:'nori_find_tools',arguments:JSON.stringify({pluginId:'LocalComputer',query:'read_text_file'})}}]};
  if(toolMessages.length===1)return {content:'',tool_calls:[{id:'read',function:{name:'nori_use_tool',arguments:JSON.stringify({pluginId:'LocalComputer',name:'read_text_file',arguments:{path:'fixture.txt'}})}}]};
  if(toolMessages.length===2)return publishCall();
  return {content:'The file content was observed and the milestone was delivered.',tool_calls:[]};
 }};
 const result=await runAgentTurn({modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Inspect the live file'}],
  registry:{discover:()=>[entry],readSkill:()=>({...entry,content:'# LocalComputer'})},broker,groupId:'fixture',maxRounds:5,
  needsLiveEvidence:()=>true,publishResponse:content=>{published++;return {id:'milestone',content};}});
 assert.equal(executed,1);
 assert.equal(published,1,'The observed tool result should unlock the milestone');
 assert.match(result.content,/milestone was delivered/);
 assert.ok(requests[2].messages.some(message=>message.role==='tool'&&message.content.includes('OBSERVED-FILE-CONTENT')));
});

test('An explicitly requested answer-first preliminary milestone remains permitted before evidence',async()=>{
 const requests=[];let published=0;
 const modelBackend={chat:async options=>{
  requests.push(options);
  return requests.length===1?publishCall():finalReply;
 }};
 const result=await runAgentTurn({modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Check this and give me a preliminary answer first'}],
  registry:{discover:()=>[],readSkill:()=>null},groupId:'fixture',maxRounds:3,
  prepareAnswerFirst:async()=>true,needsLiveEvidence:()=>true,
  publishResponse:content=>{published++;return {id:'preliminary',content};}});
 assert.equal(published,1,'The explicit answer-first exception must remain available');
 assert.match(result.content,/remains unverified/);
});
