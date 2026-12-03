// Real Chromium regression: load older history in cursor-stable bounded pages.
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
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-page-ui-'));
const backend={base:'mock://page-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async()=>''};
const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:backend,enableAutomaticMemory:false});
let browser;
try{
 const g=app.store.createGroup('Deep Chat'),s=app.store.createSession(g.id,'Long Chat','mock');
 for(let i=0;i<273;i++)app.store.addMessage(g.id,s.id,i%2?'assistant':'user','Earlier transcript '+i+' ไทย',{status:'complete'});
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{
  headless:true,acceptDownloads:false,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('#messages>.message').length===80,null,{timeout:12000});
 assert.equal(await page.locator('#loadOlderMessages').isVisible(),true);
 assert.match(await page.locator('#messages>.message').first().innerText(),/Earlier transcript 193/);
 await page.evaluate(()=>document.getElementById('loadOlderMessages').click());
 await page.waitForFunction(()=>document.querySelectorAll('#messages>.message').length===160,null,{timeout:9000});
 assert.match(await page.locator('#messages>.message').first().innerText(),/Earlier transcript 113/);
 const newer=app.store.addMessage(g.id,s.id,'assistant','Appended while reader remains open',{status:'complete'});
 assert.ok(newer.id);
 await page.evaluate(()=>document.getElementById('loadOlderMessages').click());
 await page.waitForFunction(()=>document.querySelectorAll('#messages>.message').length===240,null,{timeout:9000});
 assert.match(await page.locator('#messages>.message').first().innerText(),/Earlier transcript 33/);
 await page.evaluate(()=>document.getElementById('loadOlderMessages').click());
 await page.waitForFunction(()=>document.querySelectorAll('#messages>.message').length===273,null,{timeout:9000});
 assert.equal(await page.locator('#loadOlderMessages').isVisible(),false);
 assert.match(await page.locator('#messages>.message').first().innerText(),/Earlier transcript 0/);
 const all=await page.locator('#messages>.message .bubble').allInnerTexts();
 assert.equal(new Set(all).size,all.length);
 assert.equal(all.length,273,'Newer append must not cause duplicate or shift old UI pages');
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));
 assert.ok(mobile.width<=mobile.viewport+1,'Mobile page must not overflow');
 if(errors.length)throw Error('JavaScript errors: '+errors.join('; '));
 console.log('LONG_CHAT_UI_CURSOR_PAGES_PASS '+JSON.stringify({initialPage:80,total:273,
  appendedDuringPaging:true,noDuplicates:true,hasMore:false,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:7,retryDelay:120});
}
