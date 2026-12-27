import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chat-first-ui-'));
const prompts=[];
const backend={
 base:'mock://chat-first',models:async()=>[{id:'mock',name:'Mock'}],
 async chat(command){
  if(command.format)return JSON.stringify({summary:'Continue the project from the saved Workspace rules.',nextSteps:['Run checks']});
  prompts.push(command.messages);
  if(command.returnMessage)return {content:'พร้อมทำงาน',tool_calls:[]};
  command.onToken?.('พร้อมทำงาน');
  return 'พร้อมทำงาน';
 }
};
const app=createApp({dataDir:path.join(temp,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableUnderstandingLifecycle:false,coreManagedMemory:true});
let browser;
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'Browser'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.locator('#messageInput:enabled').waitFor();
 assert.equal(app.store.listGroups().length,0,'Opening Nori creates no workspace before sending');
 async function chat(text){
  await page.locator('#messageInput').fill(text);
  await page.locator('#messageInput').press('Enter');
  await page.locator('#understandingToggle:enabled').waitFor();
  await page.locator('.message.assistant').getByText('พร้อมทำงาน',{exact:true}).waitFor();
 }
 const composer=page.locator('#messageInput');
 await composer.fill('name@Thi');
 assert.equal(await page.locator('#skillPicker').isVisible(),false);
 await composer.fill('@Thi');
 await page.locator('#skillOption-ThinkingAR').waitFor();
 await composer.press('ArrowDown');
 assert.equal(await page.locator('#skillOptions [aria-selected="true"]').count(),1);
 await composer.press('Escape');
 assert.equal(await page.locator('#skillPicker').isVisible(),false);
 await composer.fill('@ThinkingAr');
 await page.locator('#skillOption-ThinkingAR').waitFor();
 await composer.press('Enter');
 assert.equal(await composer.inputValue(),'@ThinkingAR ');
 assert.equal(app.store.listGroups().length,0,'Picking a Skill does not send the message');
 await composer.fill('@DFG');
 await page.locator('#skillOption-ThinkingDesignForGrowth').waitFor();
 assert.equal(await page.locator('#skillOptions [role=option]').count(),1);
 await composer.press('Enter');
 assert.equal(await composer.inputValue(),'@DFG ');
 const first='@ThinkingAR ช่วยวิเคราะห์สิ่งที่คุยกันใน Workspace นี้';
 await chat(first);
 assert.match(prompts.at(-1)[0].content,/Referenced Skill @ThinkingAR/);
 const [group]=app.store.listGroups(),[old]=app.store.listSessions(group.id);
 app.store.setPluginAccess(group.id,'ThinkingAR',false,0);
 await composer.fill('@Thi');
 await page.locator('#skillOption-ThinkingCNX').waitFor();
 assert.equal(await page.locator('#skillOption-ThinkingAR').count(),0);
 await page.locator('#skillOption-ThinkingCNX').click();
 assert.equal(await composer.inputValue(),'@ThinkingCNX ');
 await composer.fill('');
 assert.equal(group.name,'Workspace');
 assert.deepEqual(app.store.messages(group.id,old.id).map(message=>message.content),[first,'พร้อมทำงาน']);
 assert.equal(await page.locator('.sessionItem').count(),0);
 assert.deepEqual(await page.locator('#topbar .topActions button:not(#contextUsage)').evaluateAll(items=>items.map(item=>item.id)),['understandingToggle']);

 const prep=(data)=>fetch(url+'/api/chat/session',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 assert.equal((await prep({model:'mock'})).status,409,'A stale empty client cannot use another Group');
 assert.equal((await prep({groupId:group.id,model:''})).status,400);
 app.store.deleteSession(group.id,old.id);
 app.store.updateWorkspace(group.id,{expectedRevision:app.store.getWorkspace(group.id).revision,
  model:'mock',useTools:false,thinkMode:'off',agentRules:'Check files before making claims'});
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#understandingToggle:enabled').waitFor();
 assert.equal(app.store.listSessions(group.id).length,0);
 assert.equal(await page.locator('#agentTools').isChecked(),false);
 assert.equal(await page.locator('#thinkMode').inputValue(),'off');
 const second='ช่วยทำงานต่อจากเดิม';
 await chat(second);
 const [fresh]=app.store.listSessions(group.id);
 assert.notEqual(fresh.id,old.id);
 assert.deepEqual(app.store.messages(group.id,fresh.id).map(message=>message.content),[second,'พร้อมทำงาน']);
 assert.match(prompts.at(-1)[0].content,/Check files before making claims/);
 const ready=await Promise.all([prep({groupId:group.id,model:'mock'}),prep({groupId:group.id,model:'mock'})]);
 for(const response of ready){
  assert.equal(response.status,200);
  assert.equal((await response.json()).session.id,fresh.id);
 }
 assert.equal(app.store.listSessions(group.id).length,1);

 const access=app.store.getPluginAccess(group.id);
 assert.equal(access.enabled.EpiWeave,true,'NoriCortex is always on');
 const sample={subject:{name:'Workspace Example',kind:'software'},predicate:'uses',object:'Portable Node',
  verification:'observed',source:{kind:'context',ref:'fixture:checked'},dedupeKey:'workspace-ui'};
 const ticket=await app.epiweaveBroker.prepare(group.id,'epiweave_record',sample);
 assert.equal((await app.epiweaveBroker.execute(group.id,ticket.ticketId,true)).success,true);
 await page.setViewportSize({width:390,height:800});
 await openCurrentGroupMenu(page);await page.locator('#groupCortex').click();await page.locator('#groupMemory').click();
 await page.waitForFunction(()=>document.querySelector('#dialogTitle')?.textContent.includes('Group Memory'));
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 await page.getByRole('button',{name:'‹ NoriCortex'}).click();
 await page.locator('#workspaceGlobalMemory').click();
 await page.waitForFunction(()=>document.querySelector('#dialogTitle')?.textContent.includes('Global Memory'));
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 await page.getByRole('button',{name:'‹ NoriCortex'}).click();
 await page.locator('#groupUnderstanding').click();
 await page.getByRole('button',{name:'Research & Work History'}).waitFor();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 await page.getByRole('button',{name:'‹ NoriCortex'}).click();
 await page.locator('#groupKnowledge').click();
 await page.locator('#knowledgeQuery').fill('Workspace Example');
 await page.locator('#knowledgeQuery').press('Enter');
 await page.locator('#knowledgeResults').getByText('Workspace Example · uses · Portable Node',{exact:true}).waitFor();
 assert.match(await page.locator('#knowledgeResults').innerText(),/fixture:checked/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);
 console.log('CHAT_FIRST_UI_PASS Skill picker, first-message workspace, deleted Sessions, retained Group rules, NoriCortex read-only, EpiWeave read, mobile');
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const key of ['groupContinuity','autoRollover','autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[key]?.close?.();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:6,retryDelay:100});
}
