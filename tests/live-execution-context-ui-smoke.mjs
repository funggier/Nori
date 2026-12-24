import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('Runtime/Browsers');
const {chromium}=require('playwright-core');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'nori-execution-context-ui-'));
const gate=Promise.withResolvers();let started=false,activeOptions;
const model={base:'mock://context-ui',models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>32768,
 async chat(options){
 const system=options.messages[0]?.content||'';
 if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Work',goal:'Check live usage',context:'Existing context',uncertainty:'None',approach:'Respond',continuation:false});
 if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Context UI tested',nextSteps:[],userQuotes:[]});
 if(options.format)return JSON.stringify({summary:'fixture',facts:[],decisions:[],nextSteps:[]});
 activeOptions=options;started=true;options.onThinking?.('Thinking about the current context. '.repeat(100));
 await gate.promise;
 options.onUsage?.({promptTokens:10000,completionTokens:120});
 return 'Context status updated';
 }};
const app=createApp({dataDir:path.join(home,'Data'),modelBackend:model,enableAutomaticMemory:false});let browser;
try{
 const group=app.store.createGroup('Live Context');const session=app.store.createSession(group.id,'Main','mock');
 await listenFetchSafe(app.server);
 browser=await chromium.launchPersistentContext(path.join(home,'Browser'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setViewportSize({width:1500,height:900});
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.getElementById('messageInput').disabled,null,{timeout:15000});
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('Check the live context indicator');
 await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#activityNotices .agentEvent')].some(node=>node.textContent.includes('Model Tool Calling')&&node.textContent.includes('ยังไม่ทราบ')&&node.textContent.includes('ปิดสำหรับรอบนี้')),null,{timeout:15000});
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent.includes('≈')&&document.querySelector('#understandingUsageText')?.textContent.includes('≈'),null,{timeout:15000});
 assert.ok(started||await page.locator('#contextUsageText').isVisible());
 while(!started)await new Promise(r=>setTimeout(r,25));
 const during=await page.locator('#contextUsageText').innerText();
 const understanding=await page.locator('#understandingUsageText').innerText();
 assert.match(during,/≈/);assert.match(understanding,/≈/);
 const api=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id+'/sessions/'+session.id+'/context').then(r=>r.json());
 assert.equal(api.liveUsage.estimated,true);assert.ok(api.liveUsage.understandingTokens>0);
 // Reload during an active request. Polling must continue receiving updates
 // even though the original SSE connection no longer exists.
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent.includes('≈'),null,{timeout:15000});
 const beforeReloadDelta=await page.locator('#contextUsageText').innerText();
 activeOptions.onThinking?.('More live output. '.repeat(500));
 await page.waitForFunction(previous=>document.querySelector('#contextUsageText')?.textContent!==previous&&document.querySelector('#contextUsageText')?.textContent.includes('≈'),beforeReloadDelta,{timeout:5000});
 gate.resolve();
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent.includes('10,120 / 32,768'),null,{timeout:15000});
 const persisted=app.store.getSession(group.id,session.id);
 assert.equal(persisted.lastContext.contextTokens,10120);assert.equal(persisted.lastContext.estimated,false);
 assert.equal(app.store.listSessions(group.id).length,1);
 assert.deepEqual(errors,[]);
 console.log('EXECUTION_CONTEXT_UI_PASS '+JSON.stringify({during,understanding,after:await page.locator('#contextUsageText').innerText(),sessions:1}));
}finally{
 gate.resolve();await browser?.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const name of ['tools','creativeTools','webTools','autoRollover','groupContinuity','memory','autoMemory','epiweaveBroker'])await app[name]?.close?.();
 app.processObserver?.close?.();fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
