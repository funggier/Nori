import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import {runAgentTurn} from '../src/core/agent.js';
import {createChatGPT} from '../src/core/chatgpt.js';
import {createModelProviders} from '../src/core/model-providers.js';
import {createOllama} from '../src/core/ollama.js';
import {createOpenCode} from '../src/core/opencode.js';
import {createOpenRouter} from '../src/core/openrouter.js';
import {createStore} from '../src/core/storage.js';

const messages=[{role:'system',content:'Nori'},{role:'user',content:'Hello'}];
const completion=()=>Response.json({choices:[{message:{content:'answer'},finish_reason:'stop'}]});
const responseAnswer={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'answer'}]}]};
const status400={status:400};

test('Ollama uses named /api/show values for explicit effort and preserves boolean/default requests',async t=>{
  const calls=[];
  const server=createServer(async(req,res)=>{
    const bytes=[];
    for await(const chunk of req)bytes.push(chunk);
    const body=JSON.parse(Buffer.concat(bytes));
    calls.push({route:req.url,body});
    const reply=req.url==='/api/show'
      ?{thinking:{values:body.model==='names'?['high','low','low','max']:[true,false]}}
      :{message:{content:'answer'}};
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(reply));
  });
  await listenFetchSafe(server);
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const adapter=createOllama('http://127.0.0.1:'+server.address().port);
  const registry=createModelProviders({store:{readModelProviderSettings:()=>({})},ollama:adapter});
  assert.deepEqual(await registry.reasoningEfforts('names'),['low','high']);
  assert.deepEqual(await registry.reasoningEfforts('boolean'),[]);
  const send=(model,reasoningEffort,think)=>adapter.chat({model,messages,stream:false,think,reasoningEffort});
  await assert.rejects(send('names','xhigh'),status400);
  await assert.rejects(send('names','high',false),status400);
  await assert.rejects(send('boolean','low'),status400);
  assert.equal(await send('names','high',true),'answer');
  assert.equal(await send('boolean','default',false),'answer');
  assert.equal(await send('boolean'),'answer');
  const chats=calls.filter(call=>call.route==='/api/chat');
  assert.deepEqual(chats.map(call=>call.body.think),['high',false,undefined]);
  assert.equal(Object.hasOwn(chats.at(-1).body,'think'),false);
  assert.equal(calls.filter(call=>call.route==='/api/show').length,2);
});

test('OpenRouter catalog effort metadata drives the request and supported provider routing',async()=>{
  const sent=[];
  const router=createOpenRouter({apiKey:'fake-key',fetchImpl:async(url,{body})=>{
    const route=new URL(url).pathname;
    if(route.endsWith('/key'))return Response.json({data:{}});
    if(route.endsWith('/models'))return Response.json({data:[
      {id:'vendor/levels',supported_parameters:['reasoning'],reasoning:{supported_efforts:['xhigh','low','none','max']}},
      {id:'vendor/boolean',supported_parameters:['reasoning']},
      {id:'vendor/all',supported_parameters:['reasoning'],reasoning:{supported_efforts:null}}
    ]});
    sent.push(JSON.parse(body));
    return completion();
  }});
  assert.deepEqual((await router.models()).map(item=>item.reasoningEfforts),[
    ['low','xhigh'],[],['low','medium','high','xhigh']
  ]);
  const send=(model,reasoningEffort,think)=>router.chat({model,messages,stream:false,reasoningEffort,think});
  await assert.rejects(send('vendor/boolean','high'),status400);
  await assert.rejects(send('vendor/levels','medium'),status400);
  await assert.rejects(send('vendor/levels','xhigh',false),status400);
  assert.equal(await send('vendor/levels','xhigh'),'answer');
  assert.equal(await send('vendor/boolean','default',true),'answer');
  assert.equal(await send('vendor/levels'),'answer');
  assert.deepEqual(sent.map(body=>body.reasoning),[{effort:'xhigh'},{enabled:true},undefined]);
  assert.deepEqual(sent[0].provider,{require_parameters:true});
  assert.equal(sent[1].provider,undefined);
});

test('OpenCode effort uses only the provider channel that advertises support for that model',async()=>{
  const reasoning={supported:true,effort:['medium','xhigh','max']};
  const definitions={
    'native-responses':{id:'native-responses',type:'chat',capabilities:{reasoning},
      api:{responses:{base_url:'https://opencode.ai/inference/openai/v1'}}},
    'no-native-channel':{id:'no-native-channel',type:'chat',capabilities:{reasoning}},
    'native-chat':{id:'native-chat',type:'chat',capabilities:{reasoning},
      api:{'chat-completions':{base_url:'https://opencode.ai/inference/go/openai/v1'}}},
    'other-tier':{id:'other-tier',type:'chat',capabilities:{reasoning},
      api:{responses:{base_url:'https://opencode.ai/inference/openai/v1'}}}
  };
  const sent=[];
  const adapter=createOpenCode({apiKey:'fake-key',fetchImpl:async(url,{body})=>{
    const route=new URL(url).pathname;
    if(route==='/console/api/v1/models')return Response.json({
      opencode:{models:{primary:definitions['native-responses'],unknown:definitions['no-native-channel']}},
      'opencode-go':{models:{chat:definitions['native-chat'],mismatch:definitions['other-tier']}}
    });
    if(route==='/inference/v1/models')return Response.json({
      data:[{id:'native-responses',type:'chat'},definitions['no-native-channel']]
    });
    sent.push({route,body:JSON.parse(body)});
    return route.endsWith('/responses')?Response.json(responseAnswer):completion();
  }});
  assert.deepEqual(Object.fromEntries((await adapter.models()).map(model=>[model.id,model.reasoningEfforts])),{
    'console/native-responses':['medium','xhigh'],'console/no-native-channel':[],
    'go/native-chat':['medium','xhigh'],'go/other-tier':[]
  });
  const send=(model,reasoningEffort)=>adapter.chat({model,messages,stream:false,reasoningEffort});
  await assert.rejects(send('go/other-tier','medium'),status400);
  await assert.rejects(send('console/native-responses','low'),status400);
  assert.equal(await send('console/native-responses','xhigh'),'answer');
  assert.equal(await send('go/native-chat','medium'),'answer');
  assert.equal(await send('console/native-responses','default'),'answer');
  assert.deepEqual(sent.map(call=>call.route),['/inference/openai/v1/responses',
    '/inference/go/openai/v1/chat/completions','/inference/openai/v1/chat/completions']);
  assert.deepEqual(sent[0].body.reasoning,{effort:'xhigh'});
  assert.equal(sent[1].body.reasoning_effort,'medium');
  assert.equal(sent[2].body.reasoning_effort,undefined);
});

