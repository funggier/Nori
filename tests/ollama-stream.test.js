import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createOllama} from '../src/core/ollama.js';
import {configuredTimeoutMs} from '../src/core/timeouts.js';
import {runAgentTurn} from '../src/core/agent.js';

async function fixture(t,respond){
 const server=http.createServer(async(req,res)=>{
  let body='';
  for await(const chunk of req)body+=chunk;
  await respond(JSON.parse(body),res);
 });
 await listenFetchSafe(server);
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return createOllama('http://127.0.0.1:'+server.address().port);
}

test('Ollama streams structured rounds and assembles thinking, content, ordered calls and usage',async t=>{
 const call={function:{name:'inspect',arguments:{path:'ต้นไม้'}}};
 const stream=[
  {message:{thinking:'คิด',content:'คำ'}},
  {message:{thinking:'ต่อ',tool_calls:[call]}},
  {message:{content:'ตอบ',tool_calls:[call]}},
  {done:true,prompt_eval_count:50,eval_count:9}
 ].map(value=>JSON.stringify(value)).join('\n');
 const body=Buffer.from(stream);
 const split=body.indexOf(Buffer.from('คิด'))+1;
 let streamed=false;
 const adapter=await fixture(t,(request,res)=>{
  streamed=request.stream;
  res.writeHead(200,{'Content-Type':'application/x-ndjson'});
  res.write(body.subarray(0,split));
  setImmediate(()=>res.end(body.subarray(split)));
 });
 const thoughts=[],usage=[];
 const result=await adapter.chat({model:'fixture',messages:[],returnMessage:true,streamToolRounds:true,
  onThinking:event=>thoughts.push(event),onUsage:value=>usage.push(value)});
 assert.equal(streamed,true);
 assert.deepEqual(result,{role:'assistant',thinking:'คิดต่อ',content:'คำตอบ',tool_calls:[call,call]});
 assert.deepEqual(thoughts,['คิด','ต่อ']);
 assert.deepEqual(usage,[{promptTokens:50,completionTokens:9}]);
});

test('Ollama rejects partial tool rounds and preserves native error details',async t=>{
 let calls=0;
 const adapter=await fixture(t,(request,res)=>{
  res.writeHead(200,{'Content-Type':'application/x-ndjson'});
  res.write(JSON.stringify({message:{tool_calls:[{function:{name:'inspect',arguments:{}}}]}})+'\n');
  if(calls++===0)res.end();else res.end(JSON.stringify({error:'runner stopped'}));
 });
 const request={model:'fixture',messages:[],returnMessage:true,streamToolRounds:true};
 await assert.rejects(adapter.chat(request),/ended without a completion event/);
 await assert.rejects(adapter.chat(request),/runner stopped/);
});

const xmlError='XML syntax error on line 11: element <function> closed by </parameter>';
const requestTool=(name,args)=>({function:{name,arguments:args}});
const done={done:true,prompt_eval_count:20,eval_count:5};
function sendRound(res,...items){
 res.writeHead(200,{'Content-Type':'application/x-ndjson'});
 res.end(items.map(item=>JSON.stringify(item)).join('\n')+'\n');
}

test('A malformed Ollama stream regenerates only the failed round and never dispatches its partial tool call',async t=>{
 const bodies=[],events=[],executed=[];
 const use=message=>requestTool('nori_use_tool',{name:'write_file',arguments:{content:message}});
 const backend=await fixture(t,(body,res)=>{
  bodies.push(body);
  if(bodies.length===1)return sendRound(res,{message:{tool_calls:[requestTool('nori_find_tools',{query:'write_file'})]}},done);
  if(bodies.length===2)return sendRound(res,{message:{tool_calls:[use('settled')]}},done);
  if(bodies.length===3)return sendRound(res,{message:{thinking:'Discard this draft',tool_calls:[use('partial')]}},{error:xmlError});
  return sendRound(res,{message:{content:'Finished using the recorded result.'}},done);
 });
 const plugin={id:'LocalComputer',capabilities:{skill:true,tools:true}};
 const broker={tools:async()=>[{name:'write_file',description:'Write one file',metadata:{family:'filesystem',safety:'local-mutation'}}],
  prepare:async(_group,name,args)=>({toolName:name,ticketId:args.content,risk:'local-mutation'}),
  execute:async(_group,id)=>{executed.push(id);return {success:true,actionId:'fixture-receipt',toolName:'write_file',result:{}};}};
 const input=[{role:'system',content:'Test instructions'},{role:'user',content:'Write the fixture once'}];
 const result=await runAgentTurn({modelBackend:backend,model:'fixture',messages:input,groupId:'test',broker,
  registry:{discover:()=>[plugin],readSkill:()=>({content:'Fixture guidance'})},onEvent:(type,data)=>events.push({type,data})});
 assert.deepEqual(executed,['settled']);
 assert.equal(result.trace.length,1);
 assert.equal(result.content,'Finished using the recorded result.');
 assert.equal(bodies.length,4);
 assert.match(bodies[3].messages[0].content,/previous generation was discarded/);
 assert.deepEqual(bodies[3].messages.slice(1),bodies[2].messages.slice(1));
 assert.deepEqual(bodies[3].tools,bodies[2].tools);
 assert.equal(input[0].content,'Test instructions');
 assert.deepEqual(events.filter(e=>e.type==='draft_reset'||e.type==='provider_retry').map(e=>e.type),['draft_reset','provider_retry']);
});

