import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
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
 await page.waitForFunction(()=>!document.getElementById('understandingToggle').disabled,null,{timeout:12000});
 // Seed retained historical records using Core storage, not operator-facing mutations.
 const pending=app.store.addGroupMemoryEvidence(group.id,{expectedRevision:0,kind:'inferred',text:'May prefer modular tools',sourceRef:'Operator note from multiple interactions',confidence:0.3});
 assert.equal(promptEvidence(pending).length,0);
 app.store.reviewGroupMemoryEvidence(group.id,{expectedRevision:1,id:pending.entries[0].id,status:'active'});
 const g=app.store.promoteGroupMemoryEvidence(group.id,{id:pending.entries[0].id,expectedGroupRevision:2,expectedGlobalRevision:0,acknowledgeGlobalSharing:true});
 assert.equal(g.entries[0].status,'pending');assert.equal(promptEvidence(g).length,0);
 await openCurrentGroupMenu(page);await page.locator('#groupCortex').click();await page.locator('#groupMemory').click();
 await page.getByText(/May prefer modular tools/).waitFor();
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 assert.equal(await page.locator('#evidence_kind').count(),0);
 assert.equal(await page.getByRole('button',{name:'Use as context'}).count(),0);
 assert.match(await page.locator('#dialogContent').innerText(),/active/);
 await page.locator('#dialogClose').click();
 await page.locator('#settingsBtn').click();await page.locator('#globalMemorySettings').click();await page.locator('#workspaceGlobalMemory').click();
 await page.getByText(/May prefer modular tools/).waitFor();
 assert.match(await page.locator('#dialogContent').innerText(),/pending/);
 assert.equal(await page.locator('#dialogSave').isVisible(),false);
 assert.equal(promptEvidence(app.store.getGlobal()).length,0,'Inspection cannot approve pending global evidence');
 assert.equal(promptEvidence(app.store.getGroupMemory(group.id)).length,1);
 await page.setViewportSize({width:390,height:800});
 const {viewport,width}=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));
 assert.ok(width<=viewport+1,'mobile layout should not overflow');
 if(errors.length)throw Error('Browser errors: '+errors.join('; '));
 console.log('MEMORY_EVIDENCE_UI_PASS '+JSON.stringify({groupRevision:app.store.getGroupMemory(group.id).revision,
  globalRevision:app.store.getGlobal().revision,retainedPendingGlobal:true,readOnly:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}