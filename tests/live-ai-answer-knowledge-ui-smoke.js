// Real Chromium acceptance of operator-reviewed current Session Chat Context import.
// Runs on isolated temporary Nori Data, never on the active user's installation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browserDir=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
if(!fs.existsSync(browserDir))throw Error('Chromium runtime unavailable: '+browserDir);
process.env.PLAYWRIGHT_BROWSERS_PATH=browserDir;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ai-answer-knowledge-ui-'));
const model={
 base:'mock://reviewed-context',
 async models(){return [{id:'mock-model',name:'Mock model'}]},
 async chat({messages}){
  if(!messages[0].content.includes('Knowledge extraction'))throw Error('Unexpected model prompt');
  if(JSON.stringify(messages).includes('Assistant hallucinated product feature'))
    throw Error('Assistant statement leaked into untrusted source extraction');
  return JSON.stringify({claims:[{sourceIndex:0,subject:'Nori',predicate:'offers',object:'Session Context Knowledge',verification:'verified',confidence:1}]});
 }
};
const app=createApp({dataDir:path.join(temp,'Data'),pluginDir:path.join(root,'Plugins'),webDir:path.join(root,'web'),modelBackend:model});
let browser;
try{
 const group=app.store.createGroup('Context Knowledge Review');
 const session=app.store.createSession(group.id,'Source Chat','mock-model');
 const message=app.store.addMessage(group.id,session.id,'user','Nori offers Session Context Knowledge for approved knowledge import',{status:'complete'});
 const aiAnswer=app.store.addMessage(group.id,session.id,'assistant','Nori offers Session Context Knowledge. Read https://example.org/ai-answer',{status:'complete',provider:'ollama',model:'qwen3.5:0.8b'});
 app.store.setPluginAccess(group.id,'EpiWeave',true,0);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const host='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'ChromeProfile'),{
  headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=browser.pages()[0]||await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.goto(host,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#modelSelect')?.value,null,{timeout:10000});
 await page.locator('#pluginsBtn').click();
 await page.getByText('ประเภทข้อความที่ให้นำมาวิเคราะห์').locator('select').selectOption('assistant');
 await page.getByRole('button',{name:'วิเคราะห์ข้อความจาก Session ปัจจุบัน'}).click();
 await page.locator('[data-proposal-index="0"]').waitFor({timeout:12000});
 const content=await page.locator('#dialogContent').innerText();
 if(!content.includes('ข้อมูลจาก Session ที่เลือก'))throw Error('Context source not displayed');
 if(!content.includes('ประเภท assistant'))throw Error('Assistant selection not used');
 if(!content.includes(aiAnswer.content))throw Error('Assistant reply missing from review');
 if(!content.includes('qwen3.5:0.8b')||!content.includes('ollama'))throw Error('Model or provider metadata missing');
 if(!content.includes('https://example.org/ai-answer'))throw Error('Unverified citation URL missing');
 if(!content.includes('คำตอบ AI (ยังไม่ได้พิสูจน์)'))throw Error('AI provenance label missing');
 if(!content.includes('เวลาส่งข้อความ:')||!content.includes(aiAnswer.id.slice(0,8)))throw Error('Message timestamp/ID missing from reviewed preview');
 if(!content.includes('Verification: reported'))throw Error('Model-supplied verified incorrectly trusted');
 const stats=await app.epiweaveBroker.execute(group.id,(await app.epiweaveBroker.prepare(group.id,'epiweave_stats',{})).ticketId,true);
 if(stats.result.structuredContent.result.counts.claims!==0)throw Error('Preview must not write knowledge');
 await page.locator('[data-proposal-index="0"]').check();
 await page.locator('#epiweaveReviewGlobalConsent').check();
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('EpiWeave บันทึก'),null,{timeout:10000});
 const other=app.store.createGroup('Cross Group');
 app.store.setPluginAccess(other.id,'EpiWeave',true,0);
 const found=await app.epiweaveBroker.execute(other.id,
  (await app.epiweaveBroker.prepare(other.id,'epiweave_search',{query:'Nori'})).ticketId,true);
 const claims=found.result.structuredContent.result;
 if(claims.length!==1||claims[0].sourceSession!==session.id||claims[0].sourceKind!=='agent_synthesis')throw Error('Persisted provenance invalid');
 await page.setViewportSize({width:390,height:800});
 const width=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));
 if(width.document>width.viewport+1)throw Error('Mobile view has horizontal overflow');
 if(errors.length)throw Error('JavaScript page errors: '+errors.join('; '));
 console.log('AI_ANSWER_KNOWLEDGE_UI_REAL '+JSON.stringify({
  passed:true,previewReadOnly:true,explicitGlobalConsent:true,assistantOptIn:true,
  sessionProvenance:true,readFromAnotherGroup:true,mobileViewport:true
 }));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}