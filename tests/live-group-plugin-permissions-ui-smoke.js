// Real Chromium acceptance: Group permissions, two current Sessions and Group isolation.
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
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-plugins-ui-'));
const backend={base:'mock://plugins-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async()=>''};
const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:backend,enableAutomaticMemory:false});
let browser;
try{
 const a=app.store.createGroup('Group Alpha','A goals');
 const sa=app.store.createSession(a.id,'Alpha Session 1','mock');
 app.store.createSession(a.id,'Alpha Session 2','mock');
 const b=app.store.createGroup('Group Beta','B goals');
 app.store.createSession(b.id,'Beta Session','mock');
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 browser=await chromium.launchPersistentContext(path.join(folder,'Profile'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:12000});
 await page.locator('.groupTitle').filter({hasText:'Group Alpha'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbGroup')?.textContent.includes('Group Alpha'),null,{timeout:7000});
 await page.locator('#pluginsBtn').click();
 await page.waitForFunction(()=>!!document.getElementById('groupPermission-LocalComputer'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/ทุก Session/);
 assert.match(await page.locator('#dialogContent').innerText(),/Group Alpha/);
 await page.locator('#groupPermission-LocalComputer').selectOption('allow');
 await page.waitForFunction(()=>document.querySelector('#groupPermission-LocalComputer')?.value==='allow',null,{timeout:8000});
 assert.equal(app.store.getPluginAccess(a.id).permissions.LocalComputer,'allow');
 assert.equal(app.store.getPluginAccess(b.id).permissions.LocalComputer,undefined);
 const remaining=['CreativeApps','WebAccess','EpiWeave','OngoingUnderstanding'];
 for(const pluginId of remaining){
   await page.waitForFunction(id=>!!document.getElementById('groupPermission-'+id),pluginId,{timeout:8000});
   await page.locator('#groupPermission-'+pluginId).selectOption('allow');
   await page.waitForFunction(id=>document.getElementById('groupPermission-'+id)?.value==='allow',pluginId,{timeout:8000});
   assert.equal(app.store.getPluginAccess(a.id).permissions[pluginId],'allow',pluginId);
 }
 assert.equal(Object.keys(app.store.getPluginAccess(a.id).permissions).length,5);
 await page.locator('#dialogClose').click();
 await page.getByRole('button',{name:'ประวัติ Session ของ Group Alpha'}).click();
 await page.locator('.sessionItem').filter({hasText:'Alpha Session 2'}).click();
 await page.locator('#pluginsBtn').click();
 assert.equal(await page.locator('#groupPermission-LocalComputer').inputValue(),'allow');
 await page.locator('#dialogClose').click();
 await page.locator('.groupTitle').filter({hasText:'Group Beta'}).click();
 await page.waitForFunction(()=>document.getElementById('crumbGroup')?.textContent.includes('Group Beta'),null,{timeout:7000});
 await page.locator('#pluginsBtn').click();
 await page.waitForFunction(()=>document.querySelector('#dialogContent')?.textContent.includes('Group Beta')&&
   document.querySelector('#groupPermission-LocalComputer')?.value==='ask',null,{timeout:8000});
 for(const pluginId of ['LocalComputer',...remaining])
   assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),'ask',pluginId+' must not inherit another Group Allow');
 await page.locator('#dialogClose').click();
 await page.locator('.groupTitle').filter({hasText:'Group Alpha'}).click();
 await page.locator('#workspaceMenu').click();
 await page.locator('#groupDetails').click();
 await page.getByRole('button',{name:'Plugin Permissions · SessionGroup'}).click();
 await page.waitForFunction(()=>document.querySelector('#dialogTitle')?.textContent==='SessionGroup Plugins & Permissions',null,{timeout:8000});
 assert.equal(await page.locator('#groupPermission-LocalComputer').inputValue(),'allow');
 const successor=app.store.createHandoffSession(a.id,sa.id,{
  title:'Alpha Continued',summary:'Operator-provided source summary that is long enough for the new Session'});
 assert.ok(successor.id);
 assert.equal(app.store.getPluginAccess(a.id).permissions.LocalComputer,'allow');
 await page.setViewportSize({width:390,height:800});
 const bounds=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));
 assert.ok(bounds.width<=bounds.viewport+1,'Mobile should not overflow '+JSON.stringify(bounds));
 assert.deepEqual(errors,[]);
 console.log('GROUP_PLUGIN_PERMISSIONS_UI_PASS '+JSON.stringify({
  groupA:'allow-all-five',groupB:'ask-all-five',sameGroupSessions:2,
  rolloverInherits:true,allSessionScope:true,groupDetailsEntry:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.autoRollover.close();
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[key]?.close?.();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:90});
}