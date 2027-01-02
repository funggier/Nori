import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
// Actual Chromium: root navigation, detachable view, independent active child Chat and settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-scoped-ui-'));
let release,enter;
const gate=new Promise(r=>{release=r}),entered=new Promise(r=>{enter=r});
let generations=0;
const backend={base:'mock://scoped-ui',models:async()=>[{id:'mock',name:'Mock'},{id:'mock-child',name:'Mock Child'}],chat:async options=>{
 generations++;
 const system=options.messages[0].content;
 if(system.includes('pre-action Understanding Analysis module')){
  const context=JSON.parse(options.messages[1].content);
  if(context.newestMessage==='Root holds gate'){enter();await gate;}
  if(['UI safe pause fixture','UI force stop fixture'].includes(context.newestMessage)){
   await new Promise((_,reject)=>{
    if(options.signal.aborted)reject(options.signal.reason);
    else options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
   });
  }
  return JSON.stringify({interpretation:'Read assigned message',goal:'Fixture',context:'Own Session',uncertainty:'None',approach:'Answer',continuation:false,workIntent:'conversation'});
 }
 if(system.includes('Maintain the CURRENT understanding')){
  const context=JSON.parse(options.messages[1].content);
  return JSON.stringify({summary:'Own scope: '+context.recent.at(-1).userReported,nextSteps:[],userQuotes:[]});
 }
 const txt=JSON.stringify(options.messages);
 return txt.includes('Root holds gate')?'ROOT_RESULT_123':'CHILD_RESULT_987';
}};
const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(repo,'Plugins'),webDir:path.join(repo,'web'),modelBackend:backend,enableAutomaticMemory:false,enableScopedSessions:true,enableChatGPTMcp:true});
let browser;
const wait=async(fn,description)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('Timed out: '+description);};
try{
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await (await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Scoped UI'})})).json();
 assert.equal(group.sessionExecution,'scoped');
 const gid=group.id,main=group.rootSessionId;
 app.store.updateWorkspace(gid,{expectedRevision:0,model:'mock',useTools:false});
 app.store.updateSession(gid,main,{model:'mock',useTools:false});
 browser=await chromium.launchPersistentContext(path.join(folder,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.setDefaultTimeout(10000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Scoped UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&document.querySelector('#modelSelect')?.value==='mock');
 assert.equal(await page.locator('.sessionRow').count(),0,'Main is represented by Group itself');
 await page.getByRole('button',{name:/New Subagent/}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='New Subagent');
 console.log('CHILD_CREATED');
 const child=app.store.listSessions(gid).find(s=>s.sessionRole==='child');
 assert.ok(child);assert.equal(child.model,'mock');assert.equal(child.useTools,false);
 await page.waitForFunction(()=>document.querySelector('#modelProvider')?.disabled&&document.querySelector('#modelSelect')?.disabled);
 assert.equal(await page.locator('#modelSelect').inputValue(),'mock');
 await page.locator('.groupTitle').filter({hasText:'Scoped UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&document.querySelector('#modelSelect')?.value==='mock'&&!document.querySelector('#messageInput').disabled);
 await page.locator('#messageInput').fill('Root holds gate');
 await page.locator('#sendBtn').click();
 await Promise.race([entered,new Promise((_,reject)=>setTimeout(()=>reject(Error('Root model gate was not entered')),10000))]);
 console.log('ROOT_GATE_ENTERED');
 await page.waitForFunction(()=>!document.querySelector('#pauseBtn').hidden);
 await page.locator('.sessionRow .sessionItem').filter({hasText:'New Subagent'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='New Subagent'&&!document.querySelector('#thinkMode').disabled);
 assert.equal(app.store.getSession(gid,main).status,'running','Root survives view detach');
 await page.locator('#thinkMode').selectOption('off');
 await wait(()=>app.store.getSession(gid,child.id).thinkMode==='off','child settings');
 assert.notEqual(app.store.getSession(gid,main).thinkMode,'off');
 await page.locator('#messageInput').fill('Child queued');
 await page.locator('#sendBtn').click();
 await wait(()=>app.store.getSession(gid,child.id).status==='running','child admitted while root holds model');
 await page.waitForFunction(()=>document.querySelector('#generationQueueStatus')?.textContent.includes('รอคิวโมเดล'));
 await page.waitForFunction(id=>document.querySelector('[data-session-row="'+id+'"] .agentStatus')?.textContent==='Queued',child.id);
 await page.waitForFunction(()=>!document.querySelector('#pauseBtn').hidden);
 const liveInputRequest=page.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/input')&&req.postDataJSON()?.content==='Child live addition');
 await page.locator('#messageInput').fill('Child live addition');
 await page.locator('#sendBtn').click();
 assert.equal((await liveInputRequest).postDataJSON().deliveryMode,'interrupt','ordinary typed input requests immediate model review');
 await wait(()=>app.store.messages(gid,child.id,20).some(m=>m.content==='Child live addition'),'child queued input');
 await page.locator('.groupTitle').filter({hasText:'Scoped UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&!document.querySelector('#pauseBtn').hidden);
 assert.equal(app.store.getSession(gid,child.id).status,'running','Child survives view detach');
 assert.ok(!(await page.locator('#messages').innerText()).includes('Child live addition'));
 release();
 await wait(()=>app.store.messages(gid,main,20).some(m=>m.role==='assistant'&&m.content==='ROOT_RESULT_123'),'root result');
 await wait(()=>app.store.messages(gid,child.id,20).some(m=>m.role==='assistant'&&m.content==='CHILD_RESULT_987'),'child result');
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.includes('ROOT_RESULT_123'),null,{timeout:10000});
 await page.locator('.sessionRow .sessionItem').filter({hasText:'New Subagent'}).click();
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.includes('CHILD_RESULT_987'),null,{timeout:10000});
 assert.ok(!(await page.locator('#messages').innerText()).includes('ROOT_RESULT_123'));
 assert.ok((await page.locator('#messages').innerText()).includes('Child live addition'));
 assert.equal((await app.memory.readSession(gid,main)).revision,1);
 assert.equal((await app.memory.readSession(gid,child.id)).revision,1);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='New Subagent'&&document.querySelector('#messages')?.textContent.includes('CHILD_RESULT_987'),null,{timeout:10000});
 await page.locator('.groupTitle').filter({hasText:'Scoped UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&!document.querySelector('#modelProvider').disabled);
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 assert.equal(await page.locator('#groupDefaultProvider').isDisabled(),true);
 assert.equal(await page.locator('#groupWorkspaceModel').isDisabled(),true);
 assert.match(await page.locator('#groupExecutionMode').locator('..').innerText(),/Subagent model execution/);
 assert.match(await page.locator('#groupExecutionMode').locator('..').innerText(),/Physical concurrency is controlled by Generation Process Scheduler/);
 await page.locator('#groupExecutionMode').selectOption('parallel');
 assert.equal(await page.locator('#groupDefaultProvider').isDisabled(),false);
 assert.equal(await page.locator('#groupDefaultProvider option[value="chatgpt-mcp"]').count(),0);
 assert.ok(await page.locator('#groupDefaultProvider option[value="openrouter"]').count());
 await page.locator('#groupDefaultProvider').selectOption('ollama');
 await page.locator('#groupWorkspaceModel').selectOption('mock-child');
 await page.locator('#dialogSave').click();
 await wait(()=>app.store.getWorkspace(gid).executionMode==='parallel'&&app.store.getWorkspace(gid).model==='mock-child','parallel catalog model saved');
 await page.waitForFunction(()=>!document.querySelector('#modelProvider').disabled);
 await page.locator('#chatMode').selectOption('mcp');
 await wait(()=>app.store.getSession(gid,main).externalIntelligenceProvider==='chatgpt-mcp','external root selected');
 assert.equal(app.store.getSession(gid,child.id).externalIntelligenceProvider,'none');
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 await page.locator('#groupDefaultProvider').waitFor();
 assert.equal(await page.locator('#groupDefaultProvider option[value="chatgpt-mcp"]').count(),0,'MCP cannot be chosen as Subagent even with external Main');
 assert.equal(await page.locator('#groupWorkspaceAutoRollover').count(),0);
 await page.locator('#groupExecutionMode').selectOption('single');
 assert.equal(await page.locator('#groupWorkspaceModel').isDisabled(),false,'External Main Single shares a configurable native worker model');
 await page.locator('#groupExecutionMode').selectOption('parallel');
 assert.equal(await page.locator('#groupWorkspaceModel').inputValue(),'mock-child');
 await page.locator('#dialogClose').click();
 await page.locator('.sessionRow .sessionItem').filter({hasText:'New Subagent'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='New Subagent'&&!document.querySelector('#modelProvider').disabled);
 assert.equal(await page.locator('#modelProvider option[value="chatgpt-mcp"]').count(),0,'No external controller in child composer');
 await page.locator('.groupTitle').filter({hasText:'Scoped UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&document.querySelector('#chatMode').value==='mcp');
 const beforeExternal=generations;
 await page.locator('#attachmentPicker').setInputFiles({name:'external.txt',mimeType:'text/plain',buffer:Buffer.from('External attachment fixture evidence')});
 for(const text of ['External UI first message','External UI follow-up']){
  await page.locator('#messageInput').fill(text);
  await page.locator('#sendBtn').click();
  await wait(()=>app.store.messages(gid,main,20).some(m=>m.content===text),'external human input accepted');
 }
 const mcp=async(name,args)=>{
  const response=await fetch(base+'/mcp/chatgpt',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{groupId:gid,sessionId:main,...args}}})});
  const result=(await response.json()).result;
  assert.notEqual(result.isError,true,JSON.stringify(result));return JSON.parse(result.content[0].text);
 };
 const inbox=await mcp('nori_read_external_inbox',{});
 assert.equal(inbox.pendingCount,2);
 assert.deepEqual(inbox.items.map(x=>x.message.content),['External UI first message','External UI follow-up']);
 const first=inbox.items[0],ref=first.message.attachments?.[0];
 assert.ok(ref,'External input keeps its attached text reference');
 const attachment=await mcp('nori_read_external_attachment',{inputId:first.inputId,attachmentId:ref.id});
 assert.equal(attachment.untrustedText,'External attachment fixture evidence');
 for(const item of inbox.items)await mcp('nori_ack_external_input',{inputId:item.inputId});
 await mcp('nori_publish_external_response',{responseId:crypto.randomUUID(),inputIds:inbox.items.map(x=>x.inputId),content:'EXTERNAL_UI_RESPONSE'});
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.includes('EXTERNAL_UI_RESPONSE'),null,{timeout:10000});
 assert.equal(generations,beforeExternal,'External UI sends/acks/reply did not invoke a model');
 // A real external-channel change is persisted before the native composer can send or pick a model.
 let releaseProviderPatch,providerPatchEntered;
 const providerPatchGate=new Promise(resolve=>{releaseProviderPatch=resolve;});
 const providerPatchSeen=new Promise(resolve=>{providerPatchEntered=resolve;});
 const providerRoute=base+'/api/groups/'+gid+'/sessions/'+main;
 const gateProviderPatch=async route=>{
  if(route.request().method()==='PATCH'&&route.request().postDataJSON()?.externalIntelligenceProvider==='none'){
   providerPatchEntered();await providerPatchGate;
  }
  await route.continue();
 };
 await page.route(providerRoute,gateProviderPatch);
 await page.locator('#chatMode').selectOption('normal');
 await providerPatchSeen;
 try{
  assert.equal(await page.locator('#messageInput').isDisabled(),true);
  assert.equal(await page.locator('#modelSelect').isDisabled(),true);
  assert.equal(app.store.getSession(gid,main).externalIntelligenceProvider,'chatgpt-mcp');
 }finally{releaseProviderPatch();}
 await wait(()=>app.store.getSession(gid,main).externalIntelligenceProvider==='none','native channel persisted');
 await page.unroute(providerRoute,gateProviderPatch);
 await page.waitForFunction(()=>document.querySelector('#modelProvider')?.value==='ollama'&&!document.querySelector('#modelSelect')?.disabled);
 assert.equal(await page.locator('#modelSelect').inputValue(),'mock');
 assert.equal(app.store.getSession(gid,child.id).externalIntelligenceProvider,'none');
 await page.locator('#settingsBtn').click();
 await page.getByRole('button',{name:'Generation Process Scheduler'}).click();
 await page.locator('#schedulerMode').selectOption('provider_parallel');
 await page.locator('#schedulerCapacity_ollama').fill('2');
 await page.locator('#dialogSave').click();
 await wait(()=>app.store.readModelProviderSettings().scheduler?.capacities.ollama===2,'persist global physical capacity');await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 await page.locator('#groupExecutionMode').selectOption('parallel');
 await page.locator('#dialogSave').click();
 await wait(()=>app.store.getWorkspace(gid).executionMode==='parallel','persist Group parallel preference');
 assert.equal(app.store.readModelProviderSettings().scheduler.mode,'provider_parallel');
 await page.locator('#understandingToggle').click();
 await page.getByText('Nori manages understanding, memory and knowledge itself.',{exact:false}).waitFor();
 await page.getByRole('button',{name:'Current Understanding & Revision History'}).click();
 await page.getByText('NoriCortex · Current Understanding',{exact:true}).waitFor();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 await page.locator('#dialogClose').click();
 await page.locator('.sessionRow .sessionItem').filter({hasText:'New Subagent'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='New Subagent'&&!document.querySelector('#messageInput').disabled);
 for(const [content,action,expected] of [['UI safe pause fixture','#pauseBtn','paused'],['UI force stop fixture','#sendBtn','cancelled']]){
  await page.locator('#messageInput').fill(content);
  await page.locator('#sendBtn').click();
  await page.waitForFunction(()=>document.querySelector('#generationQueueStatus')?.textContent.includes('กำลังประมวลผลโมเดล')&&!document.querySelector('#pauseBtn').hidden,null,{timeout:10000});
  const message=app.store.messages(gid,child.id,20).find(m=>m.role==='user'&&m.content===content);
  await page.locator(action).click();
  await wait(()=>app.chatTickets.get(gid,message.chatTicketId).status===expected,'exact browser '+expected);
  await page.waitForFunction(()=>document.querySelector('#pauseBtn').hidden);
  assert.equal((await app.memory.readSession(gid,main)).revision,1);
 }
 assert.deepEqual(errors,[]);
 console.log('SCOPED_SESSION_UI_PASS '+JSON.stringify({root:main,child:child.id,rootAndChildConcurrent:true,scopeSettings:true,viewDetach:true,queuedInput:true,restoreAfterReload:true,externalInbox:true,externalAttachment:true,schedulerSettings:true,queueRuntime:true,safePause:true,forceStop:true}));
}finally{
 release();
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.memory.close();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:90});
}