test('A second malformed tool call pauses after one retry, including Ollama HTTP 500 responses',async t=>{
 let attempts=0;
 const backend=await fixture(t,(_body,res)=>{
  if(++attempts===1){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:xmlError}));return;}
  sendRound(res,{error:xmlError});
 });
 const result=await runAgentTurn({modelBackend:backend,model:'fixture',messages:[],groupId:'test'});
 assert.equal(attempts,2);
 assert.equal(result.reason,'provider_tool_format');
 assert.deepEqual(result.trace,[]);
});

test('Stopping during a malformed Ollama generation prevents regeneration',async t=>{
 let attempts=0;
 const stop=new AbortController();
 const backend=await fixture(t,(_body,res)=>{
  attempts++;
  sendRound(res,{message:{thinking:'Interrupted draft'}},{error:xmlError});
 });
 await assert.rejects(runAgentTurn({modelBackend:backend,model:'fixture',messages:[],groupId:'test',signal:stop.signal,
  onEvent:type=>{if(type==='thinking')stop.abort();}}),{name:'AbortError'});
 assert.equal(attempts,1);
});

test('Ollama keeps structured routing nonstreaming and supports abort after response headers',async t=>{
 const abort=new AbortController();
 let requests=0,closed;
 const done=new Promise(resolve=>{closed=resolve;});
 const adapter=await fixture(t,(request,res)=>{
  if(requests++===0){
   assert.equal(request.stream,false);
   res.end(JSON.stringify({message:{content:'{"intent":"resume"}'}}));
   return;
  }
  res.once('close',closed);
  res.writeHead(200,{'Content-Type':'application/x-ndjson'});
  res.write(JSON.stringify({message:{thinking:'thinking'}})+'\n');
 });
 const options={model:'fixture',messages:[]};
 assert.equal(await adapter.chat({...options,stream:false,format:'json'}),'{"intent":"resume"}');
 await assert.rejects(adapter.chat({...options,signal:abort.signal,onThinking:()=>abort.abort()}),{name:'AbortError'});
 await done;
});

test('Configurable model-work timeouts share zero/unset semantics and preserve positive bounds',()=>{
 for(const value of [undefined,null,'',' ','0',0,'invalid','-1','Infinity']){
  assert.equal(configuredTimeoutMs(value),0);
  assert.equal(configuredTimeoutMs(value,{minMs:10000,maxMs:180000}),0);
 }
 assert.equal(configuredTimeoutMs('3600000'),3600000);
 assert.equal(configuredTimeoutMs('1'),30000);
 assert.equal(configuredTimeoutMs('9999999999'),2147483647);
 assert.equal(configuredTimeoutMs('1',{minMs:10000,maxMs:180000}),10000);
 assert.equal(configuredTimeoutMs('90000',{minMs:10000,maxMs:180000}),90000);
 assert.equal(configuredTimeoutMs('3600000',{minMs:10000,maxMs:180000}),180000);
});

