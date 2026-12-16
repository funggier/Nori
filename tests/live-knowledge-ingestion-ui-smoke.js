// Real browser acceptance for explicit review-before-write OngoingUnderstanding ingestion.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browserRuntime=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
if(!fs.existsSync(browserRuntime))throw Error('Browser runtime not available: '+browserRuntime);
process.env.PLAYWRIGHT_BROWSERS_PATH=browserRuntime;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-knowledge-ui-'));
const model={
 base:'mock://extraction',
 async models(){return [{id:'mock-model',name:'Mock model'}]},
 async chat({messages}){
  if(!messages[0].content.includes('Knowledge extraction'))throw Error('Unexpected model call');
  return JSON.stringify({claims:[{sourceIndex:0,subject:'Nori',predicate:'includesPlugin',object:'EpiWeave',
   verification:'verified',confidence:1},{sourceIndex:0,subject:'Nori',predicate:'includesPlugin',object:'Microwave'}]});
 }
};
const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(root,'Plugins'),webDir:path.join(root,'web'),modelBackend:model});
let context;
try{
 const group=app.store.createGroup('Knowledge UI Group');
 app.store.createSession(group.id,'Knowledge Session','mock-model');
 app.store.setPluginAccess(group.id,'EpiWeave',true,0);
 app.store.setPluginPermission(group.id,'EpiWeave','ask',app.store.getPluginAccess(group.id).revision);
 await app.memory.save(group.id,{expectedRevision:0,understanding:{
  goal:'Nori knowledge integration',requirements:[],decisions:[],current_state:'',open_questions:[],next_steps:[],
  evidence:[{claim:'Nori includes the EpiWeave plugin',source:'user-approved document',status:'reported'}]
 },changeReason:'Real browser acceptance'});
 await listenFetchSafe(app.server);
 const url='http://127.0.0.1:'+app.server.address().port;
 context=await chromium.launchPersistentContext(path.join(folder,'Profile'),{
  headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=context.pages()[0]||await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#modelSelect')?.value,null,{timeout:9000});
 await page.locator('#pluginsBtn').click();
 await page.getByRole('button',{name:'วิเคราะห์ความรู้จาก OngoingUnderstanding'}).click();
 try{await page.locator('[data-proposal-index="0"]').waitFor({timeout:10000})}catch(e){console.log('UI_DEBUG',JSON.stringify({toast:await page.locator('#toast').innerText(),modal:(await page.locator('#dialogContent').innerText()).slice(0,400),model:await page.locator('#modelSelect').inputValue(),errors}));throw e}
 const preview=await page.locator('#dialogContent').innerText();
 if(!preview.includes('Nori / includesPlugin / EpiWeave'))throw Error('Preview missing atomic claim');
 if(!preview.includes('Verification: reported'))throw Error('Model forged verification in UI');
 if(!preview.includes('คำสำคัญที่ไม่พบตรงในหลักฐานต้นทาง: microwave'))throw Error('Unsupported lexical term warning missing');
 const before=await app.epiweaveBroker.execute(group.id,(await app.epiweaveBroker.prepare(group.id,'epiweave_stats',{})).ticketId,true);
 if(before.result.structuredContent.result.counts.claims!==0)throw Error('Preview wrote to global knowledge');
 await page.locator('[data-proposal-index="0"]').check();
 await page.locator('#epiweaveReviewGlobalConsent').check();
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('EpiWeave บันทึก'),null,{timeout:9000});
 const lifecycle=await app.memory.lifecycleView(group.id);
 if(lifecycle.unresolved.length||!lifecycle.recent.some(effect=>effect.toolName==='epiweave_ingest'&&effect.status==='succeeded'))
  throw Error('Approved import is missing a settled Understanding receipt');
 const other=app.store.createGroup('Knowledge Shared Group');
 app.store.setPluginAccess(other.id,'EpiWeave',true,0);
 const after=await app.epiweaveBroker.execute(other.id,(await app.epiweaveBroker.prepare(other.id,'epiweave_search',{query:'Nori'})).ticketId,true);
 const claims=after.result.structuredContent.result;
 if(claims.length!==1||claims[0].verification!=='reported')throw Error('Approved claim missing from shared DB');
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({viewport:innerWidth,docWidth:document.documentElement.scrollWidth}));
 if(mobile.docWidth>mobile.viewport+1)throw Error('Mobile UI overflow: '+JSON.stringify(mobile));
 await page.setViewportSize({width:1100,height:800});
 app.store.setPluginPermission(group.id,'EpiWeave','allow',app.store.getPluginAccess(group.id).revision,true);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#modelSelect')?.value,null,{timeout:9000});
 await page.locator('#pluginsBtn').click();
 let dialogs=0;
 page.on('dialog',()=>{dialogs++;});
 await page.getByRole('button',{name:'ให้ Nori อัปเดตความรู้จาก OngoingUnderstanding'}).click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('EpiWeave บันทึก'),null,{timeout:9000});
 const automatic=await app.epiweaveBroker.execute(other.id,
   (await app.epiweaveBroker.prepare(other.id,'epiweave_search',{query:'Nori'})).ticketId,true);
 if(!automatic.result.structuredContent.result.some(claim=>claim.predicate==='reports'&&claim.verification==='reported'))
  throw Error('Automatic import did not store the reported source');
 if(dialogs||await page.locator('[data-proposal-index]').count())throw Error('Allow All opened a review step');
 if(errors.length)throw Error('Browser errors: '+errors.join('; '));
 console.log('KNOWLEDGE_IMPORT_UI_REAL '+JSON.stringify({success:true,previewOnly:true,reviewed:true,modelVerificationDowngraded:true,automatic:true,globalRead:true,claims:claims.length}));
}finally{
 if(context)await context.close().catch(()=>{});
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.epiweaveBroker.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:150});
}