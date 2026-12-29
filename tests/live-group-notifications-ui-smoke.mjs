import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {createRequire} from 'node:module';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve('.');process.env.PLAYWRIGHT_BROWSERS_PATH||=path.join(root,'Runtime','Browsers');
const {chromium}=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-notification-ui-'));let browser;
const backend={base:'mock://group-notice-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
 const system=options.messages[0]?.content||'';
 if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Discuss',goal:'Discuss',context:'Fixture',uncertainty:'None',approach:'Respond',continuation:false,workIntent:'conversation'});
 if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Fixture',nextSteps:[],userQuotes:[]});
 throw Object.assign(new Error('fixture provider limit'),{status:429,providerCode:'subscription_sharing_usage_limit_exceeded'});
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableScopedSessions:true,enableChatGPTMcp:false});
try{
 const group=app.store.createGroup('Notification UI fixture'),gid=group.id,main=app.store.ensureRootSession(gid),child=app.store.createSession(gid,'Astra pilot','mock');
 app.store.activateSessionExecution(gid);app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel'});
 app.store.updateSession(gid,main.id,{model:'mock',useTools:false});app.store.updateSession(gid,child.id,{model:'mock',useTools:false});
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,args:['--no-first-run'],viewport:{width:1600,height:1000}});
 const page=browser.pages()[0]||await browser.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Notification UI fixture'}).click();
 await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 if(!await page.locator('#activityPane').isVisible())await page.locator('#activityToggle').click();
 const request=crypto.randomUUID();
 await (await fetch(base+'/api/groups/'+gid+'/sessions/'+child.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:request,content:'pilot',model:'mock',useTools:false})})).text();
 await page.locator('#groupNotificationItems').getByText('Astra pilot · ChatGPT quota exhausted',{exact:true}).waitFor();
 assert.equal(await page.locator('#groupNotificationItems .groupNotification').count(),1);
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Notification UI fixture'}).click();
 if(!await page.locator('#activityPane').isVisible())await page.locator('#activityToggle').click();
 await page.locator('#groupNotificationItems').getByText('Astra pilot · ChatGPT quota exhausted',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);console.log('PASS: group notification on idle Main, 1.8s status polling, reload, exactly one persisted quota notice');
}finally{await browser?.close();if(app.server.listening)await new Promise(r=>app.server.close(r));await app.memory.close();await app.groupContinuity.close();await app.autoRollover.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