test('ChatGPT plan uses account model levels and sends effort on signed-in, stateless Responses only',async()=>{
  const sent=[],profiles=[];
  const adapter=createChatGPT({auth:{
    visible:()=>({sharing:true}),
    credentials:async profileId=>{
      profiles.push(profileId);
      return {profileId:'profile',access:'test-access'};
    }
  },fetchImpl:async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer test-access');
    if(url.endsWith('/models'))return Response.json({models:[
      {slug:'tiered',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'xhigh'},{effort:'max'}]},
      {slug:'unknown',visibility:'list',supports_reasoning:true}
    ]});
    assert.equal(url,'https://api.openai.com/v1/responses');
    sent.push(JSON.parse(options.body));
    return new Response('data: '+JSON.stringify({
      type:'response.completed',response:responseAnswer
    })+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
  }});
  const registry=createModelProviders({store:{readModelProviderSettings:()=>({})},chatGPTAuth:{
    visible:()=>({sharing:true}),credentials:async profileId=>{
      profiles.push(profileId);
      return {profileId:'profile',access:'test-access'};
    }
  },chatGPTFetch:async()=>Response.json({models:[
    {slug:'tiered',visibility:'list',supported_reasoning_levels:[{effort:'low'}]}
  ]})});
  assert.deepEqual(await registry.reasoningEfforts('chatgpt://tiered',{chatGPTProfileId:'profile'}),['low']);
  assert.deepEqual((await adapter.models()).map(model=>model.reasoningEfforts),[['low','xhigh'],[]]);
  const chat=(model,reasoningEffort,think)=>adapter.chat({model,messages,chatGPTProfileId:'profile',
    stream:false,reasoningEffort,think});
  await assert.rejects(chat('unknown','low'),status400);
  await assert.rejects(chat('tiered','xhigh',false),status400);
  assert.equal(await chat('tiered','xhigh'),'answer');
  assert.equal(await chat('unknown','default'),'answer');
  assert.deepEqual(sent.map(body=>body.reasoning),[{effort:'xhigh'},undefined]);
  for(const body of sent){
    assert.equal(body.stream,true);
    assert.equal(body.store,false);
    assert.equal(body.input[0].role,'developer');
  }
  assert.equal(profiles[0],'profile');
  assert.ok(profiles.slice(2).every(profile=>profile==='profile'));
});

test('Reasoning effort survives Session rollover and restart and clears when model or Think changes',t=>{
  const data=mkdtempSync(join(tmpdir(),'nori-effort-'));
  t.after(()=>rmSync(data,{recursive:true,force:true}));
  const store=createStore(data);
  const group=store.createGroup('Effort');
  const session=store.createSession(group.id,'Chat','first');
  assert.equal(session.reasoningEffort,'default');
  const read=()=>store.getWorkspace(group.id);
  const change=options=>store.updateWorkspace(group.id,{expectedRevision:read().revision,...options});
  change({model:'first',reasoningEffort:'high'});
  assert.equal(store.getSession(group.id,session.id).reasoningEffort,'high');
  assert.equal(store.createHandoffSession(group.id,session.id,{}).reasoningEffort,'high');
  assert.ok(createStore(data).listSessions(group.id).every(item=>item.reasoningEffort==='high'));
  assert.throws(()=>change({thinkMode:'off',reasoningEffort:'low'}),status400);
  assert.throws(()=>change({reasoningEffort:'max'}),status400);
  assert.equal(change({thinkMode:'off'}).reasoningEffort,'default');
  assert.throws(()=>change({reasoningEffort:'low'}),status400);
  assert.equal(change({model:'second',thinkMode:'auto',reasoningEffort:'high'}).reasoningEffort,'high');
  assert.equal(change({model:'third'}).reasoningEffort,'default');
});

test('Agent forwards the selected reasoning effort into tool-capable model rounds',async()=>{
  const observed=[];
  const modelBackend={chat:async options=>{
    observed.push(options.reasoningEffort);
    return {content:'complete',role:'assistant',tool_calls:[]};
  }};
  const turn=await runAgentTurn({modelBackend,model:'test',messages,reasoningEffort:'high'});
  assert.equal(turn.content,'complete');
  assert.deepEqual(observed,['high']);
});
