// Real Chromium acceptance: persisted Plugin modes and permissions, Session inheritance and Group isolation.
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
 webDir:path.join(root,'web'),modelBackend:backend,enableAutomaticMemory:false,
 toolAdapter:{
  listLocalComputerTools:async()=>[{name:'test_read',description:'Read test data',inputSchema:{type:'object'}}],
  invokeLocalComputer:async()=>({isError:false,content:[{type:'text',text:'ok'}]}),
  closeLocalComputer:async()=>{}
 }});
const modePlugins=['LocalComputer','WebAccess'];
let browser;
try{
 const a=app.store.createGroup('Group Alpha','A goals');
 const sa=app.store.createSession(a.id,'Alpha Session 1','mock');
 app.store.createSession(a.id,'Alpha Session 2','mock');
 const b=app.store.createGroup('Group Beta','B goals');
 app.store.createSession(b.id,'Beta Session','mock');
 // Reproduce a saved Allow permission on a Plugin that was never enabled.
 for(const pluginId of modePlugins){
  const revision=app.store.getPluginAccess(a.id).revision;
  app.store.setPluginPermission(a.id,pluginId,'allow',revision,true);
 }
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 browser=await chromium.launchPersistentContext(path.join(folder,'Profile'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 let acceptConfirmation=true;
 page.on('dialog',dialog=>acceptConfirmation?dialog.accept():dialog.dismiss());
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:12000});
 await page.locator('.groupTitle').filter({hasText:'Group Alpha'}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbGroup')?.textContent.includes('Group Alpha'),null,{timeout:7000});
 await page.locator('#pluginsBtn').click();
 await page.waitForFunction(()=>!!document.getElementById('groupPermission-LocalComputer'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/ทุก Session/);
 assert.match(await page.locator('#dialogContent').innerText(),/Group Alpha/);
 const groupUrl='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+a.id;
 const readAccess=async()=>(await (await fetch(groupUrl+'/plugin-access')).json()).access;
 const changeMode=async(pluginId,mode,status=200)=>{
  const select=page.locator('#groupPermission-'+pluginId);
  const response=page.waitForResponse(r=>r.url()===groupUrl+'/plugins/'+pluginId+'/mode'&&r.request().method()==='PUT');
  await select.selectOption(mode);
  assert.equal((await response).status(),status);
  // Wait for the UI to finish applying the server response.
  await page.waitForFunction(id=>!document.getElementById('groupPermission-'+id)?.disabled,pluginId);
 };
 acceptConfirmation=false;
 await page.locator('#groupPermission-LocalComputer').selectOption('allow');
 await page.waitForFunction(()=>document.getElementById('groupPermission-LocalComputer')?.value==='off');
 assert.equal((await readAccess()).revision,2);
 acceptConfirmation=true;
 for(const pluginId of modePlugins){
  const select=page.locator('#groupPermission-'+pluginId);
  const before=await readAccess();
  const modeUrl=groupUrl+'/plugins/'+pluginId+'/mode';
  assert.equal(await select.inputValue(),'off');
  assert.equal(before.permissions[pluginId],'allow');
  assert.equal(before.enabled[pluginId]===true,false);
  const unconfirmed=await fetch(modeUrl,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
   mode:'allow',expectedRevision:before.revision
  })});
  assert.equal(unconfirmed.status,403);
  assert.deepEqual(await readAccess(),before);
  // A concurrent edit must leave the control showing the server's current mode.
  app.store.setPluginMode(a.id,pluginId,'off',before.revision);
  await changeMode(pluginId,'allow',409);
  assert.equal(await select.inputValue(),'off');
  const revision=(await readAccess()).revision;
  await changeMode(pluginId,'allow');
  const enabled=await readAccess();
  assert.equal(enabled.revision,revision+1);
  assert.equal(enabled.enabled[pluginId],true);
  assert.equal(enabled.permissions[pluginId],'allow');
  assert.equal(app.store.getPluginAccess(b.id).enabled[pluginId]===true,false);
  assert.equal(app.store.getPluginAccess(b.id).permissions[pluginId],undefined);

  const [broker,tool,args]=pluginId==='LocalComputer'
   ? [app.tools,'test_read',{}]
   : [app.webTools,'web_browser_open',{url:'https://example.com/'}];
  assert.equal((await broker.prepare(a.id,tool,args)).requiresConfirmation,false);
  await changeMode(pluginId,'off');
  assert.equal((await readAccess()).enabled[pluginId],false);
  await assert.rejects(()=>broker.prepare(a.id,tool,args),e=>e.status===403);
  await changeMode(pluginId,'ask');
  const asks=await readAccess();
  assert.equal(asks.enabled[pluginId],true);
  assert.equal(asks.permissions[pluginId],'ask');
  assert.equal((await broker.prepare(a.id,tool,args)).requiresConfirmation,true);
  await changeMode(pluginId,'allow');
 }
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Group Alpha'}).click();
 await page.locator('#pluginsBtn').click();
 for(const pluginId of modePlugins)
  assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),'allow');

 const remaining=['CreativeApps','EpiWeave','OngoingUnderstanding'];
 for(const pluginId of remaining){
   const select=page.locator('#groupPermission-'+pluginId);
   await select.waitFor();
   if(await select.inputValue()==='allow')continue;
   const saved=page.waitForResponse(r=>r.url()===groupUrl+'/plugins/'+pluginId+'/permission'&&r.request().method()==='PUT');
   await select.selectOption('allow');
   assert.equal((await saved).status(),200);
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
   document.querySelector('#groupPermission-LocalComputer')?.value==='off',null,{timeout:8000});
 for(const pluginId of modePlugins)
   assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),'off',pluginId+' must remain off in another Group');
 for(const pluginId of remaining){
   const expected=app.store.getPluginAccess(b.id).permissions[pluginId]||'ask';
   assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),expected);
 }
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
  persistedModes:modePlugins,legacyOff:true,cancelSafe:true,revisionConflict:true,reloadPersists:true,
  brokerFollowsMode:true,groupIsolation:true,sameGroupSessions:2,rolloverInherits:true,
  allSessionScope:true,groupDetailsEntry:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.autoRollover.close();
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[key]?.close?.();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:90});
}