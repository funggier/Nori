// Real Chromium smoke: automatic learning visible and configurable without review.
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
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-ui-'));
const message='I prefer concise Thai answers in every project. Here, I prefer full logs.';
const backend={base:'mock://auto-browser',models:async()=>[{id:'mock',name:'Mock'}],
 async chat({format,onToken}){
  if(format)return JSON.stringify({items:[
   {scope:'global',kind:'explicit',topic:'language-preference',
    text:'User says they prefer concise Thai answers across projects',
    sourceQuote:'I prefer concise Thai answers in every project',confidence:null},
   {scope:'group',kind:'explicit',topic:'logs-detail',
    text:'User asks for full logs in this project',sourceQuote:'Here, I prefer full logs',confidence:null}
  ]});
  onToken?.('Okay');return 'Okay';
 }};
const app=createApp({dataDir:path.join(temp,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:backend});
let browser;
try{
 const g=app.store.createGroup('Auto UI'),s=app.store.createSession(g.id,'Synthetic Chat','mock');
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'profile'),{
  headless:true,acceptDownloads:false,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.getElementById('workspaceMenu').disabled,null,{timeout:12000});
 await page.locator('#globalMemory').click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('Automatic Memory: ON'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/Automatic Memory: ON/);
 assert.equal((await fetch(host+'/api/memory/auto').then(r=>r.json())).settings.enabled,true);
 await page.locator('#dialogClose').click();
 const response=await fetch(host+'/api/groups/'+g.id+'/sessions/'+s.id+'/chat',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({content:message,model:'mock',useTools:false})});
 assert.equal(response.status,200);assert.match(await response.text(),/event: done/);
 await app.autoMemory.idle();
 assert.equal(app.store.getGlobal().entries[0].status,'active');
 await page.locator('#globalMemory').click();
 await page.getByRole('button',{name:'Memory Records & Corrections'}).click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('Auto learned'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/Auto learned/);
 assert.match(await page.locator('#dialogContent').innerText(),/language-preference|concise Thai answers/);
 await page.locator('#dialogClose').click();
 await page.locator('#globalMemory').click();
 await page.getByRole('button',{name:'Pause Automatic Memory'}).click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('Automatic Memory: OFF'),null,{timeout:8000});
 assert.equal((await fetch(host+'/api/memory/auto').then(r=>r.json())).settings.enabled,false);
 await page.getByRole('button',{name:'Enable Automatic Memory'}).click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('Automatic Memory: ON'),null,{timeout:8000});
 await page.locator('#dialogClose').click();
 await page.locator('#workspaceMenu').click();
 await page.locator('#groupMemory').click();
 await page.waitForFunction(()=>document.getElementById('dialogContent').textContent.includes('Memory queue'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/Memory queue/);
 assert.match(await page.locator('#dialogContent').innerText(),/completed 1/);
 await page.setViewportSize({width:390,height:800});
 const size=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));
 assert.ok(size.width<=size.viewport+1,'Mobile horizontal overflow');
 if(errors.length)throw Error('UI errors '+errors.join('; '));
 console.log('AUTOMATIC_MEMORY_UI_PASS '+JSON.stringify({global:1,group:1,noApproval:true,toggle:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoMemory.close();
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}