for(const configured of [undefined,'0'])test('Ollama '+(configured===undefined?'default':'explicit zero')+' waits across slow headers, slow body and stream gaps',async t=>{
 const prior=process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;
 if(configured===undefined)delete process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;
 else process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS=configured;
 t.after(()=>{if(prior===undefined)delete process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;else process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS=prior;});
 // Accelerate the former four-minute timer. Delays in the HTTP fixture
 // exceed the accelerated deadline, so either old timer would fail the test.
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const realTimer=globalThis.setTimeout;
 const timer=t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>realTimer(fn,ms===240000?8:ms,...args));
 const realSocketTimeout=http.IncomingMessage.prototype.setTimeout;
 const socketTimeout=t.mock.method(http.IncomingMessage.prototype,'setTimeout',function(ms,...args){return realSocketTimeout.call(this,ms===240000?8:ms,...args);});
 const adapter=await fixture(t,async(body,res)=>{
  await wait(35);
  res.writeHead(200,{'Content-Type':'application/json'});
  if(body.stream){
   res.write(JSON.stringify({message:{content:'first '}})+'\n');
   await wait(35);
   res.end(JSON.stringify({message:{content:'second'},done:true})+'\n');
  }else{
   res.flushHeaders();
   await wait(35);
   res.end(JSON.stringify({message:{content:'structured'}}));
  }
 });
 const options={model:'fixture',messages:[]};
 assert.equal(await adapter.chat({...options,stream:false,format:'json'}),'structured');
 assert.equal(await adapter.chat(options),'first second');
 assert.equal(timer.mock.calls.filter(c=>c.arguments[1]===240000).length,0);
 assert.equal(socketTimeout.mock.calls.filter(c=>c.arguments[0]===240000).length,0);
 assert.ok(socketTimeout.mock.calls.some(c=>c.arguments[0]===0),'Disable response socket inactivity timer explicitly');
});

test('Ollama zero wait remains cancellable before headers; actual disconnection still fails',async t=>{
 const prior=process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS='0';
 t.after(()=>{if(prior===undefined)delete process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;else process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS=prior;});
 const entered=Promise.withResolvers(),closed=Promise.withResolvers();let calls=0;
 const adapter=await fixture(t,(_body,res)=>{
  if(++calls===1){res.once('close',closed.resolve);entered.resolve();return;}
  res.socket.destroy();
 });
 const controller=new AbortController(),options={model:'fixture',messages:[]};
 const cancelled=assert.rejects(adapter.chat({...options,signal:controller.signal}),{name:'AbortError'});
 await entered.promise;controller.abort();await cancelled;await closed.promise;
 await assert.rejects(adapter.chat(options),{status:503});
 assert.equal(calls,2,'No unwanted retry for connection error');
});

test('Ollama honors an idle timeout longer than Node fetch defaults and reports its cause',async t=>{
 const value=process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;
 process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS='3600000';
 t.after(()=>{
  if(value===undefined)delete process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS;
  else process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS=value;
 });
 const adapter=await fixture(t,()=>{});
 const setTimer=globalThis.setTimeout;
 const timer=t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>
  setTimer(callback,delay===3600000?30:delay,...args));
 await assert.rejects(adapter.chat({model:'fixture',messages:[],returnMessage:true,streamToolRounds:true}),
  {status:504,code:'OLLAMA_IDLE_TIMEOUT'});
 assert.ok(timer.mock.calls.some(call=>call.arguments[1]===3600000));
});

test('Ollama exposes a length-terminated structured response without permitting partial tool dispatch',async t=>{
 const adapter=await fixture(t,(request,res)=>{
  const call={function:{name:'inspect',arguments:{path:'partial'}}};
  if(request.stream)res.end(JSON.stringify({message:{tool_calls:[call]}})+'\n'+JSON.stringify({done:true,done_reason:'length',prompt_eval_count:29000,eval_count:1000}));
  else res.end(JSON.stringify({message:{tool_calls:[call]},done:true,done_reason:'length',prompt_eval_count:29000,eval_count:1000}));
 });
 for(const streamToolRounds of [true,false]){
  const result=await adapter.chat({model:'fixture',messages:[],returnMessage:true,streamToolRounds});
  assert.equal(result.finishReason,'length');
  assert.deepEqual(result.tool_calls,[]);
 }
});

test('Plain Ollama chat reports length finish independently of text and usage',async t=>{
 const adapter=await fixture(t,(request,res)=>{
  const final={done:true,done_reason:'length',prompt_eval_count:100,eval_count:10};
  if(request.stream)res.end(JSON.stringify({message:{content:'Partial'}})+'\n'+JSON.stringify(final));
  else res.end(JSON.stringify({...final,message:{content:'Partial'}}));
 });
 for(const stream of [true,false]){
  const reasons=[];
  assert.equal(await adapter.chat({model:'fixture',messages:[],stream,onFinish:r=>reasons.push(r)}),'Partial');
  assert.deepEqual(reasons,['length']);
 }
});
