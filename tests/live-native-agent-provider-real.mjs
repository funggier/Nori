import assert from 'node:assert/strict';import {createNativeAgentProvider} from '../src/core/live-voice/native-agent-provider.js';
const stsEndpoint=process.argv[2],catalog=await(await fetch(stsEndpoint+'/v1/models')).json(),stsModel=catalog.data[0].id;
const p=createNativeAgentProvider({readSettings:()=>({stsEndpoint,stsModel})});
const model=await p.modelInfo(stsModel);console.log('NATIVE_CHAT_MODEL',JSON.stringify(model));
const tools=[{type:'function',function:{name:'read_status',description:'Read synthetic project status',parameters:{type:'object',properties:{project:{type:'string'}},required:['project'],additionalProperties:false}}}];
const messages=[{role:'system',content:'You are an agent. Call the read_status tool when asked for project status. Report exact result.'},{role:'user',content:'Call the read_status tool for project Nori and tell me its status.'}];
const a=await p.chat({model:stsModel,messages,tools,returnMessage:true,numPredict:128});console.log('FIRST',JSON.stringify(a));assert.equal(a.tool_calls.length,1);assert.equal(a.tool_calls[0].function.name,'read_status');assert.match(JSON.parse(a.tool_calls[0].function.arguments).project,/nori/i);
const r=await p.chat({model:stsModel,messages:[...messages,a,{role:'tool',tool_call_id:a.tool_calls[0].id,content:JSON.stringify({status:'verified blue lighthouse'})}],tools,returnMessage:true,numPredict:128});console.log('SECOND',JSON.stringify(r));assert.match(r.content,/blue lighthouse/i);assert.equal(r.tool_calls.length,0);console.log('REAL_NATIVE_AGENT_PROVIDER_PASS');
