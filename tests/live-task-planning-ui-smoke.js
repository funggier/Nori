import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';

const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('PLAN_UI_SKIPPED browser runtime not installed');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-plan-ui-'));
const model={base:'fake://',async models(){return[{id:'mock-planner',name:'Mock Planner'}]},
 async chat(){return JSON.stringify({
   steps:['Write functional tests','Prepare a user guide'],
   rationale:'Tests should precede release',risks:['Review permissions before filesystem changes']
 })}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:model});
let context;
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const addr='http://127.0.0.1:'+app.server.address().port;
 context=await chromium.launchPersistentContext(path.join(dir,'BrowserProfile'),{
   headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=context.pages()[0]||await context.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(addr,{waitUntil:'domcontentloaded'});
 await page.locator('#addGroup').click();
 await page.locator('#groupName').fill('AI Planner UI Group');
 await page.locator('#dialogSave').click();
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.locator('#newTaskGoal').fill('Build portable demonstration with a verified first step');
 await page.locator('#newTaskSteps').fill('Confirm scope');
 await page.locator('#dialogSave').click();
 const g=app.store.listGroups().find(x=>x.name==='AI Planner UI Group');
 const task=app.durable.list(g.id)[0];
 const first=app.durable.get(g.id,task.id);
 const adjusted=app.durable.update(g.id,task.id,{
   expectedRevision:first.revision,steps:[{title:'Confirm scope',status:'verified'}]
 });
 await page.locator('#workspaceMenu').click();
 await page.locator('#durableTasks').click();
 await page.getByRole('button',{name:/Build portable demonstration/}).click();
 await page.getByRole('button',{name:'ให้ AI เสนอขั้นตอนงาน'}).click();
 await page.locator('#proposedTaskSteps').waitFor({state:'visible'});
 const unchanged=app.durable.get(g.id,task.id);
 if(unchanged.revision!==adjusted.revision)throw Error('Preview mutated Task');
 await page.locator('#proposedTaskSteps').fill('Write functional tests\nPrepare a user guide\nPublish only after manual testing');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('บันทึกแผนที่ตรวจทานแล้ว'),null,{timeout:12000});
 const updated=app.durable.get(g.id,task.id);
 if(updated.steps.length!==4||updated.steps[0].status!=='verified'||updated.steps.slice(1).some(s=>s.status!=='pending'))
   throw Error('UI plan merge incorrect: '+JSON.stringify(updated.steps));
 if(updated.actions.length!==0)throw Error('Planner invoked tools');
 if(errors.length)throw Error('Browser UI script errors: '+errors.join('; '));
 console.log('PLAN_UI_LIVE '+JSON.stringify({success:true,steps:updated.steps.length,
   verified:updated.steps[0].status,revision:updated.revision,toolActions:updated.actions.length}));
}finally{
 if(context)await context.close().catch(()=>{});
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
