import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const dataRoot=path.join(root,'Data');
fs.mkdirSync(dataRoot,{recursive:true});
const dataDir=fs.mkdtempSync(path.join(dataRoot,'SearXNG-smoke-'));
const originalCwd=process.cwd();
const originalPath=process.env.PATH;
const originalPort=process.env.NORI_SEARXNG_PORT;
const overrides=['NORI_SEARXNG_URL','NORI_WEB_SEARCH_PROVIDER','NORI_BRAVE_SEARCH_API_KEY'];
const oldOverrides=Object.fromEntries(overrides.map(key=>[key,process.env[key]]));
for(const key of overrides)delete process.env[key];
const windows=process.env.SystemRoot;
process.chdir(windows);
process.env.PATH=path.join(windows,'System32');
const occupied=http.createServer((_req,res)=>res.end('occupied'));
const fixedPort=await listenFetchSafe(occupied);
process.env.NORI_SEARXNG_PORT=String(fixedPort);
const app=createApp({dataDir,pluginDir:path.join(root,'Plugins'),webDir:path.join(root,'web'),
 attachmentRuntimeDir:path.join(root,'Runtime','Attachments'),enableAutomaticMemory:false});
await listenFetchSafe(app.server);
const route='http://127.0.0.1:'+app.server.address().port+'/api/plugins/SearXNG';

