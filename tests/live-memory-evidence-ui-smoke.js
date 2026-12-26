// Headless Chromium acceptance: evidence must be operator-reviewed before use,
// and promotion across SessionGroups requires a second review in Global.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {promptEvidence} from '../src/core/profile-evidence.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browserDir=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
process.env.PLAYWRIGHT_BROWSERS_PATH=browserDir;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-evidence-ui-'));
const app=createApp({dataDir:path.join(temp,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:{base:'mock',
  models:async()=>[{id:'mock',name:'Mock'}],chat:async()=>''}});
let browser;
try{
 const group=app.store.createGroup('Review test'),session=app.store.createSession(group.id,'Session','mock');
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'browser'),{
  headless:true,acceptDownloads:false,serviceWorkers:'block',
  args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',async dialog=>{if(dialog.type()==='confirm')await dialog.accept();else await dialog.dismiss();});
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.getElementById('workspaceMenu').disabled,null,{timeout:12000});
 await page.locator('#workspaceMenu').click();
 await page.locator('#groupMemory').click();
 await page.getByRole('button',{name:'Memory Records & Corrections'}).click();
 await page.locator('#evidence_kind').selectOption('inferred');
 await page.locator('#evidence_text').fill('May prefer modular tools');
 await page.locator('#evidence_source').fill('Operator note from multiple interactions');
 await page.locator('#evidence_confidence').fill('0.3');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>!document.getElementById('dialog').open,null,{timeout:7000});
 assert.equal(app.store.getGroupMemory(group.id).entries[0].status,'pending');
 assert.equal(promptEvidence(app.store.getGroupMemory(group.id)).length,0);
 await page.locator('#workspaceMenu').click();
 await page.locator('#groupMemory').click();
 await page.getByRole('button',{name:'Memory Records & Corrections'}).click();
 await page.getByRole('button',{name:'Use as context'}).click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('active'),null,{timeout:7000});
 assert.equal(app.store.getGroupMemory(group.id).entries[0].status,'active');
 assert.equal(promptEvidence(app.store.getGroupMemory(group.id)).length,1);
 await page.getByRole('button',{name:'Copy to Global for independent review'}).click();
 await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('Copied to Global'),null,{timeout:7000});
 assert.equal(app.store.getGlobal().entries[0].status,'pending');
 assert.equal(promptEvidence(app.store.getGlobal()).length,0);
 await page.locator('#dialogClose').click();
 await page.locator('#settingsBtn').click();
 await page.locator('#globalMemorySettings').click();
 await page.getByRole('button',{name:'Memory Records & Corrections'}).click();
 await page.getByRole('button',{name:'Use as context'}).click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('active'),null,{timeout:7000});
 assert.equal(promptEvidence(app.store.getGlobal()).length,1);
 assert.equal(app.store.getGroupMemory(group.id).entries.length,1);
 await page.setViewportSize({width:390,height:800});
 const {viewport,width}=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));
 assert.ok(width<=viewport+1,'mobile layout should not overflow');
 if(errors.length)throw Error('Browser errors: '+errors.join('; '));
 console.log('MEMORY_EVIDENCE_UI_PASS '+JSON.stringify({groupRevision:app.store.getGroupMemory(group.id).revision,
  globalRevision:app.store.getGlobal().revision,promotedAsPending:true,globalReviewed:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}