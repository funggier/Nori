// Browser acceptance: Two-Level Memory UI, history retention, independent OngoingUnderstanding.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browserDir=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
if(!fs.existsSync(browserDir))throw Error('Browser runtime missing: '+browserDir);
process.env.PLAYWRIGHT_BROWSERS_PATH=browserDir;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-profile-memory-ui-'));
const backend={base:'mock://memory',async models(){return [{id:'mock',name:'Mock Model'}]},async chat(){return ''}};
const app=createApp({dataDir:path.join(temp,'Data'),pluginDir:path.join(root,'Plugins'),webDir:path.join(root,'web'),modelBackend:backend});
let browser;
try{
 const group=app.store.createGroup('Profile Tests','Understand and act on current goal');
 app.store.createSession(group.id,'Test Session','mock');
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'ChromeProfile'),{
  headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=browser.pages()[0]||await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#workspaceMenu')&&!document.querySelector('#workspaceMenu').disabled,null,{timeout:12000});
 await page.locator('#settingsBtn').click();
 await page.locator('#globalMemorySettings').click();
 await page.locator('#profile_preferences').fill('Prefers clear Thai explanations');
 await page.locator('#profile_inferences').fill('May appreciate modular architecture (tentative)');
 await page.locator('#profile_retention').selectOption('2');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>!document.querySelector('#dialog').open,null,{timeout:7000});
 assert.equal(app.store.getGlobal().revision,1);
 assert.equal(app.store.getGlobal().retention,2);
 for(let revision=2;revision<=4;revision++){
  app.store.updateGlobal({expectedRevision:revision-1,notes:'Global checkpoint '+revision});
 }
 await page.locator('#settingsBtn').click();
 await page.locator('#globalMemorySettings').click();
 await page.getByRole('button',{name:'ดูประวัติ Revision'}).click();
 await page.waitForFunction(()=>document.querySelector('#dialogTitle')?.textContent?.includes('Revision History'),null,{timeout:7000});
 const history=await page.locator('#dialogContent').innerText();
 assert.match(history,/เก็บฉบับปัจจุบันเสมอ/);
 assert.match(history,/Revision 4/);
 assert.match(history,/Revision 3/);
 assert.match(history,/Revision 2/);
 assert.doesNotMatch(history,/Revision 1/);
 await page.locator('#dialogClose').click();

 await page.locator('#workspaceMenu').click();
 await page.locator('#groupMemory').click();
 await page.locator('#profile_preferences').fill('Project-specific concise updates');
 await page.locator('#profile_retention').selectOption('0');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>!document.querySelector('#dialog').open,null,{timeout:7000});
 assert.equal(app.store.getGroupMemory(group.id).revision,1);
 assert.equal(app.store.groupMemoryHistory(group.id).previousCount,0);
 await page.locator('#workspaceMenu').click();
 await page.locator('#groupMemory').click();
 await page.waitForFunction(()=>document.querySelector('#dialogContent')?.textContent?.includes('Revision 1'),null,{timeout:8000});
 const contents=await page.locator('#dialogContent').innerText();
 assert.match(contents,/ความชอบและมุมมองเฉพาะกลุ่ม/);
 assert.match(contents,/เก็บ Revision ก่อนหน้า/);
 assert.equal(await page.locator('#profile_retention').inputValue(),'0');
 await page.locator('#dialogClose').click();
 assert.equal(app.store.getGlobal().preferences,'Prefers clear Thai explanations');
 assert.equal(app.store.getGroupMemory(group.id).preferences,'Project-specific concise updates');

 await page.setViewportSize({width:390,height:800});
 const size=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));
 if(size.document>size.viewport+1)throw Error('Mobile layout overflow: '+JSON.stringify(size));
 if(errors.length)throw Error('Page JavaScript errors: '+errors.join('; '));
 console.log('TWO_LEVEL_MEMORY_UI_PASS '+JSON.stringify({globalRetention:2,globalHistory:[4,3,2],
  groupRetention:0,groupRevision:1,independent:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}