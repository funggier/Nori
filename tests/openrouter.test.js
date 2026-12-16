import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import {createOpenRouter} from '../src/core/openrouter.js';
import {createApp} from '../src/server.js';

const key='fake-nori-openrouter-key';
const cloudModel='openrouter://vendor/chat';
const catalog=[
  {id:'vendor/chat',name:'Cloud Chat',context_length:128000,
    supported_parameters:['tools','reasoning','structured_outputs']},
  {id:'vendor/text',name:'Text Only',context_length:32000,supported_parameters:[]},
  {id:'vendor/image',name:'Image Only',architecture:{output_modalities:['image']}}
];
const usage={prompt_tokens:329,completion_tokens:13};
const event=value=>'data: '+JSON.stringify(value)+'\r\n\r\n';
const jsonBody=value=>Response.json(value);
const streamBody=text=>new Response(text,{headers:{'Content-Type':'text/event-stream'}});
function mockProvider(complete){
  const calls=[];
  const openRouterFetch=async(url,options)=>{
    const route=new URL(url).pathname;
    assert.equal(new URL(url).origin,'https://openrouter.ai');
    assert.equal(options.redirect,'error');
    calls.push({route,body:options.body?JSON.parse(options.body):null});
    if(options.headers.Authorization!=='Bearer '+key)
      return jsonUnauthorized();
    if(route==='/api/v1/key')return jsonBody({data:{label:'private key label',usage:42}});
    if(route==='/api/v1/models')return jsonBody({data:catalog});
    assert.equal(route,'/api/v1/chat/completions');
    return complete(calls.at(-1).body,options.signal);
  };
  return {calls,openRouterFetch};
}
const jsonUnauthorized=()=>Response.json({error:{message:'Sensitive upstream response '+key}},{status:401});

test('OpenRouter normalizes SSE framing, usage and embedded provider errors',async()=>{
  let broken=false;
  const {openRouterFetch}=mockProvider(body=>{
    assert.equal(body.stream,true);
    assert.equal(body.model,'vendor/chat');
    assert.equal(body.max_tokens,123);
    assert.equal(body.stream_options.include_usage,true);
    const text=': keep-alive\r\n\r\n'+event({choices:[{delta:{reasoning:'พิจารณาคำถาม'}}]})+
      event({choices:[{delta:{content:'สวัสดี'}}]})+
      (broken?event({error:{code:429,message:key}}):
        event({choices:[{finish_reason:'stop',delta:{content:'ครับ'}}]})+
        event({choices:[],usage})+'data: [DONE]\r\n\r\n');
    const bytes=Buffer.from(text),pieces=[];
    for(let at=0;at<bytes.length;at+=7)pieces.push(bytes.subarray(at,at+7));
    return new Response(new ReadableStream({start(c){for(const piece of pieces)c.enqueue(piece);c.close();}}));
  });
  const backend=createOpenRouter({apiKey:key,fetchImpl:openRouterFetch});
  const delta=[],reports=[],thinking=[];
  const input={model:'vendor/chat',messages:[{role:'user',content:'ทดสอบ'}],numPredict:123,
    onToken:value=>delta.push(value),onThinking:value=>thinking.push(value),onUsage:value=>reports.push(value)};
  assert.deepEqual((await backend.models()).map(x=>x.id),['vendor/chat','vendor/text']);
  assert.equal(await backend.chat(input),'สวัสดีครับ');
  assert.deepEqual(delta,['สวัสดี','ครับ']);
  assert.deepEqual(thinking,['พิจารณาคำถาม']);
  assert.deepEqual(reports,[{promptTokens:329,completionTokens:13}]);
  broken=true;
  await assert.rejects(backend.chat(input),e=>e.status===429&&!e.message.includes(key));
});

