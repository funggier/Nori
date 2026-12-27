import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../src/server.js';
import {isPrivateLanHost} from '../src/core/lan-access.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const host=process.argv[2]||process.env.NORI_LAN_SMOKE_HOST;
const liveModel=process.argv[3];
const realOllama=process.env.NORI_TEST_OLLAMA_URL||'http://127.0.0.1:11434';
assert.ok(isPrivateLanHost(host),'Provide an IP assigned to this host in the private LAN');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const password=crypto.randomBytes(24).toString('hex');
const model=liveModel||'lan-ollama-fixture';
const sent='Reply with one short acknowledgement to Nori LAN smoke test.';
const fixtureAnswer='Persisted by the Nori server after the browser closed.';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-lan-chat-'));
const entered=Promise.withResolvers(),release=Promise.withResolvers();
let modelRequests=0;
const ollama=http.createServer(async(req,res)=>{
 try{
  const parts=[];
  for await(const chunk of req)parts.push(chunk);
  const body=Buffer.concat(parts);
  if(req.url==='/api/chat'){
   const input=JSON.parse(body.toString('utf8'));
   if(input.messages?.at(-1)?.content===sent){
    modelRequests++;
    entered.resolve(input);
    await release.promise;
   }
  }
  if(liveModel){
   const upstream=await fetch(new URL(req.url,realOllama),{
    method:req.method,...(body.length?{body,headers:{'Content-Type':'application/json'}}:{}),
    signal:AbortSignal.timeout(90000)});
   res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'application/json'});
   res.end(Buffer.from(await upstream.arrayBuffer()));
  }else if(req.url==='/api/chat'){
   res.writeHead(200,{'Content-Type':'application/x-ndjson'});
   res.end(JSON.stringify({message:{content:fixtureAnswer},done:true,prompt_eval_count:42,eval_count:12})+'\n');
  }else{
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify({models:[{name:model}]}));
  }
 }catch(error){res.end(JSON.stringify({error:error.message}));}
});
const listen=(server,address)=>new Promise((resolve,reject)=>{
 server.once('error',reject);server.listen(0,address,resolve);
});
const close=server=>new Promise(resolve=>server.close(()=>resolve()));
let app,browser;
try{
 await listen(ollama,'127.0.0.1');
 app=createApp({dataDir:path.join(dir,'Data'),lanPassword:password,enableAutomaticMemory:false,
  ollamaUrl:'http://127.0.0.1:'+ollama.address().port});
 const group=app.store.createGroup('LAN Chat Test');
 const session=app.store.createSession(group.id,'LAN Chat',model);
 assert.equal(app.store.autoRolloverSettings(group.id,session.id).enabled,true,'Core continuation always on');
 await listen(app.server,host);
 const url='http://'+host+':'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,
  httpCredentials:{username:'nori',password},args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),pageErrors=[];
 page.on('pageerror',error=>pageErrors.push(error.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 assert.deepEqual(await page.evaluate(()=>[window.isSecureContext,typeof crypto.randomUUID]),[false,'undefined']);
 await page.locator('#agentTools').uncheck();
 await page.locator('#thinkMode').selectOption('off');
 const admission=page.waitForRequest(req=>req.url().endsWith('/sessions/'+session.id+'/chat')&&req.method()==='POST');
 await page.locator('#messageInput').fill(sent);
 await page.locator('#messageInput').press('Enter');
 const {requestId}=(await admission).postDataJSON();
 assert.match(requestId,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
 const dispatched=await Promise.race([entered.promise,delay(10000,undefined,{ref:false})]);
 assert.equal(dispatched?.model,model);
 assert.equal(dispatched.messages.at(-1).content,sent);
 assert.equal(app.chatTickets.findRequest(group.id,requestId).status,'running');
 await page.close();
 release.resolve();

 const expires=Date.now()+90000;
 let ticket;
 do{
  ticket=app.chatTickets.findRequest(group.id,requestId);
  if(ticket.status!=='running')break;
  await delay(150);
 }while(Date.now()<expires);
 assert.equal(ticket.status,'completed',ticket.assistant?.content);
 assert.ok(ticket.assistant?.content.trim());
 if(!liveModel)assert.equal(ticket.assistant.content,fixtureAnswer);
 assert.equal(modelRequests,1);

 const reopened=await browser.newPage();
 await reopened.goto(url,{waitUntil:'domcontentloaded'});
 await reopened.getByText(ticket.assistant.content,{exact:true}).waitFor();
 assert.deepEqual(pageErrors,[]);
 console.log('LAN_CHAT_UI_PASS '+JSON.stringify({host,model,realOllama:!!liveModel,
  requestReachedServer:true,browserClosedBeforeModelResult:true,modelRequests,persisted:true}));
}finally{
 release.resolve();
 if(browser)await browser.close();
 if(app){
  await close(app.server);
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
 }
 await close(ollama);
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
