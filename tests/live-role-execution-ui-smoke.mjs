
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-ui-'));
const analysisGate=Promise.withResolvers(),entered=Promise.withResolvers();
const backend={base:'mock://roles',models:async()=>['talk','analysis','worker'].map(id=>({id,name:id})),async chat(options){
 if(options.model==='analysis'){entered.resolve();await analysisGate.promise;return JSON.stringify({summary:'Role UI verified',work:[]});}
 if(options.model==='talk'){options.onToken?.('ROLE_CHAT_REPLY');return 'ROLE_CHAT_REPLY';}return 'unexpected';
}};
const app=createApp({dataDir:path.join(temp,'Data'),modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false});
let browser;
const wait=async(fn,description)=>{for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('Timed out: '+description);};
try{
 await new Promise(res=>app.server.listen(0,'127.0.0.1',res));const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await (await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Role UI'})})).json();
 app.store.updateSession(group.id,group.rootSessionId,{model:'worker'});
 browser=await chromium.launchPersistentContext(path.join(temp,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Role UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&document.querySelector('#modelSelect')?.value==='worker');
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Generation Process Scheduler',exact:true}).click();
 await page.locator('#schedulerMode').selectOption('provider_parallel');await page.locator('#schedulerCapacity_ollama').fill('3');await page.locator('#schedulerOllamaPerModel').fill('3');
 await page.locator('#dialogSave').click();await wait(()=>app.store.readModelProviderSettings().scheduler?.ollamaPerModel===3,'Ollama same-model capacity');
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Role Configuration Default',exact:true}).click();
 await page.locator('#defaultRoleMode').selectOption('split_conversation');await page.locator('#defaultRoleModel_conversation').selectOption('talk');await page.locator('#defaultRoleModel_working').selectOption('worker');
 await page.locator('#dialogSave').click();await wait(()=>app.store.getRoleDefaults().roleConfiguration.mode==='split_conversation','defaults saved');
 assert.equal(app.store.getWorkspace(group.id).roleConfiguration.mode,'unified');
 await openCurrentGroupMenu(page);await page.locator('#groupSettings').click();await page.locator('#groupRoleMode').selectOption('split_all');
 await page.locator('#groupRoleModel_conversation').selectOption('talk');await page.locator('#groupRoleModel_understanding').selectOption('analysis');await page.locator('#groupRoleModel_working').selectOption('worker');
 assert.equal(await page.locator('#groupRoleProvider_conversation option[value="chatgpt-mcp"]').count(),0);
 assert.equal(await page.locator('#groupExecutionMode').inputValue(),'single');
 await page.locator('#dialogSave').click();await wait(()=>app.store.getWorkspace(group.id).roleConfiguration.mode==='split_all','group roles saved');
 await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='talk'&&document.querySelector('#modelSelect').disabled&&!document.querySelector('#messageInput').disabled);
 await page.locator('#messageInput').fill('First conversation input');await page.locator('#sendBtn').click();await entered.promise;
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.includes('ROLE_CHAT_REPLY')&&!document.querySelector('#messageInput').disabled);
 await page.locator('#messageInput').fill('Second conversation input');await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.split('ROLE_CHAT_REPLY').length>=3);
 assert.equal(app.store.roleJournal(group.id).view().through,0);
 if(!await page.locator('#activityPane').isVisible())await page.locator('#activityToggle').click();await page.locator('#roleExecutionStatus').waitFor({state:'visible'});assert.match(await page.locator('#roleExecutionItems').innerText(),/Understanding.*running/);
 analysisGate.resolve();await wait(()=>app.store.roleJournal(group.id).view().through===4,'understanding catches up');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='talk');
 assert.equal(app.store.getWorkspace(group.id).executionMode,'single');assert.deepEqual(errors,[]);
 console.log('ROLE_EXECUTION_UI_PASS '+JSON.stringify({globalDefault:true,groupOverride:true,roleModels:true,scheduler:true,conversationWhileUnderstanding:true,roleStatus:true,reload:true}));
}finally{
 analysisGate.resolve();if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(r=>app.server.close(r));await app.memory.close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
