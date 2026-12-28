// Real Chromium smoke for the visible Session Context status.
// Uses isolated in-memory-like data folder and fake Ollama usage receipts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';

const project=path.resolve('..','Nori');
const localRuntime=path.resolve('Runtime','Browsers');
const installed=fs.existsSync(localRuntime)?localRuntime:path.join(project,'Runtime','Browsers');
if(!fs.existsSync(installed)){console.log('SESSION_CONTEXT_UI_SKIPPED no Chromium runtime');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=installed;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'nori-session-context-ui-'));
const model={
 base:'fake://',
 async models(){return[{id:'mock',name:'Mock model'},{id:'alternate',name:'Alternate model'}]},
 async activeContextWindow(name){return name==='mock'?24576:null},
 async chat(args){if(args.format?.properties?.interpretation)return JSON.stringify({interpretation:'Update the context status',goal:'Report current context',context:'Fixture',uncertainty:'None',approach:'Answer only',continuation:false,answerFirst:false,evidenceRequired:false,workIntent:'conversation',toolContext:'deferred'});if(args.format)return JSON.stringify({summary:'Context status updated',nextSteps:[],userQuotes:[]});args.onUsage?.({promptTokens:15000,completionTokens:12});return 'Context status updated'}
};
const app=createApp({dataDir:path.join(home,'Data'),modelBackend:model,enableAutomaticMemory:false});
let browser;
try{
 const group=app.store.createGroup('Status UI Group');
 const empty=app.store.createSession(group.id,'Empty session','mock');
 const used=app.store.createSession(group.id,'Used session','mock');
 app.store.recordContextUsage(group.id,used.id,{model:'mock',promptTokens:12000,completionTokens:100});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launchPersistentContext(path.join(home,'BrowserProfile'),{
  headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=browser.pages()[0]||await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.locator('#contextUsage:not(.hidden)').waitFor({timeout:11000});
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent.includes('12,000 / 24,576'),null,{timeout:11000});
 let text=await page.locator('#contextUsageText').innerText();
 if(!text.includes('48.8%'))throw Error('Native usage percentage mismatch: '+text);
 const title=await page.locator('#contextUsage').getAttribute('title');
 if(!title.includes('ขนาดที่ Ollama โหลดจริง'))throw Error('Runtime window source not described: '+title);
 await page.locator('#contextUsage').click();
 await page.waitForFunction(()=>document.getElementById('dialog').open&&document.getElementById('dialogTitle').textContent.startsWith('Context '),null,{timeout:5000});
 if(!(await page.locator('#dialogTitle').innerText()).includes('Used session')||!await page.locator('#contextRenewalPercentInput').isVisible())throw Error('Context status must open the current Session Context settings');
 await page.locator('#dialogClose').click();

 // Sidebar Session history is expandable; selection must clear the stale bar.
 const groupRow=page.locator('.groupRow');
 await groupRow.locator('.sessionDisclosure').click();
 await page.locator('.sessionItem').filter({hasText:'Empty session'}).click();
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent==='Context —',null,{timeout:11000});
 await page.locator('.sessionItem').filter({hasText:'Used session'}).click();
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent.includes('12,000 / 24,576'),null,{timeout:11000});

 // A new Chat reads the same Core-persisted native receipt, no local counter.
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('Update Context token usage');
 await page.locator('#sendBtn').click();
 const contextUrl='/api/groups/'+group.id+'/sessions/'+used.id+'/context';
 await page.waitForFunction(async url=>{const report=await fetch(url).then(r=>r.json()),usage=report.liveUsage??report.nativeUsage;if(usage?.estimated||usage?.promptTokens!==15000)return false;const tokens=usage.contextTokens??usage.promptTokens;const expected=tokens.toLocaleString('en-US')+' / 24,576';return document.querySelector('#contextUsageText')?.textContent.includes(expected);},contextUrl,{timeout:16000,polling:150});
 text=await page.locator('#contextUsageText').innerText();
 const report=await (await fetch('http://127.0.0.1:'+app.server.address().port+contextUrl)).json(),usage=report.liveUsage??report.nativeUsage,tokens=usage.contextTokens??usage.promptTokens;
 if(!text.includes((tokens/24576*100).toFixed(1)+'%'))throw Error('Native Context did not refresh after Chat: '+text);
 if(app.store.getSession(group.id,used.id).lastUsage.promptTokens!==15000)throw Error('Displayed usage differs from native Core record');

 // Different model invalidates the previous model's last native prompt count.
 await page.locator('#modelSelect').selectOption('alternate');
 await page.waitForFunction(()=>document.querySelector('#contextUsageText')?.textContent==='Context —',null,{timeout:10000});
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({
  viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
  actionsWidth:document.querySelector('#topbar .topActions').scrollWidth,
  actionsClient:document.querySelector('#topbar .topActions').clientWidth
 }));
 if(mobile.scrollWidth>mobile.viewport+1||mobile.actionsWidth>mobile.actionsClient+1)
  throw Error('Mobile top bar overflow: '+JSON.stringify(mobile));
 if(errors.length)throw Error('Browser JS errors: '+errors.join('; '));
 console.log('SESSION_CONTEXT_UI_PASS '+JSON.stringify({
  usedBefore:'12,000 / 24,576 48.8%',
  emptySession:'Context —',afterChat:text,
  switchedModel:'Context —',browserErrors:errors.length,mobile
 }));
}finally{
 await browser?.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const name of ['tools','creativeTools','webTools','autoRollover','groupContinuity','memory','autoMemory'])
  await app[name]?.close?.();
 app.processObserver?.close?.();
 fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
