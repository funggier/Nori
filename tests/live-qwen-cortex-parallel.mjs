// Real Ollama CPU parallel qualification; only synthetic chats in an isolated data folder.
// Run from repository: node tests/live-qwen-cortex-parallel.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const dir=fs.mkdtempSync(path.join(path.resolve('dist'),'Cortex-Parallel-'));
const records=[];
const proxy=http.createServer((req,res)=>{
 let chunks=[];
 req.on('data',part=>chunks.push(part));
 req.on('end',()=>{
  const body=Buffer.concat(chunks);
  let row=null;
  if(req.url==='/api/chat'){
   const data=JSON.parse(body);
   row={model:data.model,stream:data.stream,startedAt:Date.now(),firstTokenAt:null,lastTokenAt:null,finishedAt:null,evalCount:null,done:false};
   records.push(row);console.log('OLLAMA_REQUEST_START',JSON.stringify(row));
  }
  const upstream=http.request({host:'127.0.0.1',port:11434,path:req.url,method:req.method,
    headers:{...(req.headers['content-type']?{'content-type':req.headers['content-type']}:{}),'content-length':body.length}},answer=>{
    res.writeHead(answer.statusCode,answer.headers);
    let remaining='';
    const parse=value=>{if(!row)return;try{
      const o=JSON.parse(value);if(o.message?.content||o.message?.thinking){row.firstTokenAt??=Date.now();row.lastTokenAt=Date.now();}
      if(o.done){row.done=true;row.evalCount=o.eval_count??null;}
    }catch{}};
    answer.on('data',chunk=>{res.write(chunk);if(row){remaining+=chunk.toString('utf8');let i;while((i=remaining.indexOf('\n'))>=0){parse(remaining.slice(0,i));remaining=remaining.slice(i+1);}}});
    answer.on('end',()=>{if(row){if(remaining.trim())parse(remaining);row.finishedAt=Date.now();console.log('OLLAMA_REQUEST_END',JSON.stringify(row));}res.end();});
    answer.on('error',e=>res.destroy(e));
   });
  upstream.on('error',e=>{if(!res.headersSent)res.writeHead(502);res.end(String(e.message));});
  res.on('close',()=>{if(!res.writableFinished)upstream.destroy();});
  upstream.end(body);
 });
});
let app;
try{
 const port=await listenFetchSafe(proxy,'127.0.0.1');
 app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.resolve('Plugins'),webDir:path.resolve('web'),ollamaUrl:'http://127.0.0.1:'+port,enableScopedSessions:true,enableAutomaticMemory:false,enableChatGPTMcp:false});
 const appPort=await listenFetchSafe(app.server,'127.0.0.1'),base='http://127.0.0.1:'+appPort;
 const request=async(route,method='GET',body)=>{const r=await fetch(base+route,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});let raw=await r.text();if(!r.ok)throw Error(r.status+' '+raw.slice(0,1000));return JSON.parse(raw);};
 const {group}=await request('/api/groups','POST',{name:'NoriCortex synthetic CPU parallel proof'});
 const gid=group.id,main=group.rootSessionId;
 await request('/api/providers/settings','PUT',{expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2}}});
 await request('/api/groups/'+gid+'/workspace','PUT',{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel',model:'qwen3.5:2b',useTools:false,thinkMode:'off',contextWindow:8192});
 await request('/api/groups/'+gid+'/sessions/'+main,'PATCH',{model:'qwen3.5:4b',useTools:false,thinkMode:'off',contextWindow:8192});
 const {session:child}=await request('/api/groups/'+gid+'/sessions','POST',{title:'Parallel Child'});
 assert.equal(child.model,'qwen3.5:2b');assert.equal(child.externalIntelligenceProvider,'none');
 console.log('PARALLEL_START',JSON.stringify({dir,gid,main,child:child.id,settings:app.store.readModelProviderSettings().scheduler,rootModel:app.store.getSession(gid,main).model,childModel:child.model}));
 const rootRequest=crypto.randomUUID(),childRequest=crypto.randomUUID();
 const send=async(sid,requestId,marker)=>{
  const response=await fetch(base+'/api/groups/'+gid+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content:'Reply with the exact marker '+marker+' only. This is a synthetic greeting test, no tools.',useTools:false,thinkMode:'off'})});
  const raw=await response.text();if(!response.ok)throw Error(response.status+' '+raw.slice(0,1000));
  const ticket=app.chatTickets.findRequest(gid,requestId);
  const messages=app.store.messages(gid,sid,15);
  console.log('SESSION_TERMINAL',JSON.stringify({sid,requestId,status:ticket?.status,reason:ticket?.reason??null,assistant:messages.filter(m=>m.role==='assistant').at(-1)?.content??null}));
  return {ticket,messages,marker};
 };
 const [a,b]=await Promise.all([send(main,rootRequest,'ROOT_4B_OK'),send(child.id,childRequest,'CHILD_2B_OK')]);
 const results=[a,b].map(x=>({status:x.ticket?.status,marker:x.marker,present:x.messages.some(m=>m.role==='assistant'&&m.content.includes(x.marker))}));
 const overlaps=records.flatMap((x,i)=>records.slice(i+1).filter(y=>x.model!==y.model&&x.done&&y.done&&x.finishedAt&&y.finishedAt&&Math.max(x.startedAt,y.startedAt)<Math.min(x.finishedAt,y.finishedAt)).map(y=>({models:[x.model,y.model],requestOverlapMs:Math.min(x.finishedAt,y.finishedAt)-Math.max(x.startedAt,y.startedAt),tokenOverlapMs: x.firstTokenAt&&y.firstTokenAt?Math.max(0,Math.min(x.lastTokenAt,y.lastTokenAt)-Math.max(x.firstTokenAt,y.firstTokenAt)):null,evalCounts:[x.evalCount,y.evalCount]})));
 console.log('PARALLEL_EVIDENCE',JSON.stringify({results,overlaps,records,dir}));
 assert.ok(overlaps.some(x=>x.requestOverlapMs>0&&x.evalCounts.every(n=>n>0)),'Need actual overlapping Ollama requests with observed generation counts');
 assert.ok(results.every(x=>x.status==='completed'&&x.present),'Both independent Sessions must complete with their own marker');
 await request('/api/groups/'+gid+'/workspace','PUT',{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'single'});
 assert.equal(app.store.getSession(gid,child.id).model,'qwen3.5:4b');
 console.log('REAL_QWEN_CORTEX_PARALLEL_PASS',JSON.stringify({rootModel:'qwen3.5:4b',childModel:'qwen3.5:2b',results,overlaps,singleInherited:true,dir}));
}finally{
 if(app){if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.memory.close();}
 if(proxy.listening)await new Promise(resolve=>proxy.close(resolve));
}
