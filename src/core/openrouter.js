const base = 'https://openrouter.ai/api/v1';
const fail = (message, status = 502) => Object.assign(new Error(message), {status});
const validModel = id => typeof id === 'string' && id.length <= 187 &&
  /^[\w.-]+(?:\/[\w.:-]+)+$/.test(id);
const statusMessages = {
  400:'ตรวจสอบรุ่นโมเดลและตัวเลือกที่ส่งไป',
  401:'ตรวจสอบ API key ของ OpenRouter ใน Settings',
  402:'เครดิตหรือวงเงิน OpenRouter ไม่เพียงพอ',
  403:'OpenRouter ปฏิเสธสิทธิ์ของคำขอนี้',
  404:'ไม่พบโมเดลหรือช่องทางที่รองรับตัวเลือกนี้',
  429:'OpenRouter จำกัดอัตราคำขอ กรุณาลองใหม่ภายหลัง'
};
function httpError(code){
  const number=Number(code);
  const status=Number.isInteger(number)&&number>=400&&number<600?number:502;
  return fail('HTTP '+status+(statusMessages[status]?' · '+statusMessages[status]:''),status);
}
const asText = value => typeof value === 'string' ? value : '';

function modelRecord(item) {
  if(!validModel(item?.id))return null;
  const architecture=item.architecture;
  if(architecture?.input_modalities && !architecture.input_modalities.includes('text'))return null;
  if(architecture?.output_modalities && !architecture.output_modalities.includes('text'))return null;
  const parameters=Array.isArray(item.supported_parameters)?item.supported_parameters:null;
  return {id:item.id,name:asText(item.name).slice(0,200)||item.id,
    contextLength:Number.isInteger(item.context_length)&&item.context_length>=1024?item.context_length:null,
    toolsAvailable:parameters?.includes('tools')??null,
    reasoningAvailable:parameters?.includes('reasoning')??null,
    parameters:parameters||[]};
}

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
    onUsage?.({promptTokens:usage.prompt_tokens,completionTokens:usage.completion_tokens});
  }
}

function readChoice(payload,onUsage,returnMessage,allowTools) {
  if(payload?.error)throw httpError(payload.error.code);
  const choice=payload?.choices?.[0],message=choice?.message;
  if(!message||['error','content_filter'].includes(choice.finish_reason))
    throw fail('OpenRouter ไม่ได้ส่งคำตอบที่ใช้งานได้');
  reportUsage(payload.usage,onUsage);
  const toolCalls=message.tool_calls??[];
  if(!Array.isArray(toolCalls)||toolCalls.some(call=>!allowTools||call?.type!=='function'||
    typeof call.id!=='string'||!call.id||typeof call.function?.name!=='string'||
    typeof call.function.arguments!=='string')||new Set(toolCalls.map(call=>call.id)).size!==toolCalls.length)
    throw fail('OpenRouter ส่งรายการเรียกเครื่องมือไม่ถูกต้อง');
  if(choice.finish_reason==='length'&&toolCalls.length)
    throw fail('OpenRouter ตอบถึงเพดาน tokens ก่อนส่งคำสั่งเครื่องมือครบ');

  return returnMessage?{role:'assistant',content:asText(message.content),tool_calls:toolCalls,
    ...(Array.isArray(message.reasoning_details)?{reasoningDetails:message.reasoning_details}:{}),
    ...(typeof message.reasoning==='string'?{thinking:message.reasoning}:{})}:asText(message.content);
}

async function readStream(response,onToken,onUsage) {
  if(!response.body)throw fail('OpenRouter ไม่ได้ส่งสตรีมคำตอบ');
  const decoder=new TextDecoder();
  let buffer='',lines=[],answer='';
  function consume(line) {
    if(line.startsWith('data:')){
      lines.push(line.slice(5).trimStart());
      return false;
    }
    if(line||!lines.length)return false;
    const data=lines.join('\n');
    lines=[];
    if(data==='[DONE]')return true;
    const payload=JSON.parse(data);
    if(payload?.error)throw httpError(payload.error.code);
    const choice=payload.choices?.[0];
    if(['error','content_filter'].includes(choice?.finish_reason))
      throw fail('OpenRouter หยุดส่งคำตอบก่อนจบ');
    reportUsage(payload.usage,onUsage);
    const token=asText(choice?.delta?.content);
    if(token){answer+=token;onToken?.(token);}
    return false;
  }
  for await(const chunk of response.body){
    buffer+=decoder.decode(chunk,{stream:true});
    let end;
    while((end=buffer.indexOf('\n'))!==-1){
      const line=buffer.slice(0,end).replace(/\r$/,'');
      buffer=buffer.slice(end+1);
      if(consume(line))return answer;
    }
  }
  buffer+=decoder.decode();
  if(consume(buffer.replace(/\r$/,''))||consume(''))return answer;
  throw fail('การเชื่อมต่อ OpenRouter จบก่อนส่งคำตอบครบ');
}

