import test from 'node:test';
import assert from 'node:assert/strict';
import {chatResponses} from '../src/core/responses.js';
test('Responses max_output_tokens preserves plain partial output and drops incomplete structured calls',async()=>{
 const payload={status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[{type:'message',content:[{type:'output_text',text:'Partial'}]},{type:'function_call',name:'inspect',call_id:'partial',arguments:'{'}],usage:{input_tokens:100,output_tokens:10}};
 for(const returnMessage of [false,true]){
  const reasons=[];
  const request=async(route,options,read)=>read(options.body.stream?new Response('data: '+JSON.stringify({type:'response.incomplete',response:payload})+'\n\n'):Response.json(payload));
  const answer=await chatResponses(request,'/fixture',{model:'fixture',messages:[],returnMessage,onFinish:r=>reasons.push(r)},{});
  assert.deepEqual(reasons,['length']);
  if(returnMessage){assert.equal(answer.finishReason,'length');assert.deepEqual(answer.tool_calls,[]);}
  else assert.equal(answer,'Partial');
 }
});
