import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';

const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('DURABLE_UI_SKIPPED browser runtime not installed');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-durable-ui-'));
const model={base:'fake://',async models(){return[{id:'fake-model',name:'Fake Model'}]},
  async chat(){return 'ได้รับ Task และบันทึกข้อมูลอย่างถูกต้อง'}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:model});
let context;
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const addr='http://127.0.0.1:'+app.server.address().port;
 context=await chromium.launchPersistentContext(path.join(dir,'BrowserProfile'),{
   headless:true,serviceWorkers:'block',acceptDownloads:false,
   args:['--no-first-run','--disable-extensions']
 });
 const page=context.pages()[0]||await context.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(addr,{waitUntil:'domcontentloaded'});
 await page.locator('#addGroup').click();
 await page.locator('#groupName').fill('Durable UI Group');
 await page.locator('#dialogSave').click();
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.locator('#newTaskGoal').fill('Review Task UI and continue to another Session');
 await page.locator('#newTaskSteps').fill('Inspect UI\nSave checkpoint\nContinue');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#taskInChat:not(.hidden)')?.textContent?.includes('Task ·'));
 const g=app.store.listGroups().find(x=>x.name==='Durable UI Group');
 const task=app.durable.list(g.id)[0];
 if(!task)throw Error('Task not created via real Browser UI');
 if(task.status!=='planned')throw Error('Task creation must not execute Agent');
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('ทดสอบดำเนินงานต่อใน Task นี้');
 await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>{
   return [...document.querySelectorAll('#messages .message.assistant .bubble')]
     .some(el=>el.textContent?.includes('ได้รับ Task'));
 },null,{timeout:20000});
 await page.waitForFunction(()=>!document.querySelector('#workspaceMenu').disabled);
 const s=app.store.listSessions(g.id)[0];
 const after=app.durable.get(g.id,task.id);
 if(after.status!=='paused'||!after.lastAnswer)throw Error('Task-bound UI Chat not persisted');
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.getByRole('button',{name:/Review Task UI and continue/}).click();
 await page.getByRole('button',{name:'บันทึก Checkpoint และขั้นตอน'}).waitFor({state:'visible'});
 const detail=page.locator('#dialogContent');
 const summary=detail.locator('textarea').first();
 await summary.fill('Checkpoint saved in Browser UI acceptance');
 await page.getByRole('button',{name:'บันทึก Checkpoint และขั้นตอน'}).click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('บันทึก Checkpoint แล้ว'),null,{timeout:10000});
 const updated=app.durable.get(g.id,task.id);
 if(!updated.summary.includes('Checkpoint saved'))throw Error('Checkpoint was not saved by UI: '+JSON.stringify({summary:updated.summary,revision:updated.revision}));
 await page.locator('#dialogClose').click();
 const {runId}=app.durable.startTurn(g.id,task.id,s.id);
 const action=app.durable.beforeAction(g.id,task.id,runId,{
   pluginId:'WebAccess',toolName:'web_browser_click',args:{selector:'.fixture'},risk:'website-interaction'
 });
 app.durable.actionState(g.id,task.id,runId,action.id,'dispatching');
 app.durable.actionState(g.id,task.id,runId,action.id,'uncertain');
 app.durable.finishTurn(g.id,task.id,runId,{result:'error'});
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.getByRole('button',{name:/Review Task UI and continue/}).click();
 await page.getByRole('button',{name:'ตรวจสอบผลและยืนยัน',exact:true}).click();
 await page.getByRole('button',{name:'ลบรายการที่ต้องตรวจ',exact:true}).click();
 await page.getByText('นำรายการออกจากสถานะรอตรวจแล้ว',{exact:true}).waitFor();
 await detail.getByText(/web_browser_click.*เลิกรอตรวจ · ผลยังไม่ยืนยัน/).waitFor();
 if(await detail.getByRole('button',{name:'ตรวจสอบผลและยืนยัน',exact:true}).count())
   throw Error('Dismissed action still has a review button');
 const dismissed=app.durable.get(g.id,task.id);
 if(dismissed.status!=='paused'||dismissed.actions[0].id!==action.id||
   dismissed.actions[0].reconciliation?.outcome!=='dismissed')
   throw Error('Dismissal did not persist the action history and clear review');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.getByRole('button',{name:/Review Task UI and continue.*paused/}).click();
 await detail.getByText(/web_browser_click.*เลิกรอตรวจ · ผลยังไม่ยืนยัน/).waitFor();
 if(errors.length)throw Error('Browser UI script errors: '+errors.join('; '));
 console.log('DURABLE_UI_LIVE '+JSON.stringify({
   success:true,group:g.name,taskId:task.id,steps:task.actionCount,
   currentStatus:updated.status,checkpoint:updated.summary,
   originalSession:s.id,pageTitle:await page.title()
 }));
}finally{
 if(context)await context.close().catch(()=>{});
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
