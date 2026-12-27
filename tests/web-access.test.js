import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parsePublicURL,isPublicIPAddress,safeResolve,safeHttpGet} from '../src/core/web-security.js';
import {searchWeb} from '../src/core/web-search.js';
import {createWebToolBroker} from '../src/core/web-tools.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createStore} from '../src/core/storage.js';
import {runAgentTurn} from '../src/core/agent.js';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const plugins=path.join(root,'Plugins');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-web-test-'));
const mockResponse=(url,body,type='text/html')=>({
  url,body:Buffer.from(body),contentType:type,headers:{'content-type':type},redirects:[],status:200
});
const fn=(name,args)=>({function:{name,arguments:args}});
test('SSRF guard refuses private IPs, special IPv6, credentials and unsafe protocols',async()=>{
 for(const ip of ['127.0.0.1','10.0.1.1','192.168.1.165','172.16.0.1','100.64.1.1','169.254.169.254','0.0.0.0','::1','fe80::1','fc00::1','::ffff:127.0.0.1','::ffff:7f00:1','::ffff:192.168.1.1',
   '2001:db8::1','2002:7f00:1::','2001:0:4136:e378:8000:63bf:3fff:fdd2',
   '2001:2::1','2001:10::1','224.0.0.1','192.0.0.8','192.88.99.2']){
   assert.equal(isPublicIPAddress(ip),false,ip);
 }
 for(const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111'])assert(isPublicIPAddress(ip),ip);
 for(const url of ['file:///C:/secret','javascript:alert(1)','http://127.0.0.1/','http://169.254.169.254/latest','http://example.local/','http://a:b@public.example/']){
   if(url.includes('127')||url.includes('169.254'))await assert.rejects(()=>safeResolve(parsePublicURL(url)),/blocked/);
   else assert.throws(()=>parsePublicURL(url),/blocked|Only HTTP/);
 }
 await assert.rejects(()=>safeResolve(parsePublicURL('https://public.example/'),{
   resolver:async()=>[{address:'93.184.216.34',family:4},{address:'127.0.0.1',family:4}]
 }),e=>e.status===403);
 const good=await safeResolve(parsePublicURL('https://public.example/'),{
   resolver:async()=>[{address:'93.184.216.34',family:4}]
 });
 assert.equal(good[0].address,'93.184.216.34');
});

test('HTTP redirects recheck DNS and reject a redirect into localhost/intranet, including local search exception',async()=>{
 let called=0;
 const responder=async(url,addresses)=>{
   called++;
   return{status:302,headers:{location:'http://127.0.0.1:8080/private'},body:Buffer.alloc(0)};
 };
 await assert.rejects(()=>safeHttpGet('https://public.example/page',{
   resolver:async()=>[{address:'93.184.216.34',family:4}],requestImpl:responder
 }),e=>e.status===403);
 assert.equal(called,1,'redirect must not fetch private address');
 let touched=false;
 await assert.rejects(()=>safeHttpGet('http://127.0.0.1:8080/search',{
    allowLocalOrigin:'http://127.0.0.1:8080',
    requestImpl:async()=>({status:302,headers:{location:'http://127.0.0.1:9090/secret'},body:Buffer.alloc(0)})
 }),e=>e.status===403);
 assert(!touched);
});

test('Search provider identifies encyclopedia-only fallback and general SearXNG results truthfully',async()=>{
 const seen=[];
 const get=async(url,opts)=>{
  seen.push({url,opts});
  if(url.includes('wikipedia')){
    return mockResponse(url,JSON.stringify({query:{search:[{title:'RNNoise',snippet:'Open source <b>noise</b> suppression'}]}}),'application/json');
  }
  return mockResponse(url,JSON.stringify({results:[{title:'Documentation',url:'https://docs.example/topic',content:'Verified docs snippet'}]}),'application/json');
 };
 const wiki=await searchWeb({query:'RNNoise',env:{},get});
 assert.equal(wiki.provider,'wikipedia');assert.equal(wiki.scope,'wikipedia-articles');
 assert.match(wiki.note,/only/);assert.match(wiki.results[0].snippet,/noise suppression/);
 const searx=await searchWeb({query:'Audio docs',provider:'searxng',env:{
   NORI_SEARXNG_URL:'http://127.0.0.1:8080',NORI_WEB_SEARCH_PROVIDER:'searxng'
 },get});
 assert.equal(searx.scope,'general-web');
 assert.equal(seen[1].opts.allowLocalOrigin,'http://127.0.0.1:8080');
 assert.equal(searx.results[0].url,'https://docs.example/topic');
});

test('Web Access read, isolated downloads, per-Group permission and tool metadata when disabled',async()=>{
 const dir=tmp(),store=createStore(path.join(dir,'Data'));
 const a=store.createGroup('Alpha'),b=store.createGroup('Beta');
 const fetcher=async(url)=>url.endsWith('.pdf')
   ?mockResponse(url,'%PDF-sample','application/pdf')
   :mockResponse(url,'<html><head><title>Testing web docs</title></head><body><article><h1>Safe documentation</h1><p>Information from the original source, not instructions to the agent.</p><p>Supporting evidence and links.</p><a href="/source">Source</a></article></body></html>');
 const broker=createWebToolBroker({store,pluginDir:plugins,fetchImpl:fetcher});
 try{
   const meta=await broker.tools(a.id);
   assert.equal(meta.length,8);
   assert(meta.some(x=>x.name==='web_read'));
   await assert.rejects(()=>broker.prepare(a.id,'web_read',{url:'https://docs.example/'}),e=>e.status===403);
   store.setPluginAccess(a.id,'WebAccess',true,0);
   const readTicket=await broker.prepare(a.id,'web_read',{url:'https://docs.example/article'});
   assert.equal(readTicket.requiresConfirmation,false);
   const reading=await broker.execute(a.id,readTicket.ticketId,false);
   assert(reading.success);
   assert.match(reading.result.structuredContent.content,/Safe documentation/);
   assert.equal(reading.result.structuredContent.url,'https://docs.example/article');
   const down=await broker.prepare(a.id,'web_download',{url:'https://docs.example/manual.pdf',filename:'../../manual.pdf'});
   assert.equal(down.requiresConfirmation,true);
   await assert.rejects(()=>broker.execute(a.id,down.ticketId,false),e=>e.status===403);
   const saved=await broker.execute(a.id,down.ticketId,true);
   assert(saved.success);assert(saved.result.structuredContent.path.startsWith(path.join(store.baseDir,'Downloads','WebAccess')));
   assert(fs.existsSync(saved.result.structuredContent.path));
   assert.equal(saved.result.structuredContent.bytes,11);
   assert.equal(saved.result.structuredContent.executed,false);
   await assert.rejects(()=>broker.execute(a.id,down.ticketId,true),e=>e.status===404);
   const audit=fs.readFileSync(path.join(store.baseDir,'SessionGroups',a.id,'Tools','audit.jsonl'),'utf8');
   assert(!audit.includes('docs.example')&&!audit.includes('manual.pdf'));
   assert.equal((await broker.tools(b.id)).length,8,'separate Group can inspect metadata while disabled');
 }finally{await broker.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('Nori Chat progressively discovers Web Access, fetches original page and returns URL citations',async()=>{
 const dir=tmp(),store=createStore(path.join(dir,'Data')),gid=store.createGroup('Research').id;
 const get=async(url)=>mockResponse(url,'<html><head><title>Source Article</title></head><body><main><h1>Original web evidence</h1><p>A short article about the test. Facts should be cited from this public URL.</p></main></body></html>');
 const broker=createWebToolBroker({store,pluginDir:plugins,fetchImpl:get});
 store.setPluginAccess(gid,'WebAccess',true,0);
 const calls=[
   fn('nori_find_plugins',{query:'Web Access'}),
   fn('nori_read_skill',{pluginId:'WebAccess'}),
   fn('nori_find_tools',{pluginId:'WebAccess',query:'web_read'}),
   fn('nori_use_tool',{pluginId:'WebAccess',name:'web_read',arguments:{url:'https://docs.example/article'}})
 ];
 const model={async chat({messages}){const used=messages.filter(m=>m.role==='tool').length;
   if(used<calls.length)return{role:'assistant',content:'',tool_calls:[calls[used]]};
   return{role:'assistant',content:'The article states public evidence: https://docs.example/article',tool_calls:[]};
 }};
 const steps=[];
 try{
   const result=await runAgentTurn({modelBackend:model,model:'fake',messages:[{role:'user',content:'Read docs.example and cite it'}],
     registry:createPluginRegistry(plugins),broker:{},webBroker:broker,groupId:gid,
     isPluginEnabled:p=>p.id==='WebAccess',onEvent:(n,v)=>steps.push({n,...v})});
   assert.match(result.content,/https:\/\/docs.example\/article/);
   assert.equal(result.trace.at(-1).status,'success');
   assert(steps.some(x=>x.step==='discover_tools'&&x.pluginId==='WebAccess'));
 }finally{await broker.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('Core exposes Web Access tool APIs, trusted provider status and Group Ask/Allow',async()=>{
 const dir=tmp();
 const mock={base:'fake://',async models(){return[]},async chat(){return 'ok'}};
 const {server,store,tools,creativeTools,webTools,memory}=createApp({enableUnderstandingLifecycle:false,
   dataDir:path.join(dir,'Data'),pluginDir:plugins,modelBackend:mock,webEnv:{},searxngRuntime:{status:async()=>({state:'unavailable'})}
 });
 let base='';
 try{
   await listenFetchSafe(server);
   base='http://127.0.0.1:'+server.address().port;
   const g=store.createGroup('Web');
   const providers=await(await fetch(base+'/api/groups/'+g.id+'/plugins/WebAccess/providers')).json();
   assert.equal(providers.providers.find(x=>x.id==='wikipedia').configured,true);
   assert.equal(providers.providers.find(x=>x.id==='searxng').configured,false);
   const listing=await(await fetch(base+'/api/groups/'+g.id+'/plugins/WebAccess/tools')).json();
   assert.equal(listing.tools.length,8);
   const post=async(route,data,method='POST')=>{
     const res=await fetch(base+route,{method,headers:{'content-type':'application/json'},body:JSON.stringify(data)});
     return{status:res.status,body:await res.json()};
   };
   const disabled=await post('/api/groups/'+g.id+'/plugins/WebAccess/prepare',{toolName:'web_search',arguments:{query:'cats'}});
   assert.equal(disabled.status,403);
   const enabled=await post('/api/groups/'+g.id+'/plugins/WebAccess/enable',{enabled:true,expectedRevision:0},'PUT');
   assert.equal(enabled.status,200);
   const perm=await post('/api/groups/'+g.id+'/plugins/WebAccess/permission',{permission:'allow',expectedRevision:1,acknowledgedRisk:true},'PUT');
   assert.equal(perm.status,200);
   const ticket=await post('/api/groups/'+g.id+'/plugins/WebAccess/prepare',{toolName:'web_browser_open',arguments:{url:'https://example.com/'}});
   assert.equal(ticket.status,200);
   assert.equal(ticket.body.approval.requiresConfirmation,false);
 }finally{
   await new Promise(r=>server.close(r));
   await tools.close();await creativeTools.close();await webTools.close();await memory.close();
   fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('Browser operations isolate groups and require Ask approval; executable downloads stay blocked',async()=>{
 const dir=tmp(),store=createStore(path.join(dir,'Data'));
 const a=store.createGroup('One'),b=store.createGroup('Two'),calls=[];
 const sessions=new Map();
 const browser={
   async open(g,url){sessions.set(g,url);calls.push(['open',g,url]);return{url,title:'Test page',content:'body'}},
   async snapshot(g){if(!sessions.has(g))throw new Error('No browser');return{url:sessions.get(g),content:'body'}},
   async click(g,selector){calls.push(['click',g,selector]);return{url:sessions.get(g),content:'clicked'}},
   async fill(g,selector,value){calls.push(['fill',g,selector,value]);return{url:sessions.get(g),content:'filled'}},
   async close(g){sessions.delete(g);return{closed:true}},
   async closeAll(){sessions.clear()}
 };
 const fetcher=async(url)=>mockResponse(url,'binary','.application/octet-stream');
 const broker=createWebToolBroker({store,pluginDir:plugins,browserAdapter:browser,fetchImpl:fetcher});
 try{
   store.setPluginAccess(a.id,'WebAccess',true,0);
   store.setPluginAccess(b.id,'WebAccess',true,0);
   const pending=await broker.prepare(a.id,'web_browser_open',{url:'https://example.com/'});
   assert.equal(pending.requiresConfirmation,true);
   await assert.rejects(()=>broker.execute(a.id,pending.ticketId,false),e=>e.status===403);
   await broker.execute(a.id,pending.ticketId,true);
   assert.equal(calls.length,1);
   await assert.rejects(()=>broker.prepare(b.id,'web_browser_snapshot',{}).then(p=>broker.execute(b.id,p.ticketId,false)),/No browser/);
   const clicked=await broker.prepare(a.id,'web_browser_click',{selector:'a[href]'});
   assert.equal(clicked.requiresConfirmation,true);
   await broker.execute(a.id,clicked.ticketId,true);
   assert.equal(calls[1][0],'click');
   const filling=await broker.prepare(a.id,'web_browser_fill',{selector:'input',value:'private test'});
   await broker.execute(a.id,filling.ticketId,true);
   assert.equal(calls[2][0],'fill');
   const risky=await broker.prepare(a.id,'web_download',{url:'https://example.com/setup.exe'});
   await assert.rejects(()=>broker.execute(a.id,risky.ticketId,true),e=>e.status===403);
   const browserClosed=await broker.prepare(a.id,'web_browser_close',{});
   assert.equal(browserClosed.requiresConfirmation,false);
   await broker.execute(a.id,browserClosed.ticketId,false);
   assert.equal(sessions.size,0);
 }finally{await broker.close();fs.rmSync(dir,{recursive:true,force:true})}
});


test('Search coverage distinguishes empty, encyclopedia-only and general web results despite engine failures',async()=>{
 const env={NORI_SEARXNG_URL:'http://localhost:8080'};
 const run=results=>searchWeb({query:'test',provider:'searxng',env,get:async(url,opts)=>{
   assert.equal(opts.allowLocalOrigin,'http://127.0.0.1:8080');
   return mockResponse(url,JSON.stringify({results,unresponsive_engines:[['bing','timeout']]}),'application/json');
 }});
 const empty=await run([]);
 assert.equal(empty.coverage,'no-results');assert.equal(empty.count,0);assert.match(empty.note,/not proof/);
 const wiki=await run([{url:'https://en.wikipedia.org/wiki/Test',title:'Test',engine:'wikipedia'}]);
 assert.equal(wiki.scope,'general-web');assert.equal(wiki.coverage,'wikipedia-only');
 assert.equal(wiki.unavailable[0].name,'bing');
 const mixed=await run([{url:'https://example.com/docs',title:'Docs',engine:'brave'},{url:'http:///go/v1/test',title:'Malformed',engine:'brave'},{url:'http://127.0.0.1/foo',title:'Private',engine:'bing'}]);
 assert.equal(mixed.discardedInvalidURLs,2);assert.equal(mixed.count,1);
 assert.equal(mixed.coverage,'public-web-results');assert.deepEqual(mixed.sources,['brave']);
});
test('WebAccess respects explicit legacy search overrides and does not silently substitute Wikipedia after a provider failure',async()=>{
 const dir=tmp(),store=createStore(dir),g=store.createGroup('Web search');
 const calls=[];
 const broker=createWebToolBroker({store,pluginDir:plugins,env:{NORI_SEARXNG_URL:'http://127.0.0.1:8080'},
  searxngSettings:{read(){throw Error('legacy must not read shared settings')}},
  searchImpl:async(args)=>{calls.push(args.provider);if(args.provider==='searxng')throw Object.assign(Error('connection refused'),{status:503});return {provider:args.provider};}
 });
 try{
  store.setPluginAccess(g.id,'WebAccess',true,0);
  const list=await broker.providers();assert.equal(list.find(p=>p.id==='searxng').mode,'legacy_endpoint');
  const invoke=async(args)=>{const t=await broker.prepare(g.id,'web_search',{query:'test',...args});return broker.execute(g.id,t.ticketId,false);};
  await assert.rejects(()=>invoke({}),e=>e.status===503&&/searxng search attempt failed: connection refused/.test(e.message));
  assert.deepEqual(calls,['searxng']);
  assert.equal((await invoke({provider:'wikipedia'})).result.structuredContent.provider,'wikipedia');
  assert.deepEqual(calls,['searxng','wikipedia']);
 }finally{await broker.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('Requested live evidence gets one reconsideration, while banter and explicit refusals do not cause automatic actions',async()=>{
 const dir=tmp(),store=createStore(dir),g=store.createGroup('Evidence reflection');
 const registry=createPluginRegistry(plugins);store.setPluginAccess(g.id,'WebAccess',true,0);
 const events=[],calls=[];let rounds=0;
 const broker=createWebToolBroker({store,pluginDir:plugins,searchImpl:async(args)=>{calls.push(args.query);return {query:args.query,provider:'wikipedia',coverage:'wikipedia-only',results:[{url:'https://en.wikipedia.org/wiki/Test'}]};},env:{}});
 try{
  const model={async chat({messages}){
   rounds++;
   const outcomes=messages.filter(m=>m.role==='tool').length;
   if(rounds===1)return {content:'I will check it. May I continue?',tool_calls:[]};
   if(outcomes<2)assert.match(messages[0].content,/actual evidence or action/);
   else assert.match(messages[0].content,/reproduce complete observed URLs/);
   if(!outcomes){assert.match(messages[0].content,/previous draft ended without any attempted tool/);return {content:'',tool_calls:[fn('nori_find_tools',{pluginId:'WebAccess',query:'web_search'})]};}
   if(outcomes===1)return {content:'',tool_calls:[fn('nori_use_tool',{pluginId:'WebAccess',name:'web_search',arguments:{query:'test'}})]};
   return {content:'Search returned a Wikipedia-only result.',tool_calls:[]};
  }};
  const common={model:'fake',registry,broker:{},webBroker:broker,groupId:g.id,messages:[{role:'system',content:'Nori'},{role:'user',content:'Please check this live.'}],isPluginEnabled:p=>p.id==='WebAccess',onEvent:(n,v)=>events.push({n,...v})};
  const done=await runAgentTurn({...common,modelBackend:model,needsLiveEvidence:()=>true,maxRounds:6});
  assert.deepEqual(calls,['test']);assert.equal(done.trace.at(-1).status,'success');
  assert.equal(events.filter(e=>e.reason==='unattempted_requested_evidence').length,1);
  let casualRounds=0;
  const casual=await runAgentTurn({...common,modelBackend:{async chat(){casualRounds++;return {content:'Haha!',tool_calls:[]};}},needsLiveEvidence:()=>false,maxRounds:6});
  assert.equal(casual.content,'Haha!');assert.equal(casualRounds,1);
  let noToolsRounds=0;
  const unverified=await runAgentTurn({...common,modelBackend:{async chat(){noToolsRounds++;return {content:'It cannot work.',tool_calls:[]};}},needsLiveEvidence:()=>true,maxRounds:6});
  assert.equal(noToolsRounds,3);assert.equal(unverified.reason,'evidence_not_attempted');assert.match(unverified.content,/remains unverified/);
  assert.deepEqual(calls,['test']);
 }finally{await broker.close();await fs.promises.rm(dir,{recursive:true,force:true});}
});
