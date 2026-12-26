import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import {assertProviderCoreConformance} from './helpers/provider-core-conformance.mjs';
import {createApp} from '../src/server.js';
import {createOpenCode} from '../src/core/opencode.js';

const key='oc_sk_fixture';
const catalogPath='/console/api/v1/models';
const consoleCatalogPath='/inference/v1/models';
const consolePath='/inference/openai/v1/chat/completions';
const goPath='/inference/go/openai/v1/chat/completions';
const sessionId='1a5df145-331d-4bd0-b1a2-643643429b78';
const sessionHeader='ses_'+sessionId.replaceAll('-','');
const nativeUsage={prompt_tokens:782,completion_tokens:11};
const cloudRecord={id:'the-model',type:'chat',name:'Model',limit:{context:131072},
  modalities:{input:['text'],output:['text']},
  capabilities:{tools:{supported:true},reasoning:{supported:true}}};

function fixture(complete){
  const calls=[];
  async function openCodeFetch(url,options){
    const target=new URL(url);
    assert.equal(target.origin,'https://opencode.ai');
    assert.equal(options.redirect,'error');
    const call={path:target.pathname,body:options.body?JSON.parse(options.body):null,headers:options.headers};
    calls.push(call);
    if(call.headers.Authorization!=='Bearer '+key)
      return Response.json({error:{message:key}},{status:401});
    if(call.path===consoleCatalogPath)return Response.json({data:[cloudRecord,
      {...cloudRecord,id:'free-model'},{...cloudRecord,id:'inference-only-free'}]});
    if(call.path===catalogPath){
      return Response.json({
        opencode:{models:{
          'workspace-only':{...cloudRecord,id:'workspace-only'},
          'free-model':{...cloudRecord,id:'free-model',cost:{text:{input:{price:0},output:{price:0}}}},
          'workspace-only-free':{...cloudRecord,id:'workspace-only-free'},
          'text-to-image':{...cloudRecord,id:'text-to-image',type:'image'}
        }},
        'opencode-go':{models:{'the-model':cloudRecord}},
        'console-other':{models:{'the-model':cloudRecord}}
      });
    }
    return complete(call,options.signal);
  }
  return {calls,openCodeFetch};
}

const event=payload=>'data: '+JSON.stringify(payload)+'\n\n';
const sse=answer=>new Response(event({choices:[{delta:{content:answer}}]})+
  event({choices:[],usage:nativeUsage})+'data: [DONE]\n\n');

test('OpenCode uses the authenticated chat catalog and routes identical model IDs by plan',async()=>{
  const {calls,openCodeFetch}=fixture(call=>{
    assert.ok([consolePath,goPath].includes(call.path));
    assert.equal(call.headers['x-opencode-session'],sessionHeader);
    assert.equal(call.body.model,'the-model');
    assert.equal(call.body.provider,undefined);
    assert.equal(call.body.stream_options.include_usage,true);
    return sse(call.path===goPath?'Go answer':'Console answer');
  });
  const client=createOpenCode({apiKey:key,fetchImpl:openCodeFetch});
  const options={sessionId,messages:[{role:'user',content:'Hello'}]};
  const models=await client.models();
  assert.deepEqual(models.map(({id,name})=>[id,name]),[['console/the-model','Console · Model'],['go/the-model','Go · Model']]);
  assert.equal(calls.length,2);
  assert.deepEqual((await client.catalog()).unavailableModels.map(model=>model.id).sort(),
    ['console/free-model','console/inference-only-free','console/workspace-only-free']);
  await assert.rejects(client.chat({...options,model:'console/free-model'}),{status:403});
  await assert.rejects(client.chat({...options,model:'console/workspace-only'}),{status:404});
  const usage=[];
  assert.equal(await client.chat({...options,model:'console/the-model',onUsage:value=>usage.push(value)}),'Console answer');
  assert.equal(await client.chat({...options,model:'go/the-model'}),'Go answer');
  assert.deepEqual(usage,[{promptTokens:782,completionTokens:11}]);
  assert.deepEqual(calls.map(call=>call.path),[catalogPath,consoleCatalogPath,consolePath,goPath]);
});

