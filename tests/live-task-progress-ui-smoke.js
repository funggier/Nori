import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';

const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('PROGRESS_UI_SKIPPED browser runtime not installed');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-progress-ui-'));
const model={base:'fake://',async models(){return[{id:'mock-model',name:'Mock Model'}]},
 async chat(){return 'No tools used'}};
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
 await page.locator('#groupName').fill('Task Evidence UI');
 await page.locator('#dialogSave').click();
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.locator('#newTaskGoal').fill('Verify a portable app with evidence notes');
 await page.locator('#newTaskSteps').fill('Inspect output\nWrite docs');
 await page.locator('#dialogSave').click();
 const g=app.store.listGroups().find(x=>x.name==='Task Evidence UI');
 const t=app.durable.list(g.id)[0];
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.getByRole('button',{name:/Verify a portable app with evidence notes/}).click();
 await page.getByRole('button',{name:'บันทึกสถานะพร้อมหลักฐาน'}).first().click();
 await page.locator('#taskEvidenceStatus').selectOption('verified');
 await page.locator('#taskEvidenceNote').fill('ผู้ใช้ตรวจสอบผลการทำงานจากโปรแกรมจริง เทียบกับเงื่อนไขในแผนแล้ว');
 await page.getByRole('button',{name:'ยืนยันผลและบันทึกหลักฐาน'}).click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('บันทึกผลการตรวจสอบ'),null,{timeout:12000});
 const changed=app.durable.get(g.id,t.id);
 if(changed.steps[0].status!=='verified'||changed.steps[0].verification?.kind!=='operator_attestation')
  throw Error('Browser verification failed '+JSON.stringify(changed.steps[0]));
 if(changed.steps[1].status!=='pending'||changed.progressEvents.length!==1)
  throw Error('Other steps or audit changed unexpectedly');
 if(!((await page.locator('#dialogContent').innerText()).includes('ผู้ใช้ยืนยันพร้อมหลักฐาน')))
  throw Error('Evidence label missing in Browser Task UI');
 if(errors.length)throw Error('Browser UI JS errors: '+errors.join('; '));
 console.log('TASK_PROGRESS_UI_REAL '+JSON.stringify({
   success:true,stepStatus:changed.steps[0].status,attested:true,
   auditEvents:changed.progressEvents.length,otherStep:changed.steps[1].status
 }));
}finally{
 if(context)await context.close().catch(()=>{});
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