test('OpenRouter chat uses the selected endpoint, preserves tool receipts and saves provider settings',async t=>{
  const reasoning=[{type:'reasoning.encrypted',data:'fixture-reasoning',index:0}];
  const {calls,openRouterFetch}=mockProvider(body=>{
    if(body.model==='vendor/text'){
      assert.equal(body.tools,undefined);
      assert.match(body.messages[0].content,/selected model cannot call tools/);
      return streamBody(event({choices:[{delta:{content:'Text reply'}}]})+
        event({choices:[],usage})+'data: [DONE]\r\n\r\n');
    }
    assert.equal(body.model,'vendor/chat');
    assert.ok(body.tools.find(tool=>tool.function.name==='nori_find_plugins'));
    assert.equal(body.provider.require_parameters,true);
    const result=body.messages.find(message=>message.role==='tool');
    if(!result)return jsonBody({usage,choices:[{finish_reason:'tool_calls',message:{content:null,
      reasoning_details:reasoning,tool_calls:[{id:'call-fixture',type:'function',
        function:{name:'nori_find_plugins',arguments:'{"query":"web"}'}}]}}]});
    assert.equal(result.tool_call_id,'call-fixture');
    const assistant=body.messages.find(message=>message.tool_calls);
    assert.deepEqual(assistant.reasoning_details,reasoning);
    assert.equal(assistant.tool_calls[0].id,result.tool_call_id);
    return jsonBody({usage,choices:[{finish_reason:'stop',message:{content:'Cloud reply'}}]});
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-or-'));
  const fakeOllama={base:'mock://ollama',models:async()=>[{id:'openrouter:latest',name:'Local'}],
    chat:async()=> 'Local reply'};
  let app,origin;
  async function close(){
    if(!app)return;
    await new Promise(resolve=>app.server.close(resolve));
    await app.memory.close();
    app=null;
  }
  t.after(async()=>{await close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  async function start(){
    app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:fakeOllama,openRouterKey:'',openRouterFetch,enableAutomaticMemory:false});
    await listenFetchSafe(app.server);
    origin='http://127.0.0.1:'+app.server.address().port;
  }
  await start();
  const request=(route,method='GET',body,headers={})=>fetch(origin+route,{method,
    headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},
    ...(body?{body:JSON.stringify(body)}:{})});
  const config='/api/providers/settings';
  const before=await (await request('/api/models')).json();
  assert.equal(calls.length,0);
  assert.deepEqual(before.models.map(m=>m.id),['openrouter:latest']);
  assert.equal(before.providers.find(p=>p.id==='openrouter').available,false);

  const denied=await request(config,'PUT',{expectedRevision:0,provider:'openrouter',apiKey:key},
    {Origin:'https://example.invalid'});
  assert.equal(denied.status,403);
  const bad=await request(config,'PUT',{expectedRevision:0,provider:'ollama',url:'file:///temp'});
  assert.equal(bad.status,400);
  const saved=await request(config,'PUT',{expectedRevision:0,provider:'openrouter',apiKey:key});
  assert.equal(saved.status,200);
  const savedResult=await saved.text();
  assert.ok(!savedResult.includes(key));
  assert.equal(JSON.parse(savedResult).settings.openrouter.configured,true);
  const stale=await request(config,'PUT',{expectedRevision:0,provider:'openrouter',apiKey:''});
  assert.equal(stale.status,409);

  await close();
  await start();
  const after=await (await request('/api/models')).json();
  assert.deepEqual(after.models.map(m=>m.id),['openrouter:latest',cloudModel,'openrouter://vendor/text']);
  assert.equal(after.models.at(-1).toolsAvailable,false);
  const savedConfig=await (await request(config)).text();
  assert.ok(!savedConfig.includes(key));
  const group=app.store.createGroup('Provider test'),session=app.store.createSession(group.id,'Test');
  const url='/api/groups/'+group.id+'/sessions/'+session.id;
  async function chat(model,useTools){
    const resp=await request(url+'/chat','POST',{content:'Please reply',model,useTools,requestId:crypto.randomUUID()});
    assert.equal(resp.status,200);
    const sse=await resp.text();
    assert.match(sse,/event: done/);
    return sse;
  }
  const local=await chat('openrouter:latest',false);
  assert.match(local,/Local reply/);
  const cloud=await chat(cloudModel,true);
  assert.match(cloud,/Cloud reply/);
  assert.match(cloud,/"provider":"openrouter"/);
  assert.equal(app.store.getSession(group.id,session.id).provider,'openrouter');
  const context=await (await request(url+'/context')).json();
  assert.equal(context.nativeUsage.promptTokens,329);
  assert.equal(context.nativeUsage.windowTokens,128000);
  assert.equal(context.nativeUsage.windowSource,'openrouter_model_catalog');
  const text=await chat('openrouter://vendor/text',true);
  assert.match(text,/Text reply/);

  const replaced=await request(config,'PUT',{expectedRevision:1,provider:'openrouter',apiKey:'wrong-fake-key'});
  assert.equal(replaced.status,200);
  const settingsTest=await (await request('/api/providers/openrouter/test','POST')).text();
  assert.ok(!settingsTest.includes(key));
  assert.match(settingsTest,/HTTP 401/);
  const networkState=await (await request('/api/models')).json();
  assert.equal(networkState.online,true);
  assert.deepEqual(networkState.models.map(m=>m.id),['openrouter:latest']);
});

test('Plain Chat Completions forwards length termination in streaming and nonstreaming mode',async()=>{
 const {openRouterFetch}=mockProvider(body=>body.stream?streamBody(event({choices:[{finish_reason:'length',delta:{content:'Partial'}}],usage})+'data: [DONE]\n\n'):jsonBody({usage,choices:[{finish_reason:'length',message:{content:'Partial'}}]}));
 const adapter=createOpenRouter({apiKey:key,fetchImpl:openRouterFetch});
 for(const stream of [true,false]){
  const reasons=[];
  assert.equal(await adapter.chat({model:'vendor/chat',messages:[],stream,onFinish:r=>reasons.push(r)}),'Partial');
  assert.deepEqual(reasons,['length']);
 }
});

test('A length-limited Chat Completions tool draft is not executed or accepted as complete',async()=>{
 const {openRouterFetch}=mockProvider(()=>jsonBody({usage,choices:[{finish_reason:'length',message:{content:'Partial',tool_calls:[{id:'draft',type:'function',function:{name:'inspect',arguments:'{'}}]}}]}));
 const adapter=createOpenRouter({apiKey:key,fetchImpl:openRouterFetch});
 const answer=await adapter.chat({model:'vendor/chat',messages:[],returnMessage:true,tools:[{type:'function',function:{name:'inspect',parameters:{type:'object'}}}]});
 assert.equal(answer.finishReason,'length');
 assert.deepEqual(answer.tool_calls,[]);
});
