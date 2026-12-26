import {providerError,readServerEvents} from './chat-completions.js';
import {defaultReasoningEffort,validateReasoningEffort} from './reasoning-effort.js';

function toInput(message,chatGPTPlan){
  if(message.role==='tool')return [{
    type:'function_call_output',call_id:message.tool_call_id,output:message.content||''
  }];
  if(message.role==='assistant'&&message.responseItems?.length)return message.responseItems;
  const role=chatGPTPlan&&message.role==='system'?'developer':message.role;
  const content=chatGPTPlan&&role==='user'&&message.imageUrls?.length
    ?[{type:'input_text',text:message.content||''},...message.imageUrls.map(image_url=>({type:'input_image',image_url,detail:'auto'}))]
    :message.content||'';
  return [{role,content}];
}

function complete(response,{onUsage,onThinking,onFinish,returnMessage,tools},{label='OpenCode',chatGPTPlan=false}={}){
  const lengthLimited=response?.status==='incomplete'&&response.incomplete_details?.reason==='max_output_tokens';
  if((response?.status!=='completed'&&!lengthLimited)||!Array.isArray(response.output))
    throw providerError(label+' ส่งคำตอบ Responses ไม่ครบ');
  const usage=response.usage;
  if(Number.isInteger(usage?.input_tokens)&&usage.input_tokens>=0&&
    Number.isInteger(usage?.output_tokens)&&usage.output_tokens>=0)
    onUsage?.({promptTokens:usage.input_tokens,completionTokens:usage.output_tokens,
      ...(Number.isInteger(usage.input_tokens_details?.cached_tokens)&&usage.input_tokens_details.cached_tokens>=0
        ?{cachedPromptTokens:usage.input_tokens_details.cached_tokens}:{}),
      ...(Number.isInteger(usage.output_tokens_details?.reasoning_tokens)&&usage.output_tokens_details.reasoning_tokens>=0
        ?{reasoningTokens:usage.output_tokens_details.reasoning_tokens}:{})});
  onFinish?.(lengthLimited?'length':'stop');
  const calls=lengthLimited?[]:response.output.filter(item=>item.type==='function_call');
  if(calls.some(call=>!tools?.length||typeof call.call_id!=='string'||!call.call_id||
    typeof call.name!=='string'||typeof call.arguments!=='string'||
    (chatGPTPlan&&call.namespace!=null&&call.namespace!=='nori'))||
    new Set(calls.map(call=>call.call_id)).size!==calls.length){
    throw providerError(label+' ส่งรายการเรียกเครื่องมือไม่ถูกต้อง');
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
  return {role:'assistant',content,...(lengthLimited?{finishReason:'length'}:{}),
    ...(thinking?{thinking}:{}),
    tool_calls:calls.map(call=>({id:call.call_id,type:'function',
      function:{name:call.name,arguments:call.arguments}})),
    ...(calls.length?{responseItems}:{})};
}

async function readResponsesStream(response,options,{label='OpenCode',streamError,...protocol}){
  let output='';
  let streamedThinking=false;
  for await(const data of readServerEvents(response,label)){
    if(data==='[DONE]')break;
    const event=JSON.parse(data);
    if(['error','response.failed'].includes(event.type)||(event.type==='response.incomplete'&&event.response?.incomplete_details?.reason!=='max_output_tokens'))
      throw streamError?.(event,response)||providerError(label+' หยุดส่งคำตอบก่อนจบ');
    if(event.type==='response.reasoning_summary_text.delta'&&typeof event.delta==='string'&&event.delta){
      streamedThinking=true;
      options.onThinking?.(event.delta);
    }
    if(['response.output_text.delta','response.refusal.delta'].includes(event.type)&&typeof event.delta==='string'){
      output+=event.delta;
      if(!options.returnMessage)options.onToken?.(event.delta);
      else options.onProgress?.(event.delta);
    }
    if(event.type==='response.completed'||event.type==='response.incomplete'){
      const answer=complete(event.response,{...options,onThinking:streamedThinking?undefined:options.onThinking},
        {label,...protocol});
      if(options.returnMessage)return answer;
      if(!output&&answer)options.onToken?.(answer);
      return output||answer;
    }
  }
  throw providerError(label+' ปิดการเชื่อมต่อก่อนส่งคำตอบครบ');
}

export function chatResponses(request,route,options,headers,protocol={}){
  const {model,messages,signal,stream=true,returnMessage=false,numPredict,tools,format}=options;
  const {chatGPTPlan=false}=protocol;
  const input=messages.flatMap(message=>toInput(message,chatGPTPlan));
  if(format)input.unshift({role:chatGPTPlan?'developer':'system',content:'Return only valid JSON.'+
    (typeof format==='object'?' JSON Schema: '+JSON.stringify(format):'')});
  const body={model,input,stream:chatGPTPlan||(stream&&!returnMessage),store:false};
  const effort=validateReasoningEffort(options.reasoningEffort,{think:options.think});
  if(effort!==defaultReasoningEffort)body.reasoning={effort};
  if(!chatGPTPlan&&Number.isInteger(numPredict)&&numPredict>0)body.max_output_tokens=numPredict;
  if(tools?.length){
    const functions=tools.map(({function:fn})=>({...fn,type:'function',strict:false}));
    body.tools=chatGPTPlan?[{type:'namespace',name:'nori',description:'Nori tools for this SessionGroup',tools:functions}]:functions;
    body.include=['reasoning.encrypted_content'];
  }
  return request(route,{body,headers,signal,timeoutMs:240000,onRequest:options.onRequest},body.stream?
    response=>readResponsesStream(response,options,protocol):
    async response=>complete(await response.json(),options,protocol));
}
