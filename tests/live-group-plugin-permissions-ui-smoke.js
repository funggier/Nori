import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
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
const pluginId='CreativeApps',toolName='creative_list_locations';
const toolCall=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const backend={base:'mock://plugins-ui',models:async()=>[{id:'mock',name:'Mock'}],
 chat:async({messages,tools})=>{
  const prompt=messages[0].content;
  const userIndex=messages.findLastIndex(message=>message.role==='user');
  const request=messages[userIndex]?.content;
  if(request==='Check the current CreativeApps mode'){
   assert.match(prompt,/Current saved SessionGroup Plugin modes: [^\n]*CreativeApps=ask/);
   assert.match(prompt,/Tool calling is off in the Chat settings/);
   assert.ok(messages.some(message=>message.content==='CreativeApps is disabled.'));
   assert.ok(!tools?.length);
   return 'CreativeApps is enabled in Ask mode.';
  }
  if(request!=='List the saved CreativeApps test locations')return '';
  assert.match(prompt,/Current saved SessionGroup Plugin modes: [^\n]*CreativeApps=allow/);
  const replies=messages.slice(userIndex+1).filter(message=>message.role==='tool')
   .map(message=>JSON.parse(message.content));
  switch(replies.length){
   case 0:return toolCall('nori_find_plugins',{query:'CreativeApps'});
   case 1:
    assert.equal(replies[0].plugins.find(plugin=>plugin.id===pluginId).enabled,true);
    return toolCall('nori_read_skill',{pluginId});
   case 2:
    assert.equal(replies[1].pluginId,pluginId);
    return toolCall('nori_find_tools',{pluginId,query:toolName});
   case 3:
    assert.ok(replies[2].tools.some(tool=>tool.name===toolName));
    return toolCall('nori_use_tool',{pluginId,name:toolName,arguments:{}});
   default:
    assert.equal(replies[3].status,'success');
    assert.deepEqual(JSON.parse(replies[3].output).structuredContent.providers,{});
    return {content:'Read saved CreativeApps locations.',tool_calls:[]};
  }
 }
};
const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:backend,enableAutomaticMemory:false,enableUnderstandingLifecycle:false,coreManagedMemory:true,
 creativeAdapter:{listCreativeAppsTools:async()=>[]},
 toolAdapter:{
  listLocalComputerTools:async()=>[{name:'test_read',description:'Read test data',inputSchema:{type:'object'}}],
  invokeLocalComputer:async()=>({isError:false,content:[{type:'text',text:'ok'}]}),
  closeLocalComputer:async()=>{}
 }});
