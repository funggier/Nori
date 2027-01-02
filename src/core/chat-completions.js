export const providerError=(message,status=502)=>Object.assign(new Error(message),{status});
const fail=providerError;
const asText=value=>typeof value==='string'?value:'';

function toProviderMessage(message) {
  const {role,content,tool_calls,tool_call_id,reasoningDetails,thinking}=message;
  const result={role,content:asText(content)};
  if(role==='tool')result.tool_call_id=tool_call_id;
  if(role==='assistant'&&tool_calls?.length){
    result.content=content||null;
    result.tool_calls=tool_calls;
    if(reasoningDetails?.length)result.reasoning_details=reasoningDetails;
    else if(thinking)result.reasoning=thinking;
  }
  return result;
}

function reportUsage(usage,onUsage) {
  if(Number.isInteger(usage?.prompt_tokens)&&usage.prompt_tokens>=0&&
    Number.isInteger(usage.completion_tokens)&&usage.completion_tokens>=0){
    onUsage?.({promptTokens:usage.prompt_tokens,completionTokens:usage.completion_tokens,
      ...(Number.isInteger(usage.prompt_tokens_details?.cached_tokens)&&usage.prompt_tokens_details.cached_tokens>=0
        ?{cachedPromptTokens:usage.prompt_tokens_details.cached_tokens}:{}),
      ...(Number.isInteger(usage.completion_tokens_details?.reasoning_tokens)&&usage.completion_tokens_details.reasoning_tokens>=0
        ?{reasoningTokens:usage.completion_tokens_details.reasoning_tokens}:{})});
  }
}

function readChoice(payload,{onUsage,onThinking,onFinish,returnMessage,allowTools},{label,httpError}) {
  if(payload?.error)throw httpError(payload.error.code);
  const choice=payload?.choices?.[0],message=choice?.message;
  if(!message||['error','content_filter'].includes(choice.finish_reason))
    throw fail(label+' ไม่ได้ส่งคำตอบที่ใช้งานได้');
  reportUsage(payload.usage,onUsage);
  if(typeof choice.finish_reason==='string')onFinish?.(choice.finish_reason);
  if(returnMessage&&choice.finish_reason==='length')return {role:'assistant',content:asText(message.content),tool_calls:[],finishReason:'length'};
  const toolCalls=message.tool_calls??[];
  if(!Array.isArray(toolCalls)||toolCalls.some(call=>!allowTools||call?.type!=='function'||
    typeof call.id!=='string'||!call.id||typeof call.function?.name!=='string'||
    typeof call.function.arguments!=='string')||new Set(toolCalls.map(call=>call.id)).size!==toolCalls.length)
    throw fail(label+' ส่งรายการเรียกเครื่องมือไม่ถูกต้อง');
  const thinking=asText(message.reasoning);
  if(!returnMessage&&thinking)onThinking?.(thinking);
  return returnMessage?{role:'assistant',content:asText(message.content),tool_calls:toolCalls,
    ...(Array.isArray(message.reasoning_details)?{reasoningDetails:message.reasoning_details}:{}),
    ...(thinking?{thinking}:{})}:asText(message.content);
}

export async function* readServerEvents(response,label,maxEventChars=Infinity) {
  if(!response.body)throw fail(label+' ไม่ได้ส่งสตรีมคำตอบ');
  const decoder=new TextDecoder();
  let buffer='',lines=[];
  function consume(line){
    if(line.startsWith('data:'))lines.push(line.slice(5).trimStart());
    if(Number.isFinite(maxEventChars)&&lines.reduce((n,value)=>n+value.length,0)>maxEventChars)throw fail(label+' event exceeds size limit',413);
    if(line||!lines.length)return;
    const payload=lines.join('\n');
    lines=[];
    return payload;
  }
  for await(const chunk of response.body){
    buffer+=decoder.decode(chunk,{stream:true});
    if(Number.isFinite(maxEventChars)&&buffer.length>maxEventChars&&!buffer.includes('\n'))throw fail(label+' event exceeds size limit',413);
    let end;
    while((end=buffer.indexOf('\n'))!==-1){
      const payload=consume(buffer.slice(0,end).replace(/\r$/,''));
      buffer=buffer.slice(end+1);
      if(payload!==undefined)yield payload;
    }
  }
  buffer+=decoder.decode();
  const last=consume(buffer.replace(/\r$/,''))??consume('');
  if(last!==undefined)yield last;
}

