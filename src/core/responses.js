import {providerError,readServerEvents} from './chat-completions.js';

function toInput(message){
  if(message.role==='tool')return [{
    type:'function_call_output',call_id:message.tool_call_id,output:message.content||''
  }];
  if(message.role==='assistant'&&message.responseItems?.length)return message.responseItems;
  return [{role:message.role,content:message.content||''}];
}

function complete(response,{onUsage,onThinking,returnMessage,tools}){
  if(response?.status!=='completed'||!Array.isArray(response.output))
    throw providerError('OpenCode ส่งคำตอบ Responses ไม่ครบ');
  const usage=response.usage;
  if(Number.isInteger(usage?.input_tokens)&&usage.input_tokens>=0&&
    Number.isInteger(usage?.output_tokens)&&usage.output_tokens>=0)
    onUsage?.({promptTokens:usage.input_tokens,completionTokens:usage.output_tokens});
  const calls=response.output.filter(item=>item.type==='function_call');
  if(calls.some(call=>!tools?.length||typeof call.call_id!=='string'||!call.call_id||
    typeof call.name!=='string'||typeof call.arguments!=='string')||
    new Set(calls.map(call=>call.call_id)).size!==calls.length){
    throw providerError('OpenCode ส่งรายการเรียกเครื่องมือไม่ถูกต้อง');
  }
  const content=response.output.filter(item=>item.type==='message').flatMap(item=>item.content||[])
    .map(item=>item.type==='output_text'?item.text:item.type==='refusal'?item.refusal:'').join('');
  const thinking=response.output.filter(item=>item.type==='reasoning'&&Array.isArray(item.summary))
    .flatMap(item=>item.summary).filter(item=>item.type==='summary_text'&&typeof item.text==='string')
    .map(item=>item.text).join('\n\n');
  if(!returnMessage){
    if(thinking)onThinking?.(thinking);
    return content;
  }
  const responseItems=response.output.filter(item=>item.type==='function_call'||item.type==='message'||
    (item.type==='reasoning'&&typeof item.encrypted_content==='string'));
  return {role:'assistant',content,
    ...(thinking?{thinking}:{}),
    tool_calls:calls.map(call=>({id:call.call_id,type:'function',
      function:{name:call.name,arguments:call.arguments}})),
    ...(calls.length?{responseItems}:{})};
}

async function readResponsesStream(response,options){
  let output='';
  let streamedThinking=false;
  for await(const data of readServerEvents(response,'OpenCode')){
    if(data==='[DONE]')break;
    const event=JSON.parse(data);
    if(['error','response.failed','response.incomplete'].includes(event.type))
      throw providerError('OpenCode หยุดส่งคำตอบก่อนจบ');
    if(event.type==='response.reasoning_summary_text.delta'&&typeof event.delta==='string'&&event.delta){
      streamedThinking=true;
      options.onThinking?.(event.delta);
    }
    if(['response.output_text.delta','response.refusal.delta'].includes(event.type)&&typeof event.delta==='string'){
      output+=event.delta;
      options.onToken?.(event.delta);
    }
    if(event.type==='response.completed'){
      const answer=complete(event.response,{...options,onThinking:streamedThinking?undefined:options.onThinking});
      if(!output&&answer)options.onToken?.(answer);
      return output||answer;
    }
  }
  throw providerError('OpenCode ปิดการเชื่อมต่อก่อนส่งคำตอบครบ');
}

export function chatResponses(request,route,options,headers){
  const {model,messages,signal,stream=true,returnMessage=false,numPredict,tools,format}=options;
  const input=messages.flatMap(toInput);
  if(format)input.unshift({role:'system',content:'Return only valid JSON.'+
    (typeof format==='object'?' JSON Schema: '+JSON.stringify(format):'')});
  const body={model,input,stream:stream&&!returnMessage,store:false};
  if(Number.isInteger(numPredict)&&numPredict>0)body.max_output_tokens=numPredict;
  if(tools?.length){
    body.tools=tools.map(({function:fn})=>({...fn,type:'function',strict:false}));
    body.include=['reasoning.encrypted_content'];
  }
  return request(route,{body,headers,signal,timeoutMs:240000},body.stream?
    response=>readResponsesStream(response,options):
    async response=>complete(await response.json(),options));
}
