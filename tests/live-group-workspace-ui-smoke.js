import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
// Chromium integration: SessionGroup owns policies and progress even after all
// Session chat windows are removed and a fresh one is created.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-workspace-ui-'));
const allowAnswer=Promise.withResolvers();
const reasoning='เปรียบเทียบข้อมูลก่อนตอบ <literal>';
const backend={base:'mock://workspace-ui',models:async()=>[{id:'mock',name:'Mock'}],
 chat:async(args)=>{
  if(args.format==='json')return JSON.stringify({summary:'Continue the Group project safely with its recorded goal.',nextSteps:['Review claims']});
  if(args.think===true){
   args.onThinking?.(reasoning);
   await allowAnswer.promise;
  }
  args.onToken?.('A normal response');return 'A normal response';
 }};
const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:backend,enableAutomaticMemory:false,enableUnderstandingLifecycle:false});
let browser;
try{
 const a=app.store.createGroup('Permanent A','Build Group agent');
 const s1=app.store.createSession(a.id,'Temporary 1','mock');
 const s2=app.store.createSession(a.id,'Temporary 2','mock');
 const b=app.store.createGroup('Isolated B','Another project');
 app.store.createSession(b.id,'B Temp','mock');
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:12000});
 await page.locator('.groupTitle').filter({hasText:'Permanent A'}).click();
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 await page.waitForFunction(()=>!!document.getElementById('groupAgentRules'),null,{timeout:7000});
 await page.locator('#groupAgentRules').fill('Check code and evidence before claiming any task is complete.');
 await page.locator('#groupWorkspaceTools').uncheck();
 assert.equal(await page.locator('#groupWorkspaceAutoRollover').count(),0,'No user rollover toggle');
 await page.locator('#groupWorkspaceThink').selectOption('off');
 await page.locator('#groupWorkspaceModel').fill('mock');
 assert.equal(await page.locator('#groupWorkspaceAgentRoundLimit').inputValue(),'');
 assert.equal(await page.locator('#groupWorkspaceAgentToolCallLimit').inputValue(),'');
 await page.locator('#groupWorkspaceAgentRoundLimit').fill('10000');
 await page.locator('#groupWorkspaceAgentToolCallLimit').fill('20000');
 await page.locator('#groupWorkspaceWindow').fill('8192');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>!document.querySelector('#dialog').open,null,{timeout:8000});
 const policy=app.store.getWorkspace(a.id);
 assert.equal(policy.agentRules,'Check code and evidence before claiming any task is complete.');
 assert.equal(policy.useTools,false);
 assert.equal(policy.autoRollover.enabled,true,'Automatic continuation stays enabled');
 assert.equal(policy.thinkMode,'off');
 assert.equal(policy.model,'mock');
 assert.equal(policy.contextWindow,8192);
 assert.equal(policy.agentRoundLimit,10000);
 assert.equal(policy.agentToolCallLimit,20000);
 for(const session of [s1,s2]){
  assert.equal(app.store.getSession(a.id,session.id).useTools,false);
  assert.equal(app.store.getSession(a.id,session.id).thinkMode,'off');
 }
 assert.equal(app.store.getWorkspace(b.id).agentRules,'');
 assert.equal(app.store.getWorkspace(b.id).agentRoundLimit,null);
 assert.equal(app.store.getWorkspace(b.id).agentToolCallLimit,null);
 app.store.setPluginAccess(a.id,'LocalComputer',true,0);
 app.store.setPluginPermission(a.id,'LocalComputer','allow',1,true);
 const message=app.store.addMessage(a.id,s1.id,'user','Keep working on Nori after deleting all Chats');
 const answer=app.store.addMessage(a.id,s1.id,'assistant','The Group goal is still active',{status:'complete'});
 app.store.recordGroupTurn(a.id,{sessionId:s1.id,userMessage:message,assistantMessage:answer});
 app.store.deleteSession(a.id,s1.id);
 app.store.deleteSession(a.id,s2.id);
 assert.equal(app.store.listSessions(a.id).length,0);
 const fresh=app.store.createSession(a.id,'Fresh after all Session deletion');
 assert.equal(fresh.contextWindow,8192);
 assert.equal(fresh.useTools,false);
 assert.equal(fresh.autoRollover.enabled,true,'New Session continues automatically');
 assert.equal(fresh.thinkMode,'off');
 assert.equal(app.store.getPluginAccess(a.id).permissions.LocalComputer,'allow');
 assert.equal(app.store.getGroupContinuity(a.id).recent.length,1);
 // Open a new temporary Session with the existing Group settings.
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:12000});
 await page.locator('.groupTitle').filter({hasText:'Permanent A'}).click();
 await page.waitForFunction(()=>document.getElementById('crumbSession')?.textContent.includes('Fresh after all Session deletion'),null,{timeout:8000});
 assert.equal(await page.locator('#agentTools').isChecked(),false);
 assert.equal(await page.locator('#thinkMode').inputValue(),'off');
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 assert.match(await page.locator('#groupContinuitySummary').innerText(),/1 ช่วง/);
  await page.waitForFunction(()=>!!document.getElementById('groupAgentRules'),null,{timeout:7000});
 assert.equal(await page.locator('#groupAgentRules').inputValue(),policy.agentRules);
 assert.equal(await page.locator('#groupWorkspaceAutoRollover').count(),0);
 assert.equal(await page.locator('#groupWorkspaceAgentRoundLimit').inputValue(),'10000');
 assert.equal(await page.locator('#groupWorkspaceAgentToolCallLimit').inputValue(),'20000');
 await page.locator('#groupWorkspaceAgentRoundLimit').clear();
 await page.locator('#groupWorkspaceAgentToolCallLimit').clear();
 await page.locator('#dialogSave').click();
 await page.locator('#dialog').waitFor({state:'hidden'});
 assert.equal(app.store.getWorkspace(a.id).agentRoundLimit,null);
 assert.equal(app.store.getWorkspace(a.id).agentToolCallLimit,null);
 await page.locator('#thinkMode').selectOption('on');
 await page.locator('#messageInput').fill('Show separate model thinking');
 await page.locator('#messageInput').press('Enter');
 const thinkingPanel=page.locator('.modelThinking');
 await thinkingPanel.getByText(reasoning,{exact:true}).waitFor();
 assert.equal(await thinkingPanel.getAttribute('open'),'');
 assert.equal(await page.getByText('A normal response',{exact:true}).count(),0);
 allowAnswer.resolve();
 await page.getByText('A normal response',{exact:true}).waitFor();
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor();
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Permanent A'}).click();
 await thinkingPanel.locator('summary').click();
 assert.equal(await thinkingPanel.locator('.modelThinkingText').innerText(),reasoning);
 assert.equal(await page.locator('.message.assistant .bubble').last().innerText(),'A normal response');
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));
 assert.ok(mobile.width<=mobile.viewport+1,'mobile overflow');
 // Group deletion is directly accessible from its own sidebar row, not the Workspace dialog.
 await page.setViewportSize({width:1280,height:800});
 const groupRow=page.locator('.groupRow').filter({hasText:'Isolated B'});
 await groupRow.locator('.rowOptions').click();await page.locator('#rowMenu #groupDelete').click();
 await page.locator('#deleteConfirmation').fill('wrong name');
 await page.locator('#dialogSave').click();
 assert.ok(app.store.listGroups().some(group=>group.id===b.id));
 await page.locator('#deleteConfirmation').fill('Isolated B');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===1);
 assert.ok(!app.store.listGroups().some(group=>group.id===b.id));
 assert.ok(app.store.listGroups().some(group=>group.id===a.id));
 assert.equal(await page.locator('#workspaceMenu').count(),0);
 assert.deepEqual(errors,[]);
 console.log('GROUP_WORKSPACE_UI_PASS '+JSON.stringify({groupPolicyInBothSessions:true,
  allOldSessionsDeleted:true,freshSessionInherited:true,pluginAllowRetained:true,
  continuityRetained:true,isolation:true,mobile:true}));
}finally{
 allowAnswer.resolve();
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.groupContinuity.close();await app.autoRollover.close();
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});
}
