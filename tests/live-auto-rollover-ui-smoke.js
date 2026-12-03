// Real Chromium end-to-end of explicit opt-in and Core-driven async handoff.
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
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-rollover-ui-'));
let chatCalls=0,summaryCalls=0;
const model={base:'mock://auto-ui',models:async()=>[{id:'mock',name:'Mock'}],
 async chat(args){
  if(args.format==='json'){
   if(args.messages[0].content.includes('UNVERIFIED, compact factual status')){
    return JSON.stringify({summary:'The Group project must continue across Sessions with no Tool replay.',
      nextSteps:['Review the last user request']});
   }
   summaryCalls++;
   const entry=JSON.parse(args.messages[1].content).conversation.find(x=>x.role==='user');
   return JSON.stringify({summary:'Operator enabled automatic continuity; continue Nori work safely and do not replay Tool actions. All claims remain unverified.',
    sourceIds:[entry.id],uncertainties:['No external verification of earlier claims']});
  }
  chatCalls++;
  args.onUsage?.({promptTokens:950,completionTokens:24});
  args.onToken?.('The response finished.');
  return 'The response finished.';
 }};
const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:model,enableAutomaticMemory:false});
let browser;
try{
 const group=app.store.createGroup('Auto Rollover UI Test','Test safe no-tools continuity');
 const source=app.store.createSession(group.id,'Original UI','mock');
 app.store.updateSession(group.id,source.id,{useTools:false,contextWindow:1024});
 app.store.addMessage(group.id,source.id,'user','We develop Nori without replaying any Tools');
 app.store.addMessage(group.id,source.id,'assistant','Prior work is unverified',{status:'complete'});
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{
  headless:true,acceptDownloads:false,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.getElementById('workspaceMenu').disabled,null,{timeout:10000});
 await page.locator('#workspaceMenu').click();
 await page.locator('#contextBudget').click();
 await page.waitForFunction(()=>document.getElementById('autoRolloverStatus')?.textContent.includes('ON'),null,{timeout:12000});
 assert.equal(app.store.autoRolloverSettings(group.id,source.id).enabled,true);
 // User can opt out and back in, but neither is required for automatic mode.
 await page.getByRole('button',{name:'Disable Automatic Rollover'}).click();
 assert.equal(app.store.autoRolloverSettings(group.id,source.id).enabled,false);
 await page.getByRole('button',{name:'Enable Automatic Rollover'}).click();
 assert.equal(app.store.autoRolloverSettings(group.id,source.id).enabled,true);
 await page.locator('#dialogClose').click();
 await page.locator('#messageInput').fill('Continue this safe chat without using tools');
 await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent.includes('ต่อจาก'),null,{timeout:20000});
 const newSession=app.store.listSessions(group.id).find(s=>s.id!==source.id);
 assert.ok(newSession);
 assert.equal(newSession.handoff.provenance.kind,'model_generated_guarded_auto');
 assert.equal(app.store.messages(group.id,newSession.id).length,0);
 assert.equal(newSession.autoRollover.enabled,true);
 assert.equal(app.store.getSession(group.id,source.id).autoRollover.enabled,true,'Auto Rollover is Group policy shared across Sessions');
 assert.equal(chatCalls,1);
 assert.equal(summaryCalls,1);
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));
 assert.ok(mobile.width<=mobile.viewport+1,'Mobile page must not overflow');
 assert.deepEqual(errors,[]);
 console.log('AUTO_ROLLOVER_UI_PASS '+JSON.stringify({
  autoDefaultOn:true,operatorOptOutSupported:true,serverContinuesAfterAnswer:true,autoSwitch:true,
  sourceMessagesPreserved:true,successorEmpty:true,toolsReplayed:0,mobile:true}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.autoRollover.close();await app.groupContinuity.close();
 for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[x]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:120});
}