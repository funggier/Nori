import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
// Chromium acceptance: real Handoff dialog -> AI draft -> citations -> operator commit.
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
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-rollover-ui-'));
let summarizerCalls=0;
const model={base:'mock://rollover-ui',models:async()=>[{id:'mock',name:'Mock'}],
 async chat({format,messages}){
  if(!format)return 'Normal chat reply';
  summarizerCalls++;
  const input=JSON.parse(messages[1].content);
  assert.equal(input.conversation.length,2);
  return JSON.stringify({summary:'The user intends to continue the Nori project with safe, verifiable changes. Preserve the goals and do not replay any old Tool calls.',
   sourceIds:[input.conversation.find(x=>x.role==='user').id],
   uncertainties:['Prior assistant statements are not externally verified']});
 }};
const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:model,enableAutomaticMemory:false});
let browser;
try{
 const g=app.store.createGroup('Rollover UI Group');
 const original=app.store.createSession(g.id,'Original Work','mock');
 const user=app.store.addMessage(g.id,original.id,'user','Build Nori and keep permissions human controlled');
 app.store.addMessage(g.id,original.id,'assistant','I will propose a safe continuation',{status:'complete'});
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{
  headless:true,acceptDownloads:false,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.getElementById('understandingToggle').disabled,null,{timeout:12000});
 await openCurrentGroupMenu(page);
 assert.equal(await page.locator('#handoffSession').count(),0,'Workspace must not offer Continue in new Session');
 assert.equal(summarizerCalls,0,'Workspace must not generate a manual Session handoff');
 assert.equal(app.store.listSessions(g.id).length,1,'Opening Workspace must preserve the current Session');
 await page.keyboard.press('Escape'); await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({viewport:innerWidth,doc:document.documentElement.scrollWidth}));
 assert.ok(mobile.doc<=mobile.viewport+1,'Mobile document must not overflow');
 if(errors.length)throw Error('Browser UI exception '+errors.join('; '));
 console.log('WORKSPACE_SAME_SESSION_UI_PASS '+JSON.stringify({newSessionOptionAbsent:true,
  currentSessionPreserved:true,noSummaryGeneration:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
   await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});
}
