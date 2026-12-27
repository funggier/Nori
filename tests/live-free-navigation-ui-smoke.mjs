import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH||=path.join(root,'Runtime','Browsers');
const {chromium}=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-free-nav-')),gate=Promise.withResolvers(),entered=Promise.withResolvers(),infoGate=Promise.withResolvers(),infoEntered=Promise.withResolvers();let holdProviderInfo=false;
const backend={base:'mock://free-nav',models:async()=>[{id:'mock',name:'Mock'},{id:'different',name:'Different'}],modelInfo:async(model,options)=>{if(holdProviderInfo&&options?.signal){infoEntered.resolve();await infoGate.promise;options.signal.throwIfAborted();}return {toolsAvailable:true};},chat:async options=>{
 const system=options.messages[0]?.content||'';
 if(system.includes('pre-action Understanding Analysis module')){const data=JSON.parse(options.messages[1].content);if(data.newestMessage==='Hold model while navigating'){entered.resolve();await gate.promise;options.signal?.throwIfAborted();}return JSON.stringify({interpretation:'Fixture',goal:'Respond',context:'Conversation',uncertainty:'None',approach:'Reply',continuation:false,answerFirst:false,workIntent:'conversation',toolContext:'deferred'});}
 if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Fixture',nextSteps:[],userQuotes:[]});
 return JSON.stringify(options.messages).includes('Hold model while navigating')?'LEGACY_RESULT_OK':'OTHER_RESULT_OK';
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableScopedSessions:true});
let browser;
const wait=async(fn,label)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,50));}throw Error('Timed out: '+label)};
try{
 const old=app.store.createGroup('Legacy navigation'),other=app.store.createGroup('Other navigation');
 const sibling=app.store.createSession(old.id,'Sibling idle','mock'),session=app.store.createSession(old.id,'Legacy active','mock'),second=app.store.createSession(other.id,'Other idle','different');
 for(const group of [old,other])app.store.updateWorkspace(group.id,{expectedRevision:0,model:group===old?'mock':'different',useTools:false});
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const providers=(await fetch(base+'/api/providers/settings').then(r=>r.json())).settings;
 const scheduler=await fetch(base+'/api/providers/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:providers.revision,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:2}}})});assert.ok(scheduler.ok,'enable two isolated synthetic slots');
 const scoped=(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Scoped pre-SSE'})}).then(r=>r.json())).group;app.store.updateWorkspace(scoped.id,{expectedRevision:0,model:'mock',useTools:false});app.store.updateSession(scoped.id,scoped.rootSessionId,{model:'mock',useTools:false});
 browser=await chromium.launchPersistentContext(path.join(dir,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions'],viewport:{width:1600,height:900}});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
 await page.goto(base,{waitUntil:'domcontentloaded'});
 const selectGroup=async(name)=>{await page.locator('.groupTitle').filter({hasText:name}).click();await page.waitForFunction(n=>document.getElementById('crumbGroup').textContent===n&&!document.getElementById('messageInput').disabled,name)};
 await selectGroup('Legacy navigation');
 await page.locator('[data-group-row="'+old.id+'"] .sessionDisclosure').click();
 await page.locator('[data-session-row="'+session.id+'"] .sessionItem').click();await page.waitForFunction(()=>document.getElementById('crumbSession').textContent==='Legacy active'&&!document.getElementById('messageInput').disabled);
 await page.locator('#messageInput').fill('Hold model while navigating');await page.locator('#sendBtn').click();
 await Promise.race([entered.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('model gate not entered')),10000))]);
 const pending=await fetch(base+'/api/groups/'+old.id+'/sessions/'+session.id+'/chat/pending').then(r=>r.json());assert.ok(pending.activeChat?.attemptId);
 await page.locator('[data-session-row="'+sibling.id+'"] .sessionItem').click();await page.waitForFunction(()=>document.getElementById('crumbSession').textContent==='Sibling idle'&&!document.getElementById('messageInput').disabled);
 assert.equal((await fetch(base+'/api/groups/'+old.id+'/sessions/'+session.id+'/chat/pending').then(r=>r.json())).activeChat.attemptId,pending.activeChat.attemptId);
 await selectGroup('Other navigation');assert.equal(await page.locator('#modelSelect').inputValue(),'different');assert.ok(await page.locator('#modelProvider').isEnabled());
 await page.locator('#messageInput').fill('Other model runs independently');await page.locator('#sendBtn').click();await page.waitForFunction(()=>document.getElementById('messages').textContent.includes('OTHER_RESULT_OK'));assert.equal((await fetch(base+'/api/groups/'+old.id+'/sessions/'+session.id+'/chat/pending').then(r=>r.json())).activeChat.attemptId,pending.activeChat.attemptId,'different model completed while original remained active');
 await page.waitForFunction(()=>document.getElementById('pauseBtn').hidden);
 await page.locator('#settingsBtn').click();await page.locator('#schedulerMode').count();await page.locator('#dialog').waitFor();await page.locator('#dialogClose').click();
 await page.locator('[data-group-row="'+old.id+'"] .rowOptions').click();await page.locator('#rowMenu').getByRole('menuitem',{name:'Group Files',exact:true}).click();await page.locator('#groupFilesArchiveList').waitFor();await page.locator('#dialogClose').click();
 assert.equal(await page.locator('#crumbGroup').textContent(),'Other navigation');
 await page.locator('[data-session-row="'+session.id+'"] .sessionItem').click();await page.waitForFunction(()=>document.getElementById('crumbSession').textContent==='Legacy active'&&!document.getElementById('pauseBtn').hidden);
 await selectGroup('Other navigation');gate.resolve();
 await wait(()=>app.store.messages(old.id,session.id,20).some(m=>m.content==='LEGACY_RESULT_OK'),'original completes while detached');
 assert.equal(await page.locator('#crumbGroup').textContent(),'Other navigation','completion must not hijack active view');
 await page.locator('[data-session-row="'+session.id+'"] .sessionItem').click();
 await page.waitForFunction(()=>document.getElementById('messages').textContent.includes('LEGACY_RESULT_OK'));
 assert.equal(app.store.messages(old.id,session.id,20).filter(m=>m.content==='Hold model while navigating').length,1);
 assert.equal(app.store.messages(old.id,session.id,20).filter(m=>m.content==='LEGACY_RESULT_OK').length,1);
 // Reproduce the other important case: the server has accepted a scoped ticket
 // but provider model preparation is still in progress, so no SSE start arrived.
 await selectGroup('Scoped pre-SSE');holdProviderInfo=true;
 await page.locator('#messageInput').fill('Before stream starts');await page.locator('#sendBtn').click();
 await Promise.race([infoEntered.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('provider info gate not entered')),10000))]);
 const early=await fetch(base+'/api/groups/'+scoped.id+'/sessions/'+scoped.rootSessionId+'/chat/pending').then(r=>r.json());assert.ok(early.activeChat?.attemptId);
 await selectGroup('Other navigation');assert.equal((await fetch(base+'/api/groups/'+scoped.id+'/sessions/'+scoped.rootSessionId+'/chat/pending').then(r=>r.json())).activeChat.attemptId,early.activeChat.attemptId);
 await selectGroup('Scoped pre-SSE');await page.waitForFunction(()=>!document.getElementById('pauseBtn').hidden);
 await selectGroup('Other navigation');infoGate.resolve();holdProviderInfo=false;
 await wait(()=>app.store.messages(scoped.id,scoped.rootSessionId,20).some(m=>m.content==='OTHER_RESULT_OK'),'pre-SSE admitted work completes');
 assert.equal(await page.locator('#crumbGroup').textContent(),'Other navigation');
 await selectGroup('Scoped pre-SSE');await page.waitForFunction(()=>document.getElementById('messages').textContent.includes('OTHER_RESULT_OK'));
 assert.equal(app.store.messages(scoped.id,scoped.rootSessionId,20).filter(m=>m.content==='Before stream starts').length,1);
 assert.deepEqual(errors,[]);console.log('NORI_FREE_NAV_LEGACY_AND_PRE_SSE_SCOPED_PASS');
}finally{gate.resolve();infoGate.resolve();await browser?.close();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});}
