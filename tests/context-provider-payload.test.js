import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {Readable} from 'node:stream';
import {runAgentTurn} from '../src/core/agent.js';
import {createChatCompletions} from '../src/core/chat-completions.js';
import {chatResponses} from '../src/core/responses.js';
import {createOllama} from '../src/core/ollama.js';

const context=[
 {role:'system',content:'Core instructions and synthesized Group Understanding'},
 {role:'user',content:'Bounded relevant source evidence from the current Group'},
 {role:'user',content:'CURRENT_REQUEST_SENTINEL'}
];

test('Final Chat Completions payload preserves compact context and only repeats it for required tool-loop continuity',async()=>{
 const sent=[],historyReads=[];
 const adapter=createChatCompletions({base:'https://fixture.invalid',label:'Fixture',apiKey:'fixture-key',
  fetchImpl:async(_url,options)=>{
   const body=JSON.parse(options.body);sent.push(body);
   const call=sent.length===1?[{id:'call-history',type:'function',function:{
    name:'nori_search_chat_history',arguments:JSON.stringify({query:'original decision'})}}]:[];
   return Response.json({choices:[{finish_reason:call.length?'tool_calls':'stop',message:{
    content:call.length?null:'Retrieved the exact prior decision.',tool_calls:call}}]});
  }});
 const result=await runAgentTurn({modelBackend:{chat:options=>adapter.chat('/chat/completions',options)},model:'fixture',messages:context,groupId:'group-fixture',
  sessionId:'session-fixture',signal:new AbortController().signal,maxRounds:3,
  searchHistory:options=>{historyReads.push(options);return {results:[{
   sessionId:'source-session',messageId:'source-message',role:'user',excerpt:'Relevant historical decision excerpt'
  }]};}});
 assert.equal(result.content,'Retrieved the exact prior decision.');
 assert.equal(sent.length,2,'one provider request per Agent generation round');
 assert.equal(historyReads.length,1,'older history is retrieved only when requested');
 for(const request of sent){
  const serialized=JSON.stringify(request.messages);
  assert.equal((serialized.match(/Core instructions and synthesized Group Understanding/g)||[]).length,1);
  assert.equal((serialized.match(/CURRENT_REQUEST_SENTINEL/g)||[]).length,1);
  assert.doesNotMatch(serialized,/OLD_TRANSCRIPT_MUST_NOT_BE_SENT/);
 }
 assert.equal(sent[0].messages.length,3,'first request contains only compact working context');
 assert.equal(sent[1].messages.length,5,'next request adds the assistant tool call and its result');
 assert.ok(sent[1].messages.some(message=>message.tool_calls?.[0]?.id==='call-history'));
 assert.ok(sent[1].messages.some(message=>message.role==='tool'&&message.tool_call_id==='call-history'&&
  message.content.includes('Relevant historical decision excerpt')));
});

test('ChatGPT Responses serialization sends only the supplied compact messages',async()=>{
 let bodySeen=null;
 const answer=await chatResponses(async(_route,options,read)=>{
  bodySeen=options.body;
  const event={type:'response.completed',response:{status:'completed',output:[{type:'message',content:[
   {type:'output_text',text:'ok'}
  ]}]}};
  return read({body:Readable.from([Buffer.from('data: '+JSON.stringify(event)+'\n\n'),Buffer.from('data: [DONE]\n\n')])});
 },'/responses',{model:'fixture',messages:context,stream:false,returnMessage:false,tools:[]},{},{label:'ChatGPT',chatGPTPlan:true});
 assert.equal(answer,'ok');
 assert.deepEqual(bodySeen.input,[
  {role:'developer',content:'Core instructions and synthesized Group Understanding'},
  {role:'user',content:'Bounded relevant source evidence from the current Group'},
  {role:'user',content:'CURRENT_REQUEST_SENTINEL'}
 ]);
});

test('Ollama serialization sends the supplied compact messages without restoring stored history',async t=>{
 let bodySeen=null;
 const server=http.createServer((req,res)=>{
  let raw='';req.setEncoding('utf8');
  req.on('data',chunk=>raw+=chunk);
  req.on('end',()=>{
   bodySeen=JSON.parse(raw);
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({message:{content:'ok'},done:true}));
  });
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const port=server.address().port;
 const answer=await createOllama('http://127.0.0.1:'+port).chat({
  model:'fixture',messages:context,stream:false,think:false
 });
 assert.equal(answer,'ok');
 assert.deepEqual(bodySeen.messages,context);
 assert.doesNotMatch(JSON.stringify(bodySeen.messages),/OLD_TRANSCRIPT_MUST_NOT_BE_SENT/);
});