export function createOpenRouter({apiKey,fetchImpl=fetch}={}) {
  const key=asText(apiKey).trim();
  const configured=!!key&&key!=='REPLACE_WITH_YOUR_OWN_KEY';
  let catalog=null,expiresAt=0;
  async function request(route,{body,signal,timeoutMs=10000}={},read=response=>response.json()) {
    if(!configured)throw fail('ใส่ API key ของ OpenRouter ใน Settings ก่อน',503);
    signal?.throwIfAborted();
    const timeout=AbortSignal.timeout(timeoutMs);
    const combined=signal?AbortSignal.any([signal,timeout]):timeout;
    try{
      const response=await fetchImpl(base+route,{method:body?'POST':'GET',redirect:'error',
        headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),signal:combined});
      if(!response.ok){
        await response.body?.cancel().catch(()=>{});
        throw httpError(response.status);
      }
      return await read(response);
    }catch(error){
      signal?.throwIfAborted();
      if(timeout.aborted)throw fail('OpenRouter หมดเวลารอคำตอบ',504);
      if(error.status)throw error;
      // Provider errors may include input or authentication data.
      throw fail('เชื่อมต่อ OpenRouter หรืออ่านคำตอบไม่ได้',502);
    }
  }

  async function models({signal,refresh=false}={}){
    if(catalog&&Date.now()<expiresAt&&!refresh)return [...catalog.values()];
    const [auth,response]=await Promise.all([request('/key',{signal}),request('/models',{signal})]);
    if(!auth?.data||!Array.isArray(response?.data))throw fail('OpenRouter ส่งข้อมูลบัญชีหรือโมเดลไม่ครบ');
    const entries=response.data.map(modelRecord).filter(Boolean);
    catalog=new Map(entries.map(model=>[model.id,model]));
    expiresAt=Date.now()+60000;
    return [...catalog.values()];
  }

  async function modelInfo(id,options){
    if(!validModel(id))throw fail('เลือกโมเดล OpenRouter',400);
    const entries=await models(options);
    const selected=entries.find(model=>model.id===id);
    if(!selected)throw fail('โมเดลนี้ไม่อยู่ในรายการ OpenRouter',404);
    return selected;
  }

  return {base,configured,models,modelInfo,async chat({
    model,messages,signal,onToken,onUsage,stream=true,returnMessage=false,think,numPredict,tools,format
  }){
    const selected=await modelInfo(model,{signal});
    const hasTools=Array.isArray(tools)&&tools.length>0;
    if(hasTools&&selected.toolsAvailable===false)throw fail('โมเดล OpenRouter นี้ไม่รองรับ Tools',400);
    const body={model,messages:messages.map(toProviderMessage),stream:stream&&!returnMessage};
    if(Number.isInteger(numPredict)&&numPredict>0)body.max_tokens=numPredict;
    if(typeof think==='boolean'&&selected.reasoningAvailable)body.reasoning={enabled:think};
    if(hasTools)body.tools=tools;
    if(format){
      if(typeof format==='object'&&selected.parameters.includes('structured_outputs')){
        body.response_format={type:'json_schema',json_schema:{name:'nori_response',schema:format}};
      }else if(selected.parameters.includes('response_format')){
        body.response_format={type:'json_object'};
      }
      body.messages.unshift({role:'system',content:'Return only valid JSON.'+
        (typeof format==='object'?' JSON Schema: '+JSON.stringify(format):'')});
    }
    if(hasTools||body.response_format)body.provider={require_parameters:true};
    if(body.stream)body.stream_options={include_usage:true};
    return request('/chat/completions',{body,signal,timeoutMs:240000},body.stream?
      response=>readStream(response,onToken,onUsage):
      async response=>readChoice(await response.json(),onUsage,returnMessage,hasTools));
  }};
}