test('OpenCode settings hide credentials and Go keeps one session ID across tool calls',async t=>{
  const {calls,openCodeFetch}=fixture(call=>{
    assert.equal(call.path,goPath);
    assert.equal(call.body.model,'the-model');
    assert.equal(call.body.stream,false);
    assert.ok(call.body.tools.some(tool=>tool.function.name==='nori_find_plugins'));
    const receipt=call.body.messages.find(message=>message.role==='tool');
    const message=receipt?{content:'Tool verified',tool_calls:[]}:
      {content:null,tool_calls:[{id:'call_opencode',type:'function',
        function:{name:'nori_find_plugins',arguments:'{"query":"web"}'}}]};
    if(receipt)assert.equal(receipt.tool_call_id,'call_opencode');
    return Response.json({usage:nativeUsage,choices:[{finish_reason:receipt?'stop':'tool_calls',message}]});
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-oc-'));
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend:{models:async()=>[{id:'local',name:'Local'}]},
    openCodeKey:'',openCodeFetch,openRouterKey:'',enableAutomaticMemory:false});
  await listenFetchSafe(app.server);
  const origin='http://127.0.0.1:'+app.server.address().port;
  t.after(async()=>{
    await new Promise(resolve=>app.server.close(resolve));
    await app.memory.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
  });
  async function api(route,method='GET',body){
    const response=await fetch(origin+route,{method,...(body?{
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    }:{})});
    assert.equal(response.status,200);
    const text=await response.text();
    assert.ok(!text.includes(key));
    return text;
  }
  const config='/api/providers/settings';
  const set=async(expectedRevision,apiKey)=>JSON.parse(await api(config,'PUT',{expectedRevision,provider:'opencode',apiKey}));
  await set(0,'wrong-key');
  const rejected=JSON.parse(await api('/api/providers/opencode/test','POST'));
  assert.equal(rejected.online,false);
  assert.match(rejected.error,/401/);
  const saved=await set(1,key);
  assert.equal(saved.settings.opencode.configured,true);
  assert.equal(saved.settings.openrouter.configured,false);
  const service=JSON.parse(await api('/api/providers/opencode/test','POST'));
  assert.equal(service.online,true);
  assert.equal(service.modelCount,2);
  assert.equal(service.unavailableModelCount,3);
  const catalog=JSON.parse(await api('/api/models'));
  assert.equal(catalog.unavailableModels.length,3);
  assert.ok(catalog.unavailableModels.every(model=>model.provider==='opencode'));
  assert.ok(!catalog.models.some(model=>model.id.endsWith('-free')));
  assert.ok(calls.every(call=>[catalogPath,consoleCatalogPath].includes(call.path)),'Connection test must not call a model');
  const g=app.store.createGroup('OpenCode test'),s=app.store.createSession(g.id,'Chat');
  const route='/api/groups/'+g.id+'/sessions/'+s.id;
  const complete=await api(route+'/chat','POST',{
    model:'opencode://go/the-model',content:'Use a tool and answer',useTools:true,requestId:crypto.randomUUID()
  });
  assert.match(complete,/Tool verified/);
  assert.match(complete,/"provider":"opencode"/);
  const runtimeCalls=calls.filter(call=>call.path===goPath&&call.body.messages[0]?.content?.startsWith('You are Nori,'));
  assert.equal(runtimeCalls.length,2);
  assert.deepEqual(runtimeCalls.map(call=>call.headers['x-opencode-session']),
    Array(2).fill('ses_'+s.id.replaceAll('-','')));
  const context=JSON.parse(await api(route+'/context'));
  assert.equal(context.nativeUsage.provider,'opencode');
  assert.equal(context.nativeUsage.windowSource,'opencode_model_catalog');
  assert.equal(context.nativeUsage.windowTokens,131072);
  assert.equal(context.nativeUsage.promptTokens,782);
});