async function call(relative,body){
  const reply=await fetch(route+relative,{
    signal:AbortSignal.timeout(40000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  });
  const value=await reply.json();
  assert.equal(reply.ok,true,JSON.stringify(value));
  return value;
}

async function expectStopped(url){
  for(let attempt=0;attempt<30;attempt++){
    try{await fetch(url+'/config',{signal:AbortSignal.timeout(120)});}
    catch{return;}
    await delay(100);
  }
  assert.fail('SearXNG is still listening after its owner stopped it');
}

try{
  const {settings,runtime}=await call('/settings');
  assert.equal(settings.mode,'managed');
  assert.deepEqual(settings.engines,['yandex','yahoo','mwmbl','wikipedia']);
  assert.equal(runtime.state,'stopped');
  const denied=await fetch(route+'/runtime',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start'}),
    signal:AbortSignal.timeout(25000)
  });
  assert.equal(denied.status,503);
  assert.ok((await denied.json()).error.includes('127.0.0.1:'+fixedPort));
  const exactUrl='http://127.0.0.1:'+fixedPort;
  assert.equal(await (await fetch(exactUrl)).text(),'occupied');
  await new Promise(resolve=>occupied.close(resolve));
  const {runtime:started}=await call('/runtime',{action:'start'});
  assert.equal(started.url,exactUrl);
  const config=await fetch(started.url+'/config',{signal:AbortSignal.timeout(5000)});
  assert.equal(config.status,200);
  const engines=(await config.json()).engines.map(engine=>engine.name);
  for(const name of settings.engines) assert.ok(engines.includes(name),name+' did not register');
  // Exercise the user-facing WebAccess API, not only the settings test.
  // No Brave API key and no legacy URL/provider overrides.
  const g=app.store.createGroup('Portable web research');
  const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/plugins/WebAccess';
  app.store.setPluginAccess(g.id,'WebAccess',true,app.store.getPluginAccess(g.id).revision);
  app.store.setPluginPermission(g.id,'WebAccess','allow',app.store.getPluginAccess(g.id).revision,true);
  const request=async(relative,body)=>{
    const reply=await fetch(base+relative,{signal:AbortSignal.timeout(45000),...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
    const value=await reply.json();assert.equal(reply.ok,true,JSON.stringify(value));return value;
  };
  const invoke=async(toolName,args)=>{
    const {approval}=await request('/prepare',{toolName,arguments:args});
    return (await request('/execute',{ticketId:approval.ticketId,confirmed:true})).execution.result.structuredContent;
  };
  const providers=(await request('/providers')).providers;
  assert.equal(providers.find(p=>p.id==='searxng').default,true);
  assert.equal(providers.find(p=>p.id==='searxng').state,'running_unverified');
  assert.equal(providers.find(p=>p.id==='brave').configured,false);
  // Actual upstream rankings change. Check bounded alternative queries if the first
  // attempt is empty or misses an official source; do not confuse ranking with connectivity.
  let search,original;
  const attempts=[];
  for(const query of ['SearXNG metasearch','SearXNG documentation site:docs.searxng.org','SearXNG github']){
    search=await invoke('web_search',{query,language:'en',limit:10});
    assert.equal(search.provider,'searxng');
    attempts.push({query,count:search.count,coverage:search.coverage,hosts:search.results.map(r=>new URL(r.url).hostname),sources:search.sources});
    original=search.results.find(r=>{
      const u=new URL(r.url);
      return u.hostname==='docs.searxng.org'||u.hostname==='searxng.org'||(u.hostname==='github.com'&&u.pathname.toLowerCase().startsWith('/searxng/searxng'));
    });
    if(original&&search.coverage==='public-web-results')break;
  }
  console.log('WEB_SEARCH_LIVE_ATTEMPTS '+JSON.stringify(attempts));
  assert.ok(attempts.some(a=>a.coverage==='public-web-results'),'Expected at least one real general-web result');
  // Known URL remains readable even if upstream search misses the official domain.
  const sourceURL=original?.url||'https://docs.searxng.org/';
  const read=await invoke('web_read',{url:sourceURL});
  assert.ok(read.content.length>100&&/searxng/i.test(read.content));
  const download=await invoke('web_download',{url:'https://example.com/',filename:'example.html'});
  assert.ok(download.saved&&download.bytes>0&&download.executed===false&&fs.existsSync(download.path));
  console.log('WEB_SHARED_LIVE_PASS '+JSON.stringify({provider:search.provider,coverage:search.coverage,count:search.count,sources:search.sources,original:read.url,characters:read.content.length,downloadBytes:download.bytes}));
  const result=await call('/test',{...settings,query:'SearXNG metasearch'});
  assert.ok(result.count>0&&result.sources.length>0,JSON.stringify(result));
  assert.ok(result.sources.every(source=>settings.engines.includes(source)));
  await call('/runtime',{action:'stop'});
  await expectStopped(started.url);
  assert.equal((await call('/settings')).runtime.state,'stopped');
  const runtimeDir=path.join(dataDir,'Plugins','SearXNG','Runtime');
  assert.ok(fs.existsSync(path.join(runtimeDir,'Config','settings.yml')));
  assert.ok(fs.existsSync(path.join(runtimeDir,'searxng.log')));
  const {runtime:restarted}=await call('/runtime',{action:'start'});
  assert.equal(restarted.state,'running');
  assert.equal(restarted.url,exactUrl);
  await new Promise(resolve=>app.server.close(resolve));
  await expectStopped(restarted.url);
  console.log('PORTABLE_SEARXNG_PASS '+JSON.stringify({engines:settings.engines,results:result.count,
    sources:result.sources,unavailable:result.unavailable,fixedPort,conflictRejected:true,closedWithNori:true}));
}finally{
  if(occupied.listening)await new Promise(resolve=>occupied.close(resolve));
  if(app.server.listening){
    try{await call('/runtime',{action:'stop'});}catch(error){console.error('SearXNG test cleanup stop:',error.message);}
    await new Promise(resolve=>app.server.close(resolve));
  }
  for(const key of ['autoRollover','autoMemory','groupContinuity','webTools','tools','creativeTools','epiweaveBroker','memory'])await app[key]?.close?.();
  process.chdir(originalCwd);
  process.env.PATH=originalPath;
  for(const key of overrides){if(oldOverrides[key]===undefined)delete process.env[key];else process.env[key]=oldOverrides[key];}
  if(originalPort===undefined)delete process.env.NORI_SEARXNG_PORT;
  else process.env.NORI_SEARXNG_PORT=originalPort;
  await fs.promises.rm(dataDir,{recursive:true,force:true,maxRetries:15,retryDelay:200});
}
