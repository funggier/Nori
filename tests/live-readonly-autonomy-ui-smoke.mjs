import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(repo,'Runtime','Browsers');
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(process.env.NORI_UI_TEST_ROOT||os.tmpdir(),'nori-readable-ui-'));
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:{base:'mock://ui',models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>214016,chat:async()=>''},enableAutomaticMemory:false});
let browser;
try{
 const group=app.store.createGroup('Read-only workspace'),session=app.store.createSession(group.id,'Existing tutorial','mock');
 app.store.recordLiveContext(group.id,session.id,{model:'mock',provider:'ollama',promptTokens:54641,contextTokens:54641,windowTokens:214016,understandingTokens:2187,estimated:true,round:2});
 const life=await app.memory.lifecycle(group.id),turnId='ui-fixture';
 life.begin({turnId,sessionId:session.id,baseRevision:0});life.update(turnId,{phase:'acting',analysis:{interpretation:'Fixture',goal:'Existing tutorial',approach:'Inspect',continuation:true}});
 const effect=life.beforeEffect(turnId,{pluginId:'LocalComputer',toolName:'write_file',args:{path:path.join(dir,'fixture.js'),content:'test'},risk:'local-mutation'});
 life.effectState(turnId,effect.id,'dispatching');life.effectState(turnId,effect.id,'uncertain');life.update(turnId,{phase:'interrupted'});
 await listenFetchSafe(app.server);
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,...(process.env.NORI_UI_CHROMIUM?{executablePath:process.env.NORI_UI_CHROMIUM}:{}),args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0],errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setViewportSize({width:1450,height:850});await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.getByText('Read-only workspace',{exact:true}).first().click();
 await page.waitForFunction(()=>document.getElementById('contextUsageText').textContent.includes('25.5%'));
 for(const width of [1450,800,600,390]){
  await page.setViewportSize({width,height:850});
  await page.waitForTimeout(100);
  const state=await page.evaluate(()=>{const btn=document.getElementById('contextUsage'),a=document.getElementById('contextUsageText'),b=document.getElementById('understandingUsageText'),r=btn.getBoundingClientRect();return {text:a.textContent,understanding:b.textContent,visible:a.scrollWidth<=a.clientWidth+1&&b.scrollWidth<=b.clientWidth+1,within:r.right<=innerWidth+1,ellipsis:getComputedStyle(a).textOverflow}});
  assert.match(state.text,/54,641 \/ 214,016 · 25\.5%/);assert.match(state.understanding,/2,187 · 1\.0%/);
  assert.equal(state.visible,true,JSON.stringify({width,state}));assert.equal(state.within,true,JSON.stringify({width,state}));assert.notEqual(state.ellipsis,'ellipsis');
 }
 await page.setViewportSize({width:1450,height:850});
 await page.locator('#understandingToggle').click();await page.getByRole('button',{name:'Live Understanding',exact:true}).click();
 await page.locator('#understandingEffects').getByText(/write_file/).first().waitFor();
 assert.equal(await page.locator('#understandingEffects button').count(),0);
 assert.equal(await page.locator('#understandingBackup').count(),0);
 await page.locator('#dialogClose').click();
 await openCurrentGroupMenu(page);
 for(const id of ['workspacePlugins','handoffSession','renameSession','deleteSession'])assert.equal(await page.locator('#'+id).count(),0);
 assert.equal(await page.locator('#groupDetails').count(),0);await page.keyboard.press('Escape');await page.locator('#understandingToggle').click();await page.locator('#surfaceNav').getByRole('button',{name:'GroupStatus',exact:true}).click();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);assert.equal(await page.locator('#dialogContent input,#dialogContent textarea,#dialogContent select').count(),0);
 await page.locator('#dialogClose').click();
 await page.locator('#understandingToggle').click();await page.locator('#groupMemory').click();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);assert.equal(await page.locator('#dialogContent input,#dialogContent textarea,#dialogContent select').count(),0);
 await page.locator('#dialogClose').click();
 await page.locator('#understandingToggle').click();await page.locator('#groupUnderstanding').click();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);assert.equal(await page.locator('#dialogContent textarea').count(),0);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({readOnlyWorkspace:true,noManualReview:true,completeCounters:[1450,800,600,390],pageErrors:errors.length}));
}finally{
 await browser?.close();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