test('OpenCode lists connected Workspace models and uses their Responses and Chat Completions paths',async()=>{
  const workspaceBase='https://opencode.ai/inference/custom/conn_example';
  const responsesPath='/inference/custom/conn_example/responses';
  const chatPath='/inference/custom/conn_example/chat/completions';
  const reasoning={id:'rs_1',type:'reasoning',summary:[],encrypted_content:'opaque-fixture'};
  const summarized={...reasoning,summary:[{type:'summary_text',text:'Visible summary'}]};
  const calls=[];
  const workspace={
    openai:{models:{
      gpt:{...cloudRecord,id:'gpt',name:'GPT',recommended_api:'responses',
        api:{responses:{base_url:workspaceBase}}},
      'gpt-chat':{...cloudRecord,id:'gpt-chat',name:'GPT Chat',
        api:{'chat-completions':{base_url:workspaceBase}}},
      'external':{...cloudRecord,id:'external',api:{responses:{base_url:'https://example.invalid/inference/custom/conn_evil'}}},
      'disguised':{...cloudRecord,id:'disguised',api:{responses:{base_url:'https://opencode.ai@evil.invalid/inference/custom/conn_evil'}}},
      'bad-path':{...cloudRecord,id:'bad-path',api:{responses:{base_url:workspaceBase+'?redirect=elsewhere'}}},
      'messages-only':{...cloudRecord,id:'messages-only',api:{messages:{base_url:workspaceBase}}}
    }},
    opencode:{models:{'model-free':{...cloudRecord,id:'model-free'}}}
  };
  const done=(output)=>({status:'completed',output,usage:{input_tokens:25,output_tokens:4,
    input_tokens_details:{cached_tokens:10},output_tokens_details:{reasoning_tokens:2}}});
  const message=text=>({id:'msg_1',type:'message',role:'assistant',content:[{type:'output_text',text}]});
  const openCodeFetch=async(url,options)=>{
    const target=new URL(url);
    assert.equal(target.origin,'https://opencode.ai');
    assert.equal(options.headers.Authorization,'Bearer '+key);
    assert.equal(options.redirect,'error');
    if(target.pathname===catalogPath)return Response.json(workspace);
    if(target.pathname===consoleCatalogPath)return Response.json({data:[]});
    const body=JSON.parse(options.body);
    calls.push({path:target.pathname,body});
    if(target.pathname===chatPath){
      assert.equal(body.model,'gpt-chat');
      return sse('Chat answer');
    }
    assert.equal(target.pathname,responsesPath);
    assert.equal(body.model,'gpt');
    assert.equal(body.store,false);
    if(body.stream){
      const chunk=event({type:'response.reasoning_summary_text.delta',delta:'Visible summary'})+
        event({type:'response.output_text.delta',delta:'Workspace answer'});
      return new Response(chunk+event({type:'response.completed',response:done([summarized,message('Workspace answer')])}));
    }
    if(body.input.some(item=>item.type==='function_call_output')){
      assert.deepEqual(body.input.find(item=>item.type==='reasoning'),reasoning);
      assert.equal(body.input.find(item=>item.type==='function_call').call_id,'call_response');
      assert.equal(body.input.find(item=>item.type==='function_call_output').output,'read result');
      return Response.json(done([message('Results processed')]));
    }
    assert.deepEqual(body.include,['reasoning.encrypted_content']);
    assert.deepEqual(body.tools,[{type:'function',name:'read',parameters:{type:'object'},strict:false}]);
    return Response.json(done([reasoning,{id:'fc_1',type:'function_call',call_id:'call_response',
      name:'read',arguments:'{}'}]));
  };
  const client=createOpenCode({apiKey:key,fetchImpl:openCodeFetch});
  const options={sessionId,messages:[{role:'user',content:'Hello'}]};
  assert.deepEqual((await client.models()).map(x=>x.id),['connected/openai/gpt','connected/openai/gpt-chat']);
  await assert.rejects(client.chat({...options,model:'connected/openai/external'}),{status:404});
  const delta=[],usage=[],thinking=[];
  assert.equal(await client.chat({...options,model:'connected/openai/gpt',onToken:value=>delta.push(value),
    onThinking:value=>thinking.push(value),onUsage:value=>usage.push(value)}),'Workspace answer');
  assert.deepEqual(delta,['Workspace answer']);
  assert.deepEqual(thinking,['Visible summary']);
  assert.deepEqual(usage,[{promptTokens:25,completionTokens:4,cachedPromptTokens:10,reasoningTokens:2}]);
  const tools=[{type:'function',function:{name:'read',parameters:{type:'object'}}}];
  const request={...options,model:'connected/openai/gpt',returnMessage:true,tools};
  const turn=await client.chat(request);
  assert.equal(turn.tool_calls[0].id,'call_response');
  assert.equal((await client.chat({...request,messages:[...options.messages,turn,{
    role:'tool',tool_call_id:'call_response',content:'read result'
  }]})).content,'Results processed');
  assert.equal(await client.chat({...options,model:'connected/openai/gpt-chat'}),'Chat answer');
  assert.deepEqual(calls.map(call=>call.path),[responsesPath,responsesPath,responsesPath,chatPath]);
});