const modePlugins=['LocalComputer','WebAccess','CreativeApps'];
let browser;
try{
 const a=app.store.createGroup('Group Alpha','A goals');
 const sa=app.store.createSession(a.id,'Alpha Session 1','mock');
 app.store.addMessage(a.id,sa.id,'assistant','CreativeApps is disabled.');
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
 const openGroupPlugins=async()=>{
  await openCurrentGroupMenu(page);
  await page.locator('#groupSettings').click();
  try{await page.getByRole('button',{name:'Plugin Settings · SessionGroup'}).click({timeout:7000});}
  catch(error){console.error('GROUP_SETTINGS_DEBUG',await page.locator('#dialogTitle').textContent(),await page.locator('#dialogContent').innerText(),errors);throw error;}
  await page.waitForFunction(()=>!!document.getElementById('groupPluginPermissionPanel'));
 };
 assert.equal(await page.locator('#globalMemory').count(),0,'Global Memory not in sidebar');
 await page.locator('#settingsBtn').click();
 await page.locator('#globalMemorySettings').click();
 await page.waitForFunction(()=>document.querySelector('#dialogTitle')?.textContent==='NoriCortex');
 await page.locator('#dialogClose').click();
 const baselineA=app.store.getPluginAccess(a.id),baselineB=app.store.getPluginAccess(b.id);
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Plugin Default',exact:true}).click();
 await page.waitForFunction(()=>!!document.getElementById('pluginDefaultsPermissionPanel'));
 assert.match(await page.locator('#dialogContent').innerText(),/สร้างใหม่เท่านั้น/);
 const templateResponse=page.waitForResponse(r=>r.url().endsWith('/api/plugins/default-access/LocalComputer')&&r.request().method()==='PUT');
 await page.locator('#defaultPermission-LocalComputer').selectOption('ask');
 assert.equal((await templateResponse).status(),200);
 await page.waitForFunction(()=>!document.getElementById('defaultPermission-LocalComputer').disabled);
 assert.deepEqual(app.store.getPluginAccess(a.id),baselineA);
 assert.deepEqual(app.store.getPluginAccess(b.id),baselineB);
 const future=app.store.createGroup('Future Group');
 assert.equal(app.store.getPluginAccess(future.id).enabled.LocalComputer,true);
 assert.equal(app.store.getPluginAccess(future.id).permissions.LocalComputer,'ask');
 await page.locator('#dialogClose').click();
 await openGroupPlugins();
 await page.waitForFunction(()=>!!document.getElementById('groupPermission-LocalComputer'),null,{timeout:8000});
 assert.match(await page.locator('#dialogContent').innerText(),/Root และ Subagent ทุกตัว/);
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
 assert.equal((await readAccess()).revision,modePlugins.length);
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

  const [broker,tool,args]={
   LocalComputer:[app.tools,'test_read',{}],
   WebAccess:[app.webTools,'web_browser_open',{url:'https://example.com/'}],
   CreativeApps:[app.creativeTools,toolName,{}]
  }[pluginId];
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
 await openGroupPlugins();
 for(const pluginId of modePlugins)
  assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),'allow');

 const remaining=['EpiWeave','OngoingUnderstanding'];
 for(const pluginId of remaining){
   assert.equal(await page.locator('#groupPermission-'+pluginId).count(),0,'Core service must not be a mutable Plugin');
   const before=await readAccess();
   const denied=await fetch(groupUrl+'/plugins/'+pluginId+'/mode',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'off',expectedRevision:before.revision})});
   assert.equal(denied.status,403);
   assert.equal(app.store.getPluginAccess(a.id).enabled[pluginId],true,pluginId);
   assert.deepEqual(await readAccess(),before);
 }
 assert.deepEqual((await readAccess()).permissions,{LocalComputer:'allow',WebAccess:'allow',CreativeApps:'allow',EpiWeave:'allow',OngoingUnderstanding:'allow',ProviderImages:'ask'});
 assert.equal(await page.locator('#groupPermission-ProviderImages').inputValue(),'ask','New provider image capability defaults to Ask');
 const otherBefore=app.store.getPluginAccess(b.id);
 await changeMode('ProviderImages','off');
 assert.equal((await readAccess()).enabled.ProviderImages,false);
 await changeMode('ProviderImages','allow');
 assert.equal((await readAccess()).permissions.ProviderImages,'allow');
 await changeMode('ProviderImages','ask');
 assert.equal((await readAccess()).permissions.ProviderImages,'ask');
 assert.deepEqual(app.store.getPluginAccess(b.id),otherBefore,'Image permission remains Group scoped');
 await changeMode('CreativeApps','ask');
 await page.locator('#dialogClose').click();
 const alphaHistory=page.getByRole('button',{name:'ประวัติ Session ของ Group Alpha'});
 await alphaHistory.click();
 await page.locator('.sessionItem').filter({hasText:'Alpha Session 1'}).click();
 const postChat=async(request,answer)=>{
   await page.locator('#messageInput').fill(request);
   await page.locator('#sendBtn').click();
   await page.getByText(answer,{exact:true}).waitFor();
   await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor();
 };
 const chatTools=page.locator('#agentTools');
 await chatTools.uncheck();
 await postChat('Check the current CreativeApps mode','CreativeApps is enabled in Ask mode.');
 await openGroupPlugins();
 await changeMode('CreativeApps','allow');
 await page.locator('#dialogClose').click();
 await chatTools.check();
 await postChat('List the saved CreativeApps test locations','Read saved CreativeApps locations.');
 const trace=app.store.messages(a.id,sa.id,20).at(-1).agentTrace;
 assert.equal(trace.find(item=>item.toolName===toolName)?.status,'success');
 if(!await page.locator('.sessionItem').filter({hasText:'Alpha Session 2'}).isVisible())await alphaHistory.click();
 await page.locator('.sessionItem').filter({hasText:'Alpha Session 2'}).click();
 await openGroupPlugins();
 assert.equal(await page.locator('#groupPermission-LocalComputer').inputValue(),'allow');
 assert.equal(await page.locator('#groupPermission-CreativeApps').inputValue(),'allow');
 await page.locator('#dialogClose').click();
 await page.locator('.groupTitle').filter({hasText:'Group Beta'}).click();
 await page.waitForFunction(()=>document.getElementById('crumbGroup')?.textContent.includes('Group Beta'),null,{timeout:7000});
 await openGroupPlugins();
 await page.waitForFunction(()=>document.querySelector('#dialogContent')?.textContent.includes('Group Beta')&&
   document.querySelector('#groupPermission-LocalComputer')?.value==='off',null,{timeout:8000});
 for(const pluginId of modePlugins)
   assert.equal(await page.locator('#groupPermission-'+pluginId).inputValue(),'off',pluginId+' must remain off in another Group');
 for(const pluginId of remaining){
   assert.equal(await page.locator('#groupPermission-'+pluginId).count(),0);
   assert.equal(app.store.getPluginAccess(b.id).enabled[pluginId],true);
 }
 await page.locator('#dialogClose').click();
 await page.locator('.groupTitle').filter({hasText:'Group Alpha'}).click();
 await openCurrentGroupMenu(page);
 await page.locator('#groupSettings').click();
 await page.getByRole('button',{name:'Plugin Settings · SessionGroup'}).click();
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
  persistedModes:modePlugins,coreMemoryAlwaysOn:remaining,legacyOff:true,cancelSafe:true,revisionConflict:true,reloadPersists:true,
  activeChatMode:true,creativeToolExecution:true,
  brokerFollowsMode:true,groupIsolation:true,sameGroupSessions:2,rolloverInherits:true,
  allSessionScope:true,groupDetailsEntry:true,templateNewGroupsOnly:true,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.autoRollover.close();
 for(const key of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[key]?.close?.();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:90});
}