async function readStream(response,{onToken,onThinking,onUsage,onFinish},{label,httpError}) {
  let answer='';
  for await(const data of readServerEvents(response,label)){
    if(data==='[DONE]')return answer;
    const payload=JSON.parse(data);
    if(payload?.error)throw httpError(payload.error.code);
    const choice=payload.choices?.[0];
    if(['error','content_filter'].includes(choice?.finish_reason))
      throw fail(label+' หยุดส่งคำตอบก่อนจบ');
    reportUsage(payload.usage,onUsage);
    if(typeof choice?.finish_reason==='string')onFinish?.(choice.finish_reason);
    const thinking=asText(choice?.delta?.reasoning);
    if(thinking)onThinking?.(thinking);
    const token=asText(choice?.delta?.content);
    if(token){answer+=token;onToken?.(token);}
  }
  throw fail(label+' ปิดการเชื่อมต่อก่อนส่งคำตอบครบ');
}

export function createChatCompletions({base,label,apiKey,fetchImpl=fetch,statusMessages={},localNoAuth=false}){
  const key=asText(apiKey).trim();
  if(localNoAuth){const u=new URL(base);if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!u.port)throw fail('Unauthenticated local model endpoint must use loopback',400);}
  const configured=localNoAuth||!!key&&key!=='REPLACE_WITH_YOUR_OWN_KEY';
  const httpError=code=>{
    const number=Number(code);
    const status=Number.isInteger(number)&&number>=400&&number<600?number:502;
    return fail('HTTP '+status+(statusMessages[status]?' · '+statusMessages[status]:''),status);
  };
  const errors={label,httpError};
  async function request(route,{body,headers={},signal,timeoutMs=10000,onRequest}={},read=response=>response.json()){
    if(!configured)throw fail('ใส่ API key ของ '+label+' ใน Settings ก่อน',503);
    signal?.throwIfAborted();
    const timeout=AbortSignal.timeout(timeoutMs);
    const combined=signal?AbortSignal.any([signal,timeout]):timeout;
    try{
      onRequest?.();
      const response=await fetchImpl(base+route,{method:body?'POST':'GET',redirect:'error',
        headers:{...(localNoAuth?{}:{Authorization:'Bearer '+key}),...(body?{'Content-Type':'application/json'}:{}),...headers},
        ...(body?{body:JSON.stringify(body)}:{}),signal:combined});
      if(!response.ok){
        if(localNoAuth&&response.status===400){const detail=await response.json().catch(()=>null);const excess=String(detail?.error?.message||'').match(/request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i);if(excess)throw fail('Native model context too small: '+excess[1]+' input tokens exceed '+excess[2]+' available; increase the local runner context',400);}
        await response.body?.cancel().catch(()=>{});
        throw httpError(response.status);
      }
      return await read(response);
    }catch(error){
      signal?.throwIfAborted();
      if(timeout.aborted)throw fail(label+' หมดเวลารอคำตอบ',504);
      if(error.status)throw error;
      // Upstream error bodies can contain prompts or credentials.
      throw fail('เชื่อมต่อ '+label+' หรืออ่านคำตอบไม่ได้',502);
    }
  }

  async function chat(route,{
    model,messages,signal,onToken,onThinking,onUsage,onRequest,onFinish,stream=true,returnMessage=false,numPredict,tools,format
  },{headers,extensions}={}){
    const hasTools=Array.isArray(tools)&&tools.length>0;
    const body={model,messages:messages.map(toProviderMessage),stream:stream&&!returnMessage,...extensions};
    if(Number.isInteger(numPredict)&&numPredict>0)body.max_tokens=numPredict;
    if(hasTools)body.tools=tools;
    if(format)body.messages.unshift({role:'system',content:'Return only valid JSON.'+
      (typeof format==='object'?' JSON Schema: '+JSON.stringify(format):'')});
    if(body.stream)body.stream_options={include_usage:true};
    return request(route,{body,headers,signal,timeoutMs:240000,onRequest},body.stream?
      response=>readStream(response,{onToken,onThinking,onUsage,onFinish},errors):
      async response=>readChoice(await response.json(),{onUsage,onThinking,onFinish,returnMessage,allowTools:hasTools},errors));
  }
  return {configured,request,chat};
}
