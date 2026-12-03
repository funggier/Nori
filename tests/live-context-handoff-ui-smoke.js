import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';
const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('CONTEXT_HANDOFF_UI_SKIPPED browser runtime not installed');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-context-handoff-ui-'));
const model={base:'fake://',async models(){return[{id:'mock-model',name:'Mock Model'}]},
  async chat(input){input.onUsage?.({promptTokens:333,completionTokens:9});return 'Handoff context accepted'}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:model});
let context;
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port;
 context=await chromium.launchPersistentContext(path.join(dir,'BrowserProfile'),{
   headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=context.pages()[0]||await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.locator('#addGroup').click();
 await page.locator('#groupName').fill('Safe Handoff UI');
 await page.locator('#dialogSave').click();
 const gid=app.store.listGroups().find(x=>x.name==='Safe Handoff UI').id;
 app.store.createSession(gid,'Original','mock-model');
 await page.reload({waitUntil:'domcontentloaded'});
 const prior=app.store.listSessions(gid);
 const source=prior[0];
 await page.locator('#workspaceMenu').click();
 await page.locator('#contextBudget').click();
 await page.locator('#contextWindowInput').fill('8192');
 await page.locator('#dialogSave').click();
 await page.locator('#dialog').waitFor({state:'hidden'});
 if(app.store.getSession(gid,source.id).contextWindow!==8192)throw Error('Context budget not stored');
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.locator('#newTaskGoal').fill('Transfer task with evidence safely');
 await page.locator('#newTaskSteps').fill('Inspect source\nCheck outputs');
 await page.locator('#dialogSave').click();
 const t=app.durable.list(gid)[0];
 await page.locator('#workspaceMenu').click();
 await page.locator('#handoffSession').click();
 await page.locator('#handoffSummary').fill('User confirmed goal and scope for next session');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent.includes('ต่อจาก'),null,{timeout:10000});
 const sessions=app.store.listSessions(gid);
 if(sessions.length!==prior.length+1)throw Error('Handoff must create exactly one new Session: '+JSON.stringify({before:prior.length,sessions:sessions.map(s=>({id:s.id,title:s.title})),toast:await page.locator('#toast').innerText(),crumb:await page.locator('#crumbSession').innerText()}));
 const target=sessions.find(s=>s.handoff?.taskId===t.id&&!prior.some(p=>p.id===s.id));
 if(!target||target.handoff?.taskId!==t.id)throw Error('Linked Task missing');
 if(app.store.messages(gid,target.id).length)throw Error('Prior messages leaked into new Session');
 if(app.durable.get(gid,t.id).actions.length)throw Error('Handoff replayed Tool actions');
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('What is the task goal?');
 await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#messageInput')&&!document.querySelector('#stopBtn:not(.hidden)'),null,{timeout:15000});
 const final=app.store.getSession(gid,target.id);
 if(final.lastUsage?.promptTokens!==333)throw Error('Actual provider tokens not persisted after new Session chat');
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({viewport:innerWidth,docWidth:document.documentElement.scrollWidth,
   actionsClient:document.querySelector('#topbar .topActions').clientWidth,
   actionsScroll:document.querySelector('#topbar .topActions').scrollWidth}));
 if(mobile.docWidth>mobile.viewport+1)throw Error('Mobile UI horizontal document overflow '+JSON.stringify(mobile));
 if(errors.length)throw Error('Browser JavaScript errors: '+errors.join('; '));
 console.log('CONTEXT_HANDOFF_UI_REAL '+JSON.stringify({success:true,contextWindow:final.contextWindow,
   sessionCount:sessions.length,linkedTask:t.id,priorMessagesCopied:0,
   actionsReplayed:0,ollamaReportedPromptTokens:final.lastUsage.promptTokens}));
}finally{
 if(context)await context.close().catch(()=>{});
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}