// Optional real-model acceptance. Uses fresh portable-local Data; no Brave API key.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(new URL('..',import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/,''));
const dist=path.resolve('dist');
fs.mkdirSync(dist,{recursive:true});
const dataDir=fs.mkdtempSync(path.join(dist,'web-reasoning-live-'));
for(const key of ['NORI_WEB_SEARCH_PROVIDER','NORI_SEARXNG_URL','NORI_BRAVE_SEARCH_API_KEY'])delete process.env[key];
process.env.NORI_SEARXNG_PORT='0';
const model=process.argv[2]||'qwen3.5:4b';
const app=createApp({dataDir,enableAutomaticMemory:false});
try{
  await listenFetchSafe(app.server);
  const g=app.store.createGroup('Web reasoning live');
  for(const id of ['WebAccess','SearXNG']){
    app.store.setPluginAccess(g.id,id,true,app.store.getPluginAccess(g.id).revision);
    app.store.setPluginPermission(g.id,id,'allow',app.store.getPluginAccess(g.id).revision,true);
  }
  const endpoint='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id;
  async function chat(content,useTools){
    const s=app.store.createSession(g.id,'Isolated live test',model);
    app.store.updateSession(g.id,s.id,{contextWindow:8192,thinkMode:'off',useTools});
    const response=await fetch(endpoint+'/sessions/'+s.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({model,content,useTools,thinkMode:'off'}),signal:AbortSignal.timeout(360000)});
    assert.equal(response.status,200);
    const events=[];
    const decoder=new TextDecoder();let buffer='';
    for await(const chunk of response.body){
      buffer+=decoder.decode(chunk,{stream:true});
      let end;while((end=buffer.indexOf('\n\n'))>=0){
        const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
        const kind=/^event: (.+)$/m.exec(block)?.[1],raw=/^data: (.+)$/m.exec(block)?.[1];
        if(kind&&raw)events.push({kind,data:JSON.parse(raw)});
      }
    }
    const answer=events.findLast(e=>e.kind==='done')?.data.assistant?.content;
    if(!answer)console.log('WEB_REASONING_TERMINAL '+JSON.stringify(events.filter(e=>['paused','failed','error','checking_evidence','provider_retry','context_pressure'].includes(e.kind)).map(e=>({kind:e.kind,error:e.data.error,reason:e.data.reason,status:e.data.assistant?.status,pauseReason:e.data.assistant?.pauseReason,content:e.data.assistant?.content?.slice(0,800)})).slice(-12)));
    console.log('WEB_REASONING_ANALYSIS '+JSON.stringify(events.filter(e=>e.kind==='understanding_analysis').map(e=>({phase:e.data.current?.phase,analysis:e.data.current?.analysis})).slice(0,3)));
    const tools=events.filter(e=>e.kind==='tool_result').map(e=>({name:e.data.toolName,success:e.data.success,status:e.data.status}));
    console.log('WEB_REASONING_MODEL '+JSON.stringify({model,content,answer,tools}));
    assert.ok(answer,'Model did not return a completed answer');
    return {answer,tools};
  }
  const only=process.argv[3]||'all';
  let search,explore,casual;
  if(only==='all'||only==='search'){
  search=await chat('ผมสงสัยว่า WebAccess จะค้นได้เฉพาะ Wikipedia หรือเปล่า ช่วยลองใช้ WebAccess ค้นเว็บทั่วไปเรื่อง SearXNG metasearch official documentation ด้วย provider ค่าเริ่มต้นจริง ๆ แล้วตอบชื่อแหล่งข้อมูลและ URL ที่ค้นพบให้หน่อยครับ ไม่ต้องใช้ API key',true);
  assert.ok(search.tools.some(t=>t.name==='web_search'&&t.success),'Model did not actually perform WebAccess search');
  assert.match(search.answer,/https?:\/\/(?![^\s/]*wikipedia\.org)/i,'Expected a public non-Wikipedia URL');
  assert.match(search.answer,/[\u0e00-\u0e7f]/u,'Expected Thai response to Thai user');
  }
  if(only==='all'||only==='explore'){
  explore=await chat('ถ้า AI ลองค้นข้อมูลหนึ่งครั้งแล้วไม่พบ เราควรเข้าใจว่าเรื่องนั้นเป็นไปไม่ได้เลยไหมครับ? ผมคิดว่าน่าจะลองคิดวิธีอื่นได้ คุณคิดยังไงครับ',false);
  assert.equal(explore.tools.length,0);
  }
  if(only==='all'||only==='casual'){
  casual=await chat('55555 ผมว่าบางที Nori ก็จริงจังซะจนเหมือนกำลังประชุมทุกครั้งเลยนะครับ',true);
  assert.equal(casual.tools.length,0,'Banter is not a request to use tools');
  assert.match(casual.answer,/[\u0e00-\u0e7f]/u,'Expected Thai casual response');
  }
  console.log('WEB_REASONING_MODEL_PASS '+JSON.stringify({model,only,searchTools:search?.tools,exploratoryAnswer:explore?.answer,casualAnswer:casual?.answer}));
}finally{
 if(app.server.listening){
  try{await fetch('http://127.0.0.1:'+app.server.address().port+'/api/plugins/SearXNG/runtime',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'stop'}),signal:AbortSignal.timeout(15000)});}catch(error){console.error('Live model runtime cleanup:',error.message);}
  await new Promise(resolve=>app.server.close(resolve));
 }
 for(const key of ['groupContinuity','autoRollover','autoMemory','memory','tools','webTools','creativeTools','epiweaveBroker'])await app[key]?.close?.();
 fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