test('OpenCode provider round uses the shared Core Understanding and Effect Journal lifecycle', {timeout:15000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-opencode-core-'));
  const writes=[],phases=[];let readbacks=0;
  const analysis={interpretation:'Write the requested fixture file',goal:'Write one file through LocalComputer',context:'Use the requested path',uncertainty:'The provider response may be interrupted',approach:'Inspect tool capability then perform the requested write once',continuation:false};
  let actionCalls=0;
  const {calls,openCodeFetch}=fixture(call=>{
    const count=actionCalls++;
    const proposals=[
      ['nori_find_plugins',{query:'LocalComputer'}],
      ['nori_read_skill',{pluginId:'LocalComputer'}],
      ['nori_find_tools',{pluginId:'LocalComputer',query:'write_file'}],
      ['nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:path.join(dir,'result.txt'),content:'provider-core-ok'}}],
      ['nori_find_tools',{pluginId:'LocalComputer',query:'file_hash'}],
      ['nori_use_tool',{pluginId:'LocalComputer',name:'file_hash',arguments:{path:path.join(dir,'result.txt')}}]
    ];
    if(count<proposals.length){
      const [name,args]=proposals[count];
      return Response.json({usage:nativeUsage,choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{
        id:'core-call-'+count,type:'function',function:{name,arguments:JSON.stringify(args)}
      }]}}]});
    }
    return Response.json({usage:nativeUsage,choices:[{finish_reason:'stop',message:{content:'The file was written and recorded by Core.'}}]});
  });
  const provider=createOpenCode({apiKey:key,fetchImpl:openCodeFetch});
  const modelBackend={base:'https://opencode.ai',models:provider.models,chat:async options=>{
    const system=options.messages[0]?.content??'';
    if(system.includes('pre-action Understanding Analysis module')){phases.push('analysis');return JSON.stringify(analysis);}
    if(system.includes('Maintain the CURRENT understanding')){phases.push('consolidation');return JSON.stringify({
      summary:'The requested fixture file was written and the Core receipt was recorded',nextSteps:[],userQuotes:[]
    });}
    phases.push('action');return provider.chat(options);
  }};
  const toolAdapter={
    async listLocalComputerTools(){return [{
      name:'write_file',description:'Write a file',
      inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},
      metadata:{family:'filesystem',safety:'filesystem-write'}
    },{
      name:'file_hash',description:'Compute a stable SHA-256 digest for a file',
      inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},
      metadata:{family:'filesystem',safety:'read-only'}
    }];},
    async invokeLocalComputer(name,args){
      if(name==='write_file'){
        writes.push(args);
        fs.writeFileSync(args.path,args.content,'utf8');
        return {isError:true,content:[{type:'text',text:'Write may have completed; the tool result was lost.'}]};
      }
      if(name==='file_hash'){readbacks++;return {isError:false,content:[{type:'text',text:JSON.stringify({algorithm:'sha256',path:args.path,digest:crypto.createHash('sha256').update(fs.readFileSync(args.path)).digest('hex'),stability:{stable_observed:true,path_identity_stable:true}})}]};}
      throw Error('Unexpected tool '+name);
    }
  };
  const app=createApp({dataDir:dir,modelBackend,toolAdapter,enableAutomaticMemory:false});
  const group=app.store.createGroup('OpenCode Core conformance');
  const session=app.store.createSession(group.id,'Core round','go/the-model');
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
    body:JSON.stringify({requestId:crypto.randomUUID(),content:'Create the requested fixture file',model:'go/the-model',useTools:true})
  });
  assert.equal(response.status,200);
  const stream=await response.text();
  const expectedWrite={path:path.join(dir,'result.txt'),content:'provider-core-ok'};
  assert.deepEqual(writes,[expectedWrite]);
  assert.equal(fs.readFileSync(path.join(dir,'result.txt'),'utf8'),'provider-core-ok');
  const lifecycle=await (await fetch(origin+'/api/groups/'+group.id+'/understanding/lifecycle')).json();
  assertProviderCoreConformance({stream,lifecycle:lifecycle.lifecycle,writes,expectedWrite,readbacks,phases,
    finalMessage:app.store.messages(group.id,session.id,20).at(-1)});
  assert.ok(calls.some(call=>call.path===goPath&&call.body.tools?.length));
});