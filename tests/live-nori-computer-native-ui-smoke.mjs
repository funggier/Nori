// Real bundled Chromium, both Nori UI and existing Group WebAccess tab.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {inspectGroupBrowserProfile} from '../Plugins/WebAccess/vendor/browser-profile.mjs';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

// Explicit legacy headless preview coverage; native window has a separate live gate.
process.env.NORI_WEB_BROWSER_HEADLESS='0';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(repo,'Runtime','Browsers');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
assert.equal(process.platform,'win32');assert.ok(fs.existsSync(path.join(repo,'Runtime','Execution','NoriBrowserWindow.exe')),'Native helper required');
const parent=path.dirname(repo),relocated=path.basename(repo)==='Moved Nori With Spaces'&&/^Portable Acceptance [0-9a-f]{32}$/.test(path.basename(parent));
const fixtureRoot=relocated?parent:path.join(repo,'dist');fs.mkdirSync(fixtureRoot,{recursive:true});const tmp=fs.mkdtempSync(path.join(fixtureRoot,'ncu-'));
const deepAlias=process.argv.includes('--deep-profile-alias'),dataDir=deepAlias?path.join(tmp,'x'.repeat(Math.max(10,140-tmp.length-6)),'Data'):path.join(tmp,'Data');
const aliasRecord=path.join(dataDir,'Runtime','browser-profile-drive.json');let drive;
function profile(gid){const raw=inspectGroupBrowserProfile({dataDir,groupId:gid,engine:'chromium',nativeMode:true});if(!deepAlias)return raw.directory;assert.ok(raw.pathLength>raw.budget);const record=JSON.parse(fs.readFileSync(aliasRecord,'utf8'));drive=record.drive;assert.equal(record.target,dataDir);return path.join(drive+'\\',path.relative(dataDir,raw.directory))}
const app=createApp({dataDir,pluginDir:path.join(repo,'Plugins'),webDir:path.join(repo,'web'),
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
 let frames=0,streams=0;page.on('request',r=>{if(r.url().endsWith('/computer/frame'))frames++;if(r.url().endsWith('/computer/stream'))streams++});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Computer A'}).click();
 const menu=async gid=>{const row=page.locator('[data-group-row="'+gid+'"]');if(await row.getAttribute('data-current-group')!=='true')await row.locator('.groupTitle').click();await page.waitForFunction(id=>document.querySelector('[data-group-row="'+id+'"]')?.dataset.currentGroup==='true',gid);if(await page.locator('#openSidebar').isVisible()&&await row.isVisible())await page.locator('#openSidebar').click();await page.locator('#understandingToggle').click();await page.locator('#surfaceNav').getByRole('button',{name:'NoriComputer',exact:true}).click()};
 const frameReady=async()=>page.waitForFunction(()=>{const e=document.querySelector('#noriComputerNativeCanvas'),s=document.querySelector('#noriComputerNativeSurface');return e&&s&&!s.hidden&&e.width>500&&e.height>400});
 await menu(a.id);
 await frameReady();
 if(deepAlias){assert.match(await page.locator('#noriComputerProfileStatus').innerText(),/Path too long.*Short alias in use.*Effective path/);assert.ok(fs.existsSync(path.join(profile(a.id),'Local State')));assert.ok(fs.existsSync(path.join(inspectGroupBrowserProfile({dataDir,groupId:a.id,engine:'chromium',nativeMode:true}).directory,'Local State')))}
 assert.match(await page.locator('#noriComputerState').innerText(),/Live Browser Window.*Agent/i);assert.equal(frames,0);assert.ok(streams>=1);
 await model(a.id,'click',{selector:'body'});await page.locator('#noriComputerVirtualCursor').waitFor({state:'visible'});const pos1=await page.locator('#noriComputerVirtualCursor').getAttribute('style');await model(a.id,'click',{selector:'p'});await page.waitForFunction(old=>document.querySelector('#noriComputerVirtualCursor')?.getAttribute('style')!==old,pos1);
 assert.equal(await page.locator('#dialog').getAttribute('data-surface'),'inspector');
 await page.locator('#noriComputerTake').click();
 await page.waitForFunction(()=>!document.querySelector('#noriComputerReturn').disabled);
 const denied=await app.webTools.execute(a.id,stale.ticketId,true);assert.equal(denied.success,false);assert.equal(denied.result.structuredContent.dispatched,false);
 await assert.rejects(()=>app.webTools.prepare(a.id,'web_browser_snapshot',{}),e=>e.status===409);
 await frameReady();await page.waitForFunction(()=>document.querySelector('#noriComputerNativeCanvas')?.dataset.control==='human');
 const canvas=page.locator('#noriComputerNativeCanvas');const bounds=await canvas.boundingBox();const pixels=await canvas.evaluate(e=>({width:e.width,height:e.height}));
 const clickResponse=page.waitForResponse(r=>r.url().endsWith('/computer/input')&&r.request().postDataJSON()?.action?.kind==='click');
 // Click the actual Chromium omnibox, not a simulated address control.
 await canvas.click({position:{x:Math.round(bounds.width*.38),y:Math.round(bounds.height*63/pixels.height)}});
 assert.equal((await clickResponse).status(),200);await page.waitForTimeout(250);await canvas.press('Control+a');await page.waitForTimeout(300);
 await page.locator('#noriComputerText').fill('https://example.org/');await page.locator('#noriComputerSendText').click();
 await page.waitForTimeout(500);const enter=page.waitForResponse(r=>r.url().endsWith('/computer/input')&&r.request().postDataJSON()?.action?.key==='Enter');await canvas.press('Enter');assert.equal((await enter).status(),200);
 await page.waitForFunction(()=>document.querySelector('#noriComputerCurrentUrl')?.textContent.includes('example.org'),{},{timeout:10000});
 await frameReady();
 // Locate the real native New Tab button with UIA in the exact isolated profile process.
 const pscript="$ErrorActionPreference='Stop';$rows=@(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\"|Where-Object {$_.CommandLine -and $_.CommandLine.Contains($env:NORI_TAB_PROFILE) -and $_.CommandLine -notmatch '--type='});if($rows.Count-ne 1){exit 2};$p=Get-Process -Id $rows[0].ProcessId;Add-Type -AssemblyName UIAutomationClient;Add-Type -AssemblyName UIAutomationTypes;$e=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle);$all=$e.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);foreach($v in $all){if($v.Current.Name -eq 'New Tab' -and $v.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'){$b=$v.Current.BoundingRectangle;[pscustomobject]@{pid=$p.Id;x=$b.X+$b.Width/2;y=$b.Y+$b.Height/2}|ConvertTo-Json -Compress;exit 0}};exit 3";
 const ps=spawnSync('powershell.exe',['-NoProfile','-Command',pscript],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,NORI_TAB_PROFILE:profile(a.id)}});assert.equal(ps.status,0,ps.stderr);const plus=JSON.parse(ps.stdout);const probe=spawnSync(path.join(repo,'Runtime','Execution','NoriBrowserWindow.exe'),['probe',String(plus.pid)],{encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(probe.status,0,probe.stderr);const wr=JSON.parse(probe.stdout);
 const bb=await canvas.boundingBox();const newTabClick=page.waitForResponse(r=>r.url().endsWith('/computer/input')&&r.request().postDataJSON()?.action?.kind==='click');await canvas.click({position:{x:Math.round((plus.x-wr.x)/wr.width*bb.width),y:Math.round((plus.y-wr.y)/wr.height*bb.height)}});assert.equal((await newTabClick).status(),200);
 await page.waitForFunction(()=>/about:blank|chrome:\/\//.test(document.querySelector('#noriComputerCurrentUrl')?.textContent||''),{},{timeout:12000});
 // Return to the first actual native tab via the tab strip.
 await frameReady();const firstScript=pscript.replace("$v.Current.Name -eq 'New Tab'","$v.Current.Name -like 'Example Domain*'").replace("'ControlType.Button'","'ControlType.TabItem'");
 const first=spawnSync('powershell.exe',['-NoProfile','-Command',firstScript],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,NORI_TAB_PROFILE:profile(a.id)}});assert.equal(first.status,0,first.stderr);const tabPoint=JSON.parse(first.stdout);
 const b2=await canvas.boundingBox();const firstTab=page.waitForResponse(r=>r.url().endsWith('/computer/input')&&r.request().postDataJSON()?.action?.kind==='click');await canvas.click({position:{x:Math.round((tabPoint.x-wr.x)/wr.width*b2.width),y:Math.round((tabPoint.y-wr.y)/wr.height*b2.height)}});assert.equal((await firstTab).status(),200);
 await page.waitForTimeout(500);console.log('NATIVE_TAB_SWITCH_URL',await page.locator('#noriComputerCurrentUrl').innerText());await canvas.screenshot({path:path.join(repo,'dist','native-tab-switch.png')});
 const selScript="$ErrorActionPreference='Stop';Add-Type -AssemblyName UIAutomationClient;Add-Type -AssemblyName UIAutomationTypes;$e=[Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$env:NORI_OWN_HWND);$rows=$e.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);foreach($v in $rows){if($v.Current.ControlType.ProgrammaticName -eq 'ControlType.TabItem'){try{$p=$v.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern);$b=$v.Current.BoundingRectangle;[pscustomobject]@{name=$v.Current.Name;selected=$p.Current.IsSelected;x=$b.X;y=$b.Y;w=$b.Width;h=$b.Height}|ConvertTo-Json -Compress}catch{}}}";
 const sels=spawnSync('powershell.exe',['-NoProfile','-Command',selScript],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,NORI_OWN_HWND:wr.hwnd}});console.log('NATIVE_TAB_SELECTED',sels.stdout.trim(),JSON.stringify({clicked:tabPoint,window:wr}));
 await page.waitForFunction(()=>document.querySelector('#noriComputerCurrentUrl')?.textContent.includes('example.org'),{},{timeout:12000});
 await page.locator('#dialogClose').click();
 await after(1000);const streamsAfterClose=streams;await after(1600);assert.equal(streams,streamsAfterClose,'closed inspector must stop native stream');assert.equal(frames,0,'never use viewport screenshot route in native mode');
 assert.equal((await app.webTools.computer.status(a.id)).owner,'human');assert.equal((await app.webTools.computer.status(a.id)).open,true);
 await menu(a.id);await frameReady();await page.waitForFunction(()=>!document.querySelector('#noriComputerReturn').disabled);
 await page.locator('#noriComputerReturn').click();
 await page.waitForFunction(()=>!document.querySelector('#noriComputerTake').disabled);
 const continued=await model(a.id,'snapshot',{});assert.match(continued.url,/^https:\/\/example.org/);
 await page.locator('#dialogClose').click();
 await menu(b.id);
 await page.waitForFunction(()=>document.querySelector('#noriComputerState')?.textContent.includes('Closed'));
 const profileLabel=deepAlias?'Short alias in use':'Ready';await page.waitForFunction(label=>document.querySelector('#noriComputerProfileStatus')?.textContent.includes(label),profileLabel);assert.match(await page.locator('#noriComputerProfileStatus').innerText(),deepAlias?/Path too long.*Short alias in use.*185 characters/:/Ready.*185 characters/);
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
 console.log('NORI_COMPUTER_NATIVE_REAL_UI_PASS '+JSON.stringify({actualGroupBrowser:true,nativeWindow:true,stream:true,virtualCursor:true,profilePreflight:true,shortAlias:deepAlias,viewportPolls:frames,takeover:true,operatorNavigation:true,nativeTabSwitch:true,staleRejected:true,returnSameTab:true,viewCloseDoesNotStop:true,groupIsolation:true,mobile:true}));
}finally{
 if(driver)await driver.close().catch(()=>{});
 if(app.server.listening)await new Promise((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));
 if(deepAlias&&drive){assert.equal(fs.existsSync(aliasRecord),false,'alias ownership marker must be removed');const maps=spawnSync('subst.exe',[],{encoding:'utf8',windowsHide:true});assert.equal(maps.status,0);assert.ok(!maps.stdout.toUpperCase().includes(drive+'\\:'),'owned alias must be removed');console.log('NORI_NATIVE_ALIAS_CLEANUP_PASS')}
 fs.rmSync(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
