import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {safeHttpGet} from '../src/core/web-security.js';
import {createSearxngRuntime,upgradeGeneratedSearxngConfig} from '../src/core/searxng-runtime.js';

import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const listen=async server=>{await listenFetchSafe(server);return 'http://127.0.0.1:'+server.address().port;};
const close=server=>new Promise(resolve=>server.close(resolve));

test('SearXNG rejects invalid managed runtime ports before creating runtime files',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-searxng-port-'));
  try{
    for(const port of ['-1','65536','8080.5','8e3','abc']){
      const runtime=createSearxngRuntime(folder,{env:{NORI_SEARXNG_PORT:port}});
      await assert.rejects(runtime.start(),error=>error.status===503&&/NORI_SEARXNG_PORT/.test(error.message));
    }
    assert.deepEqual(fs.readdirSync(folder),[]);
  }finally{fs.rmSync(folder,{force:true,recursive:true});}
});

test('SearXNG defaults to managed multi-engine search and respects the saved custom endpoint and Workspace permission',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-searxng-'));
  const calls=[];
  const fixture=name=>http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    calls.push({name,engines:url.searchParams.get('engines'),query:url.searchParams.get('q')});
    assert.equal(url.pathname,'/search');
    assert.equal(url.searchParams.get('format'),'json');
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({results:[{title:'Sources',url:'https://example.com/docs',content:'Public docs',engines:['bing','brave']}],
      unresponsive_engines:[['google','access denied']]}));
  });
  const managed=fixture('managed'),custom=fixture('custom');
  const ownURL=await listen(managed),customURL=await listen(custom);
  let starts=0;
  const callsInChat=[
    ['nori_find_plugins',{query:'SearXNG'}],
    ['nori_read_skill',{pluginId:'SearXNG'}],
    ['nori_find_tools',{pluginId:'SearXNG',query:'searxng_search'}],
    ['nori_use_tool',{pluginId:'SearXNG',name:'searxng_search',arguments:{query:'search from the chat'}}]
  ];
  const modelBackend={base:'mock://searxng',models:async()=>[{id:'fixture',name:'Fixture'}],async chat({messages}){
    const responses=messages.filter(message=>message.role==='tool');
    const next=callsInChat[responses.length];
    if(next)return {content:'',tool_calls:[{function:{name:next[0],arguments:next[1]}}]};
    const outcome=JSON.parse(responses.at(-1).content);
    assert.equal(outcome.status,'success');
    assert.match(outcome.output,/https:\/\/example\.com\/docs/);
    return {content:'Search verified by SearXNG.',tool_calls:[]};
  }};
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:dir,modelBackend,enableAutomaticMemory:false,searxngRuntime:{
    status:async()=>({state:'stopped'}),start:async()=>{starts++;return {state:'running',url:ownURL}}
  }});
  try{
    const address=await listen(app.server);
    const route='/api/plugins/SearXNG';
    const request=(page,method='GET',body)=>fetch(address+page,{method,
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const initial=(await (await request(route+'/settings')).json()).settings;
    assert.equal(initial.mode,'managed');
    assert.deepEqual(initial.engines,['yandex','yahoo','mwmbl','wikipedia']);
    const testResult=await request(route+'/test','POST',initial);
    assert.equal(testResult.status,200);
    assert.deepEqual((await testResult.json()).sources,['bing','brave']);
    assert.equal(starts,1);
    assert.equal(calls.at(-1).engines,initial.engines.join(','));
    const a=app.store.createGroup('SearXNG on'),b=app.store.createGroup('SearXNG off');
    const web='/api/groups/'+a.id+'/plugins/WebAccess';
    const info=async()=> (await (await request(web+'/providers')).json()).providers;
    assert.equal((await info()).find(p=>p.id==='searxng').state,'starts_on_search');
    assert.equal((await info()).find(p=>p.id==='searxng').default,true);
    assert.equal((await info()).find(p=>p.id==='brave').configured,false);
    assert.equal(starts,1,'metadata must not launch runtime');
    assert.match((await (await request(web+'/tools?query=web_search')).json()).tools[0].description,/searxng=starts_on_search/);
    assert.equal((await request(web+'/mode','PUT',{mode:'allow',expectedRevision:0,acknowledgedRisk:true})).status,200);
    const webTicket=async(args={query:'normal web search'})=>(await (await request(web+'/prepare','POST',{toolName:'web_search',arguments:args})).json()).approval;
    const executeWeb=async(ticket)=>request(web+'/execute','POST',{ticketId:ticket.ticketId,confirmed:true});
    const managedResult=await executeWeb(await webTicket());
    assert.equal(managedResult.status,200);
    assert.equal((await managedResult.json()).execution.result.structuredContent.provider,'searxng');
    assert.deepEqual(calls.at(-1),{name:'managed',engines:initial.engines.join(','),query:'normal web search'});
    assert.equal(starts,2);
    const bad=await request(web+'/prepare','POST',{toolName:'web_search',arguments:{query:'test',searxngURL:'http://127.0.0.1:9999'}});
    assert.equal(bad.status,400,'model may not supply an operator-only endpoint');
    const plugin=id=>'/api/groups/'+id+'/plugins/SearXNG';
    const toolBody={toolName:'searxng_search',arguments:{query:'test sources',limit:4}};
    assert.equal((await request(plugin(a.id)+'/prepare','POST',toolBody)).status,403);
    assert.equal((await request(plugin(a.id)+'/mode','PUT',{mode:'ask',expectedRevision:1})).status,200);
    const ticket=async()=> (await (await request(plugin(a.id)+'/prepare','POST',toolBody)).json()).approval;
    const first=await ticket();
    const staleWeb=await webTicket();
    assert.equal(first.requiresConfirmation,true);
    assert.equal((await request(plugin(a.id)+'/execute','POST',{ticketId:first.ticketId,confirmed:false})).status,403);
    const customSettings={mode:'custom',url:customURL.replace('127.0.0.1','localhost'),engines:['brave','bing'],expectedRevision:0};
    assert.equal((await request(route+'/settings','PUT',customSettings)).status,200);
    assert.equal((await request(route+'/settings','PUT',customSettings)).status,409);
    assert.equal((await executeWeb(staleWeb)).status,409);
    assert.equal((await info()).find(p=>p.id==='searxng').state,'configured_unverified');
    const customWeb=await executeWeb(await webTicket());
    assert.equal(customWeb.status,200);
    assert.deepEqual(calls.at(-1),{name:'custom',engines:'brave,bing',query:'normal web search'});
    assert.equal((await executeWeb(await webTicket({query:'alternate sources',engines:['brave']}))).status,200);
    assert.deepEqual(calls.at(-1),{name:'custom',engines:'brave',query:'alternate sources'});
    assert.equal((await executeWeb(await webTicket({query:'reject unknown engine',engines:['unselected']}))).status,400);
    assert.equal((await request(plugin(a.id)+'/execute','POST',{ticketId:first.ticketId,confirmed:true})).status,409);
    const next=await ticket();
    const execution=await request(plugin(a.id)+'/execute','POST',{ticketId:next.ticketId,confirmed:true});
    assert.equal(execution.status,200);
    const captured=(await execution.json()).execution.result.structuredContent;
    assert.deepEqual(captured.results[0].sources,['bing','brave']);
    assert.deepEqual(captured.unavailable,[{name:'google',reason:'access denied'}]);
    assert.deepEqual(calls.at(-1),{name:'custom',engines:'brave,bing',query:'test sources'});
    assert.equal(starts,2);
    assert.equal((await request(plugin(b.id)+'/prepare','POST',toolBody)).status,403);
    assert.equal((await request(route+'/settings','PUT',{...customSettings,url:'http://192.168.1.1',expectedRevision:1})).status,403);
    assert.equal((await request(plugin(a.id)+'/mode','PUT',{mode:'allow',expectedRevision:2,acknowledgedRisk:true})).status,200);
    const chat=app.store.createSession(a.id,'Search Chat','fixture');
    const reply=await request('/api/groups/'+a.id+'/sessions/'+chat.id+'/chat','POST',{
      content:'Search public sources with SearXNG',model:'fixture',useTools:true
    });
    assert.equal(reply.status,200);
    assert.match(await reply.text(),/Search verified by SearXNG\./);
    assert.deepEqual(calls.at(-1),{name:'custom',engines:'brave,bing',query:'search from the chat'});
  }finally{
    if(app.server.listening)await close(app.server);
    await app.autoRollover.close();
    await app.memory.close();
    await Promise.all([close(managed),close(custom)]);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});
  }
});

