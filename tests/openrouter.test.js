import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import {assertProviderCoreConformance} from './helpers/provider-core-conformance.mjs';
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

test('OpenRouter exposes only provider-reported cached input and reasoning token metrics',async()=>{
  const {openRouterFetch}=mockProvider(()=>jsonBody({usage:{prompt_tokens:100,completion_tokens:20,
    prompt_tokens_details:{cached_tokens:40},completion_tokens_details:{reasoning_tokens:7}},
    choices:[{finish_reason:'stop',message:{content:'Measured'}}]}));
  const backend=createOpenRouter({apiKey:key,fetchImpl:openRouterFetch}),reports=[];let requests=0;
  assert.equal(await backend.chat({model:'vendor/chat',messages:[{role:'user',content:'Measure'}],stream:false,
    onUsage:value=>reports.push(value),onRequest:()=>requests++}),'Measured');
  assert.equal(requests,1,'catalog and key lookups are not counted as model-generation requests');
  assert.deepEqual(reports,[{promptTokens:100,completionTokens:20,cachedPromptTokens:40,reasoningTokens:7}]);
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

test('OpenRouter provider round uses the shared Core Understanding and Effect Journal lifecycle', {timeout:15000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-openrouter-core-'));
  const writes=[],phases=[];let readbacks=0;
  const analysis={interpretation:'Write the requested fixture file',goal:'Write one file through LocalComputer',context:'Use the requested path',uncertainty:'The provider response may be interrupted',approach:'Inspect tool capability then perform the requested write once',continuation:false};
  let actionCalls=0;
  const {calls,openRouterFetch}=mockProvider(body=>{
    const count=actionCalls++;
    const proposals=[
      ['nori_find_plugins',{query:'LocalComputer'}],
      ['nori_read_skill',{pluginId:'LocalComputer'}],
      ['nori_find_tools',{pluginId:'LocalComputer',query:'write_file'}],
      ['nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:path.join(dir,'result.txt'),content:'provider-core-ok'}}],
      ['nori_find_tools',{pluginId:'LocalComputer',query:'file_hash'}],
      ['nori_use_tool',{pluginId:'LocalComputer',name:'file_hash',arguments:{path:path.join(dir,'result.txt')}}],
      ['nori_publish_response',{content:'The requested fixture file was written and independently verified by SHA-256.'}]
    ];
    if(count<proposals.length){
      const [name,args]=proposals[count];
      return jsonBody({usage,choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{
        id:'core-call-'+count,type:'function',function:{name,arguments:JSON.stringify(args)}
      }]}}]});
    }
    return jsonBody({usage,choices:[{finish_reason:'stop',message:{content:'The file was written and recorded by Core.'}}]});
  });
  const provider=createOpenRouter({apiKey:key,fetchImpl:openRouterFetch});
  const modelBackend={base:provider.base,models:provider.models,chat:async options=>{
    const system=options.messages[0]?.content??'';
    if(system.includes('pre-action Understanding Analysis module')){phases.push('analysis');return JSON.stringify(analysis);}
    if(system.includes('Maintain the CURRENT understanding')){phases.push('consolidation');return JSON.stringify({summary:'The requested fixture file was written and the Core receipt was recorded',nextSteps:[],userQuotes:[]});}
    phases.push('action');return provider.chat(options);
  }};
  const toolAdapter={
    async listLocalComputerTools(){return [
      {name:'write_file',description:'Write a file',
       inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},
       metadata:{family:'filesystem',safety:'filesystem-write'}},
      {name:'file_hash',description:'Compute a stable SHA-256 digest for a file',
       inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},
       metadata:{family:'filesystem',safety:'read-only'}}
    ];},
    async invokeLocalComputer(name,args){
      if(name==='write_file'){
        writes.push(args);fs.writeFileSync(args.path,args.content,'utf8');
        return {isError:true,content:[{type:'text',text:'Write may have completed; the tool result was lost.'}]};
      }
      if(name==='file_hash'){readbacks++;return {isError:false,content:[{type:'text',text:JSON.stringify({algorithm:'sha256',path:args.path,digest:crypto.createHash('sha256').update(fs.readFileSync(args.path)).digest('hex'),stability:{stable_observed:true,path_identity_stable:true}})}]};}
      throw new Error('Unexpected tool '+name);
    }
  };
  const app=createApp({dataDir:dir,modelBackend,toolAdapter,enableAutomaticMemory:false});
  const group=app.store.createGroup('OpenRouter Core conformance');
  const session=app.store.createSession(group.id,'Core round','vendor/chat');
  app.store.setPluginAccess(group.id,'LocalComputer',true,0);
  app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
  await listenFetchSafe(app.server);
  const origin='http://127.0.0.1:'+app.server.address().port;
  t.after(async()=>{
    if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
    for(const name of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[name]?.close?.();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});
  });
  const response=await fetch(origin+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({requestId:crypto.randomUUID(),content:'Create the requested fixture file',model:'vendor/chat',useTools:true})
  });
  assert.equal(response.status,200);
  const stream=await response.text();
  const expectedWrite={path:path.join(dir,'result.txt'),content:'provider-core-ok'};
  assert.deepEqual(writes,[expectedWrite]);
  assert.equal(fs.readFileSync(path.join(dir,'result.txt'),'utf8'),'provider-core-ok');
  const lifecycle=await (await fetch(origin+'/api/groups/'+group.id+'/understanding/lifecycle')).json();
  assertProviderCoreConformance({stream,lifecycle:lifecycle.lifecycle,writes,expectedWrite,readbacks,phases,
    finalMessage:app.store.messages(group.id,session.id,20).at(-1)});
  assert.ok(calls.some(call=>call.route==='/api/v1/chat/completions'&&call.body.tools?.length));
});
