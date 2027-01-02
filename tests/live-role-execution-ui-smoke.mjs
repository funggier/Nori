
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import {createApp} from '../src/server.js';
import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-ui-'));
const analysisGate=Promise.withResolvers(),entered=Promise.withResolvers();
const backend={base:'mock://roles',models:async()=>['talk','analysis','worker'].map(id=>({id,name:id})),reasoningEfforts:async model=>model==='worker'?[]:['medium','high'],async chat(options){
 if(options.model==='analysis'){entered.resolve();await analysisGate.promise;return JSON.stringify({summary:'Role UI verified',work:[]});}
 if(options.model==='talk'){options.onToken?.('ROLE_CHAT_REPLY');return 'ROLE_CHAT_REPLY';}return 'unexpected';
}};
const app=createApp({dataDir:path.join(temp,'Data'),modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false});
let browser;
const wait=async(fn,description)=>{for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('Timed out: '+description);};
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await (await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Role UI'})})).json();
 app.store.updateSession(group.id,group.rootSessionId,{model:'worker'});
 browser=await chromium.launchPersistentContext(path.join(temp,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Role UI'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Main'&&document.querySelector('#modelSelect')?.value==='worker');
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Generation Process Scheduler',exact:true}).click();
 await page.locator('#schedulerMode').selectOption('provider_parallel');await page.locator('#schedulerCapacity_ollama').fill('3');await page.locator('#schedulerOllamaPerModel').fill('3');
 await page.locator('#dialogSave').click();await wait(()=>app.store.readModelProviderSettings().scheduler?.ollamaPerModel===3,'Ollama same-model capacity');await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Role Configuration Default',exact:true}).click();
 const choices={understanding:'analysis',working:'worker'};
 const settings={default:{understanding:{context:'16384',renewal:'60',tools:false,rounds:'',calls:'12'},working:{context:'',renewal:'75',tools:true,rounds:'10',calls:''}},group:{understanding:{context:'24576',renewal:'55',tools:true,rounds:'9',calls:'20'},working:{context:'49152',renewal:'80',tools:false,rounds:'',calls:'11'}}};
 const setRoleFields=async prefix=>{for(const [key,x] of Object.entries(settings[prefix])){
  await page.locator('#'+prefix+'RoleContextWindow_'+key).fill(x.context);await page.locator('#'+prefix+'RoleRenewalPercent_'+key).fill(x.renewal);await page.locator('#'+prefix+'RoleUseTools_'+key).setChecked(x.tools);await page.locator('#'+prefix+'RoleRoundLimit_'+key).fill(x.rounds);await page.locator('#'+prefix+'RoleToolCallLimit_'+key).fill(x.calls);
 }};
 const assertRolePolicy=prefix=>{const data=prefix==='default'?app.store.getRoleDefaults().roleConfiguration:app.store.getWorkspace(group.id).roleConfiguration;
  for(const [key,x] of Object.entries(settings[prefix])){assert.equal(data.contextWindows[key],x.context?Number(x.context):null);assert.equal(data.contextRenewalPercents[key],Number(x.renewal));assert.equal(data.useTools[key],x.tools);assert.equal(data.agentRoundLimits[key],x.rounds?Number(x.rounds):null);assert.equal(data.agentToolCallLimits[key],x.calls?Number(x.calls):null);}
 };
 const checkFields=async prefix=>{
  const panel=page.locator('.roleConfigurationPanel');await panel.waitFor({state:'visible'});
  assert.deepEqual(await panel.locator('label').evaluateAll(xs=>xs.slice(1).map(x=>x.firstChild.textContent.trim())),['Understander + Supervisor + Worker Provider / Model','Worker Main Subagent Provider / Model']);
  for(const [key,value] of Object.entries(choices)){
   const el=page.locator('#'+prefix+'RoleModel_'+key);
   assert.equal(await el.isVisible(),true);
   assert.equal(await el.inputValue(),value);const ef=page.locator('#'+prefix+'RoleEffort_'+key);assert.equal(await ef.isVisible(),true);
   const x=settings[prefix][key],context=page.locator('#'+prefix+'RoleContextWindow_'+key);
   assert.equal(await context.inputValue(),x.context);assert.equal(await context.getAttribute('min'),'1024');assert.equal(await context.getAttribute('max'),'262144');assert.equal(await context.isDisabled(),false);
   assert.equal(await page.locator('#'+prefix+'RoleRenewalPercent_'+key).inputValue(),x.renewal);assert.equal(await page.locator('#'+prefix+'RoleUseTools_'+key).isChecked(),x.tools);assert.equal(await page.locator('#'+prefix+'RoleRoundLimit_'+key).inputValue(),x.rounds);assert.equal(await page.locator('#'+prefix+'RoleToolCallLimit_'+key).inputValue(),x.calls);
  }
 };
 await page.locator('#defaultRoleModel_understanding').waitFor({state:'visible'});
 for(const [key,value] of Object.entries(choices))await page.locator('#defaultRoleModel_'+key).selectOption(value);
 await setRoleFields('default');const cloud=page.locator('#defaultRoleProvider_working');if(await cloud.locator('option[value=openrouter]').count()){await cloud.selectOption('openrouter');assert.equal(await page.locator('#defaultRoleContextWindow_working').isDisabled(),true);assert.equal(await page.locator('#defaultRoleContextWindow_working').inputValue(),'');await cloud.selectOption('ollama');await page.locator('#defaultRoleModel_working').selectOption('worker');}
 await checkFields('default');await page.locator('#defaultRoleEffort_understanding').selectOption('medium');assert.equal(await page.locator('#defaultRoleEffort_working').isDisabled(),true);
 await page.locator('#dialogSave').click();await wait(()=>app.store.getRoleDefaults().roleConfiguration.working==='worker','defaults saved while unified');assert.equal(app.store.getRoleDefaults().roleConfiguration.reasoningEfforts.understanding,'medium');assertRolePolicy('default');await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 for(const mode of ['split_conversation','split_all','unified']){
  await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Role Configuration Default',exact:true}).click();
  await checkFields('default');await page.locator('#defaultRoleMode').selectOption(mode);
  await page.locator('#dialogSave').click();await wait(()=>app.store.getRoleDefaults().roleConfiguration.mode===mode,'default mode saved');assertRolePolicy('default');await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 }
 assert.equal(app.store.getWorkspace(group.id).roleConfiguration.mode,'unified');
 await openCurrentGroupMenu(page);await page.locator('#groupSettings').click();
 for(const [key,value] of Object.entries(choices))await page.locator('#groupRoleModel_'+key).selectOption(value);
 await setRoleFields('group');await checkFields('group');await page.locator('#groupRoleEffort_understanding').selectOption('high');assert.equal(await page.locator('#groupRoleEffort_working').isDisabled(),true);await page.locator('#dialogSave').click();await wait(()=>app.store.getWorkspace(group.id).roleConfiguration.working==='worker','group role choices saved while unified');assert.equal(app.store.getWorkspace(group.id).roleConfiguration.reasoningEfforts.understanding,'high');assertRolePolicy('group');
 for(const mode of ['split_conversation','unified']){
  await openCurrentGroupMenu(page);await page.locator('#groupSettings').click();await checkFields('group');
  await page.locator('#groupRoleMode').selectOption(mode);await page.locator('#dialogSave').click();
  await wait(()=>app.store.getWorkspace(group.id).roleConfiguration.mode===mode,'group mode saved');assertRolePolicy('group');
  await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='worker'&&!document.querySelector('#modelSelect').disabled);
 }
 await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='worker'&&!document.querySelector('#modelSelect').disabled);
 await openCurrentGroupMenu(page);await page.locator('#groupSettings').click();await checkFields('group');await page.locator('#groupRoleMode').selectOption('split_all');
 assert.equal(await page.locator('#groupRoleProvider_understanding option[value="chatgpt-mcp"]').count(),0);
 assert.equal(await page.locator('#groupExecutionMode').inputValue(),'single');
 await page.locator('#dialogSave').click();await wait(()=>app.store.getWorkspace(group.id).roleConfiguration.mode==='split_all','group roles saved');assertRolePolicy('group');assert.equal(app.store.ensureWorkingRoleSession(group.id).contextWindow,49152);assert.equal(app.store.ensureWorkingRoleSession(group.id).useTools,false);
 await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='worker'&&!document.querySelector('#modelSelect').disabled&&!document.querySelector('#modelProvider').disabled&&!document.querySelector('#messageInput').disabled);
 assert.equal(await page.locator('#reasoningEffort').isVisible(),true);assert.equal(await page.locator('#reasoningEffort').isDisabled(),true);await page.locator('#modelSelect').selectOption('talk');await wait(()=>app.store.getSession(group.id,group.rootSessionId).model==='talk','chat model selected in split mode');await page.locator('#reasoningEffort').selectOption('medium');await wait(()=>app.store.getSession(group.id,group.rootSessionId).reasoningEffort==='medium','chat effort persisted');
 await page.locator('#messageInput').fill('First conversation input');await page.locator('#sendBtn').click();await entered.promise;
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.includes('ROLE_CHAT_REPLY')&&!document.querySelector('#messageInput').disabled);
 await page.locator('#messageInput').fill('Second conversation input');await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#messages')?.textContent.split('ROLE_CHAT_REPLY').length>=3);
 assert.equal(app.store.roleJournal(group.id).view().through,0);
 if(!await page.locator('#activityPane').isVisible())await page.locator('#activityToggle').click();
 const roleSnapshot=await (await fetch(base+'/api/groups/'+group.id+'/roles')).json();
 assert.equal(roleSnapshot.status.understanding.state,'running');assert.equal(roleSnapshot.models.conversation,'talk');
 // The visible pane can still contain an earlier idle snapshot until its next real status poll.
 // Keep the Understanding gate closed until the actual browser renders both fresh values.
 await page.waitForFunction(()=>{const pane=document.querySelector('#roleExecutionStatus'),items=document.querySelector('#roleExecutionItems');return pane&&!pane.hidden&&items&&[...items.children].some(row=>/Understanding.*running/.test(row.innerText))&&[...items.children].some(row=>/Conversation/.test(row.innerText)&&row.querySelector('small')?.textContent==='talk');});
 assert.match(await page.locator('#roleExecutionItems').innerText(),/Understanding.*running/);
 analysisGate.resolve();await wait(()=>app.store.roleJournal(group.id).view().through===4,'understanding catches up');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='talk');
 assert.equal(app.store.getWorkspace(group.id).executionMode,'single');assert.deepEqual(errors,[]);
 console.log('ROLE_EXECUTION_UI_PASS '+JSON.stringify({globalDefault:true,groupOverride:true,roleModels:true,roleContext:true,roleRenewal:true,roleTools:true,roleLimits:true,scheduler:true,conversationWhileUnderstanding:true,roleStatus:true,reload:true}));
}finally{
 analysisGate.resolve();if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(r=>app.server.close(r));await app.memory.close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
