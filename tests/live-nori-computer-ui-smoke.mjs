// Real bundled Chromium, both Nori UI and existing Group WebAccess tab.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

// Explicit legacy headless preview coverage; native window has a separate live gate.
process.env.NORI_WEB_BROWSER_HEADLESS='1';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(repo,'Runtime','Browsers');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-computer-ui-'));
const app=createApp({dataDir:path.join(tmp,'Data'),pluginDir:path.join(repo,'Plugins'),webDir:path.join(repo,'web'),
 modelBackend:{base:'mock://nori-computer',async models(){return[{id:'mock',name:'Mock'}]},async chat(){return'ok'}},
 enableAutomaticMemory:false,enableScopedSessions:true});
let driver;
const after=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const create=async(name)=>(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})}).then(r=>r.json())).group;
 const a=await create('Computer A'),b=await create('Computer B');
 for(const g of [a,b]){
  app.store.updateWorkspace(g.id,{expectedRevision:0,model:'mock',useTools:true});
  app.store.updateSession(g.id,g.rootSessionId,{model:'mock',useTools:true});
  const access=app.store.getPluginAccess(g.id);app.store.setPluginAccess(g.id,'WebAccess',true,access.revision);
  app.store.setPluginPermission(g.id,'WebAccess','allow',app.store.getPluginAccess(g.id).revision,true);
 }
 async function model(gid,name,args){const t=await app.webTools.prepare(gid,'web_browser_'+name,args);return (await app.webTools.execute(gid,t.ticketId,true)).result.structuredContent;}
 const original=await model(a.id,'open',{url:'https://example.com/'});
 assert.match(original.url,/^https:\/\/example.com/);
 const stale=await app.webTools.prepare(a.id,'web_browser_click',{selector:'a'});
 driver=await chromium.launchPersistentContext(path.join(tmp,'UIProfile'),{headless:true,viewport:{width:1366,height:768}});
 const page=driver.pages()[0]||await driver.newPage(),errors=[];
 page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
 let frames=0;page.on('request',r=>{if(r.url().endsWith('/computer/frame'))frames++});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Computer A'}).click();
 const menu=async gid=>{const row=page.locator('[data-group-row="'+gid+'"]');if(await row.getAttribute('data-current-group')!=='true')await row.locator('.groupTitle').click();await page.waitForFunction(id=>document.querySelector('[data-group-row="'+id+'"]')?.dataset.currentGroup==='true',gid);if(await page.locator('#openSidebar').isVisible()&&await row.isVisible())await page.locator('#openSidebar').click();await page.locator('#understandingToggle').click();await page.locator('#surfaceNav').getByRole('button',{name:'NoriComputer',exact:true}).click()};
 const frameReady=async()=>page.waitForFunction(()=>{const e=document.querySelector('#noriComputerFrame');return e&&!e.hidden&&e.complete&&e.naturalWidth>0});
 await menu(a.id);
 await frameReady();
 assert.match(await page.locator('#noriComputerState').innerText(),/Agent/i);
 assert.equal(await page.locator('#dialog').getAttribute('data-surface'),'inspector');
 await page.locator('#noriComputerTake').click();
 await page.waitForFunction(()=>!document.querySelector('#noriComputerReturn').disabled);
 const denied=await app.webTools.execute(a.id,stale.ticketId,true);assert.equal(denied.success,false);assert.equal(denied.result.structuredContent.dispatched,false);
 await assert.rejects(()=>app.webTools.prepare(a.id,'web_browser_snapshot',{}),e=>e.status===409);
 await page.locator('#noriComputerAddress').fill('https://example.org/');
 await page.locator('#noriComputerNavigate').click();
 await page.waitForFunction(()=>document.querySelector('#noriComputerCurrentUrl')?.textContent.includes('example.org'));
 await frameReady();
 await page.waitForFunction(()=>document.querySelector('#noriComputerFrame')?.dataset.control==='human');
 const clickResponse=page.waitForResponse(r=>r.url().endsWith('/computer/input')&&r.request().postDataJSON()?.action?.kind==='click');
 await page.locator('#noriComputerFrame').click({position:{x:60,y:50}});
 assert.equal((await clickResponse).status(),200);
 await page.locator('#noriComputerFrame').press('PageDown');
 await page.locator('#dialogClose').click();
 await after(1000);const framesAfterClose=frames;await after(1600);assert.equal(frames,framesAfterClose,'closed inspector must stop frame polling');
 assert.equal((await app.webTools.computer.status(a.id)).owner,'human');assert.equal((await app.webTools.computer.status(a.id)).open,true);
 await menu(a.id);await frameReady();await page.waitForFunction(()=>!document.querySelector('#noriComputerReturn').disabled);
 await page.locator('#noriComputerReturn').click();
 await page.waitForFunction(()=>!document.querySelector('#noriComputerTake').disabled);
 const continued=await model(a.id,'snapshot',{});assert.match(continued.url,/^https:\/\/example.org/);
 await page.locator('#dialogClose').click();
 await menu(b.id);
 await page.waitForFunction(()=>document.querySelector('#noriComputerState')?.textContent.includes('Closed'));
 assert.equal((await app.webTools.computer.status(b.id)).open,false);
 await page.locator('#noriComputerTake').click();await frameReady();
 assert.equal((await app.webTools.computer.status(b.id)).owner,'human');
 assert.equal((await app.webTools.computer.status(a.id)).owner,'agent');
 await page.locator('#noriComputerClose').click();
 await page.waitForFunction(()=>document.querySelector('#noriComputerState')?.textContent.includes('Closed'));
 assert.equal((await app.webTools.computer.status(a.id)).open,true);
 await page.locator('#dialogClose').click();
 await page.setViewportSize({width:390,height:800});await page.locator('#openSidebar').click();
 await menu(a.id);await frameReady();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);
 console.log('NORI_COMPUTER_REAL_UI_PASS '+JSON.stringify({actualGroupBrowser:true,frame:true,takeover:true,operatorNavigation:true,staleRejected:true,returnSameTab:true,viewCloseDoesNotStop:true,groupIsolation:true,mobile:true}));
}finally{
 if(driver)await driver.close().catch(()=>{});
 if(app.server.listening)await new Promise((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));
 fs.rmSync(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
