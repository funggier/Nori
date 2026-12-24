import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createOllama} from '../src/core/ollama.js';

async function mockServer(handler){
 const server=http.createServer(handler);
 await listenFetchSafe(server);
 return {server,url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(done=>server.close(done))};
}
test('Runtime Ollama context lookup uses /api/ps active model instead of model advertised max',async()=>{
 const server=await mockServer((req,res)=>{
  assert.equal(req.url,'/api/ps');
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({models:[{name:'qwen3.5:4b',model:'qwen3.5:4b',context_length:4096},
   {name:'other:latest',context_length:32768}]}));
 });
 try{
  const backend=createOllama(server.url);
  assert.equal(await backend.activeContextWindow('qwen3.5:4b'),4096);
  assert.equal(await backend.activeContextWindow('other:latest'),32768);
  assert.equal(await backend.activeContextWindow('not-loaded:latest'),null);
 }finally{await server.close()}
});
test('Ollama model capability inspection reports explicit tool support and caches the provider metadata',async()=>{
 let calls=0;
 const server=await mockServer(async(req,res)=>{
  assert.equal(req.url,'/api/show');
  let raw='';for await(const chunk of req)raw+=chunk;
  assert.equal(JSON.parse(raw).model,'qwen3.5:4b');
  calls++;
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({capabilities:['completion','tools','vision','thinking'],thinking:{values:['low','medium']}}));
 });
 try{
  const backend=createOllama(server.url);
  const info=await backend.modelInfo('qwen3.5:4b');
  assert.equal(info.toolsAvailable,true);
  assert.equal(info.visionAvailable,true);
  assert.deepEqual(info.capabilities,['completion','tools','vision','thinking']);
  assert.deepEqual(info.reasoningEfforts,['low','medium']);
  assert.deepEqual(await backend.modelInfo('qwen3.5:4b'),info);
  assert.equal(calls,1);
  await backend.modelInfo('qwen3.5:4b',{refresh:true});
  assert.equal(calls,2);
 }finally{await server.close()}
});

test('Ollama model capability inspection keeps unadvertised support unknown',async()=>{
 const server=await mockServer((_req,res)=>{
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({details:{family:'legacy'}}));
 });
 try{
  const info=await createOllama(server.url).modelInfo('legacy:latest');
  assert.equal(info.toolsAvailable,null);
  assert.equal(info.visionAvailable,null);
  assert.equal(info.capabilities,null);
 }finally{await server.close()}
});

test('Malformed, missing, or unavailable runtime context fails closed without guessed defaults',async()=>{
 const server=await mockServer((_req,res)=>{
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({models:[{name:'tiny',context_length:64},
    {name:'nonsense',context_length:'8192'},
    {name:'huge',context_length:999999999}]}));
 });
 try{
  const backend=createOllama(server.url);
  assert.equal(await backend.activeContextWindow('tiny'),null);
  assert.equal(await backend.activeContextWindow('nonsense'),null);
  assert.equal(await backend.activeContextWindow('huge'),null);
 }finally{await server.close()}
});

test('Ollama model capability inspection preserves explicit unsupported and unknown vision states',async()=>{
 const server=await mockServer(async(req,res)=>{
  assert.equal(req.url,'/api/show');
  let raw='';for await(const chunk of req)raw+=chunk;
  const model=JSON.parse(raw).model;
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify(model==='text-only:latest'?{capabilities:['completion','thinking']}:{details:{family:'legacy'}}));
 });
 try{
  const backend=createOllama(server.url);
  const unsupported=await backend.modelInfo('text-only:latest');
  assert.equal(unsupported.toolsAvailable,false);
  assert.equal(unsupported.visionAvailable,false);
  assert.equal(await backend.visionAvailable('text-only:latest'),false);
  const unknown=await backend.modelInfo('legacy:latest');
  assert.equal(unknown.toolsAvailable,null);
  assert.equal(unknown.visionAvailable,null);
  assert.equal(await backend.visionAvailable('legacy:latest'),null);
 }finally{await server.close()}
});