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
