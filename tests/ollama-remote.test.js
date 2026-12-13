import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('Ollama Remote keeps its own settings and sends manually named models to the remote server',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-remote-'));
  const calls=[];
  let tagsStatus=200,tagModels=[];
  const remote=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/api/tags'){
      res.statusCode=tagsStatus;
      res.end(JSON.stringify({models:tagModels}));
    }else if(req.url==='/api/ps'){
      res.end(JSON.stringify({models:[{name:'fixture:manual',context_length:8192}]}));
    }else if(req.url==='/api/chat'){
      let text='';
      for await(const chunk of req)text+=chunk;
      calls.push(JSON.parse(text));
      res.end(JSON.stringify({message:{content:'Remote fixture reply'},done:true,prompt_eval_count:21,eval_count:4})+'\n');
    }else{
      res.statusCode=404;
      res.end('{}');
    }
  });
  let app;
  const close=async()=>{
    if(!app)return;
    await new Promise(resolve=>app.server.close(resolve));
    await app.memory.close();
    app=null;
  };
  t.after(async()=>{
    await close();
    if(remote.listening)await new Promise(resolve=>remote.close(resolve));
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const target='http://127.0.0.1:'+await listenFetchSafe(remote);
  async function start(){
    app=createApp({dataDir,enableAutomaticMemory:false,openRouterKey:'',openCodeKey:'',modelBackend:{
      base:'mock://local-ollama',models:async()=>[{id:'fixture:manual',name:'Local fixture'}],
      chat:async()=> 'Local fixture reply'
    }});
    const origin='http://127.0.0.1:'+await listenFetchSafe(app.server);
    return async(url,method='GET',data)=>fetch(origin+url,{method,
      ...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  }
  let request=await start();
  const config='/api/providers/settings';
  const settings=(await (await request(config)).json()).settings;
  assert.equal(settings['ollama-remote'].url,'');
  const saved=await request(config,'PUT',{
    provider:'ollama-remote',url:target,expectedRevision:settings.revision,
    manualModels:[' fixture:manual ','fixture:manual','']
  });
  assert.equal(saved.status,200);
  assert.deepEqual((await saved.json()).settings['ollama-remote'],{url:target,manualModels:['fixture:manual']});
  await close();
  request=await start();
  const persisted=(await (await request(config)).json()).settings;
  assert.deepEqual(persisted.ollama,settings.ollama);
  assert.equal(persisted['ollama-remote'].url,target);
  const tested=await (await request('/api/providers/ollama-remote/test','POST')).json();
  assert.equal(tested.online,true);
  assert.equal(tested.modelCount,1);
  assert.ok(tested.reason);
  const remoteId='ollama-remote://fixture:manual';
  async function modelList(){
    return (await (await request('/api/models')).json()).models;
  }
  assert.deepEqual((await modelList()).map(model=>model.id),['fixture:manual',remoteId]);
  assert.equal((await modelList()).at(-1).manual,true);
  tagsStatus=404;
  assert.equal((await modelList()).at(-1).id,remoteId);
  const group=app.store.createGroup('Remote workspace');
  const session=app.store.createSession(group.id,'Remote chat');
  const route='/api/groups/'+group.id+'/sessions/'+session.id;
  const response=await request(route+'/chat','POST',{model:remoteId,useTools:false,content:'Reply using the remote model'});
  assert.equal(response.status,200);
  const stream=await response.text();
  assert.match(stream,/event: done/);
  assert.match(stream,/Remote fixture reply/);
  assert.deepEqual(calls.map(body=>body.model),['fixture:manual']);
  assert.equal(app.store.getSession(group.id,session.id).provider,'ollama-remote');
  const context=(await (await request(route+'/context')).json()).nativeUsage;
  assert.equal(context.provider,'ollama-remote');
  assert.equal(context.windowTokens,8192);
  tagsStatus=200;
  tagModels=[{name:'fixture:manual'},{name:'fixture:discovered'}];
  assert.deepEqual((await modelList()).map(model=>model.id),['fixture:manual',remoteId,'ollama-remote://fixture:discovered']);
  assert.equal((await modelList())[1].manual,undefined);
});
