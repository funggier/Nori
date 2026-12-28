import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-ui-'));
const gate=Promise.withResolvers();let hold=true;
const backend={base:'mock://understanding-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
 const system=options.messages[0]?.content||'';
 if(system.includes('pre-action Understanding Analysis module')){
  const ctx=JSON.parse(options.messages[1].content);
  return JSON.stringify({interpretation:'เข้าใจ '+ctx.newestMessage,goal:'ทดสอบหน้าต่าง',context:'กลุ่มปัจจุบัน',uncertainty:'ไม่มี',approach:'ตอบตามความเข้าใจ',continuation:false});
 }
 if(system.includes('Maintain the CURRENT understanding')){
  if(hold)await gate.promise;
  const ctx=JSON.parse(options.messages[1].content);
  return JSON.stringify({summary:'ความเข้าใจล่าสุด '+ctx.recent.at(-1).userReported+' ใช้โครงสร้างเดียวกัน',nextSteps:['ตรวจสอบข้อมูล'],userQuotes:[]});
 }
 if(options.format)return JSON.stringify({summary:'fixture',facts:[],decisions:[],nextSteps:[]});
 if(options.returnMessage)return {content:'คำตอบจากโมเดล',tool_calls:[]};
 options.onToken?.('คำตอบจากโมเดล');return 'คำตอบจากโมเดล';
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false});
let browser;
try{
 const a=app.store.createGroup('A Understanding'),s=app.store.createSession(a.id,'Session one','mock');
 const b=app.store.createGroup('B Isolated');app.store.createSession(b.id,'Other','mock');
 await listenFetchSafe(app.server);
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.setViewportSize({width:1500,height:900});
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:15000});
 await page.locator('.groupTitle').filter({hasText:'A Understanding'}).click();
 await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 await page.locator('#understandingToggle').click();await page.getByRole('button',{name:'Live Understanding',exact:true}).click();
 assert.equal(await page.locator('#understandingSidebar').isVisible(),true);
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('รอบแรก');
 await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#currentAnalysis').textContent.includes('กำลังปรับความเข้าใจ'),null,{timeout:15000});
 assert.match(await page.locator('#currentAnalysis').innerText(),/เข้าใจ รอบแรก/);
 assert.doesNotMatch(await page.locator('#messages').innerText(),/คำตอบจากโมเดล/);
 hold=false;gate.resolve();
 await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('คำตอบจากโมเดล')&&document.querySelector('#understandingCore').textContent.includes('Revision 1'),null,{timeout:15000});
 await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 await page.locator('#messageInput').fill('รอบสอง');await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('#understandingCore').textContent.includes('Revision 2')&&!document.getElementById('messageInput').disabled,null,{timeout:15000});
 await page.locator('#previousAnalysis summary').click();
 assert.match(await page.locator('#previousAnalysisContent').innerText(),/เข้าใจ รอบแรก/);
 await page.locator('#understandingHistory').click();
 await page.waitForFunction(()=>document.getElementById('dialog').open&&document.querySelector('#dialogContent').textContent.includes('2 revisions'));
 assert.match(await page.locator('#dialogContent').innerText(),/Verified/);
 await page.getByRole('button',{name:'‹ Live Understanding',exact:true}).click();
 await page.locator('.groupTitle').filter({hasText:'B Isolated'}).click();
 await page.locator('#understandingToggle').click();await page.getByRole('button',{name:'Live Understanding',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#understandingCore').textContent.includes('Revision 0'));
 assert.doesNotMatch(await page.locator('#currentAnalysis').innerText(),/รอบแรก|รอบสอง/);
 await page.setViewportSize({width:430,height:800});
 await page.locator('#dialogClose').click();
 assert.equal(await page.locator('#understandingSidebar').isVisible(),false);
 await page.locator('#understandingToggle').click();await page.getByRole('button',{name:'Live Understanding',exact:true}).click();
 assert.equal(await page.locator('#understandingSidebar').isVisible(),true);
 assert.deepEqual(errors,[]);
 console.log('UNDERSTANDING_UI_PASS',JSON.stringify({analysisBeforeAnswer:true,previous:true,history:true,isolated:true,mobile:true}));
}finally{
 gate.resolve();await browser?.close();
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