test('A configured SearXNG loopback origin supports a dynamic port without granting other loopback destinations',async()=>{
  const visited=[];
  const configured='http://127.0.0.1:12345';
  const other='http://127.0.0.1:12346';
  const requestImpl=async url=>{
    visited.push(url.href);
    return url.pathname==='/search'
      ?{status:302,headers:{location:other+'/secret'},body:Buffer.alloc(0)}
      :{status:200,headers:{},body:Buffer.from('unexpected')};
  };
  await assert.rejects(()=>safeHttpGet(configured+'/search',{requestImpl}),error=>error.status===403);
  await assert.rejects(()=>safeHttpGet(configured+'/search',{requestImpl,allowLocalOrigin:configured}),error=>error.status===403);
  assert.deepEqual(visited,[configured+'/search']);
});

test('Only exact earlier managed YAML is migrated, keeping its secret and operator-edited configuration intact',()=>{
 const secret='a'.repeat(64);
 const prior=['use_default_settings: true','general:','  instance_name: "Nori SearXNG"','search:','  formats: [html, json]','server:','  secret_key: "'+secret+'"','  limiter: false','  image_proxy: false','engines:',...['bing','brave','wikipedia','duckduckgo','google'].flatMap(e=>['  - name: '+e,'    disabled: false']),''].join('\n');
 const migrated=upgradeGeneratedSearxngConfig(prior);
 assert.ok(migrated.includes(secret));for(const engine of ['yandex','mwmbl','yahoo','bing','brave'])assert.ok(migrated.includes('name: '+engine));
 assert.equal(upgradeGeneratedSearxngConfig(prior+'# user edited\n'),null);
 assert.equal(upgradeGeneratedSearxngConfig(migrated),null);
});
