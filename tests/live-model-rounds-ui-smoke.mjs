import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH||=path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json')),{chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-model-round-ui-')),analysisGate=Promise.withResolvers(),consolidationGate=Promise.withResolvers();
const backend={base:'mock://round-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
 const system=options.messages[0]?.content||'';options.onRequest?.();
 if(system.includes('pre-action Understanding Analysis module')){await analysisGate.promise;options.onUsage?.({promptTokens:510,completionTokens:24,cachedPromptTokens:50,reasoningTokens:7,providerTimingMs:{promptEvalMs:15,generationMs:8,loadMs:9,totalMs:32}});return JSON.stringify({interpretation:'Chat',goal:'Respond respectfully',context:'Conversation',uncertainty:'None',approach:'Respond',continuation:false,answerFirst:false,evidenceRequired:false,workIntent:'conversation',toolContext:'deferred'})}
 if(system.includes('Maintain the CURRENT understanding')){await consolidationGate.promise;options.onUsage?.({promptTokens:674,completionTokens:193,cachedPromptTokens:0,reasoningTokens:0,providerTimingMs:{promptEvalMs:7,generationMs:18,totalMs:25}});return JSON.stringify({summary:'A conversation.',nextSteps:[],userQuotes:[]})}
 if(options.format)return JSON.stringify({summary:'fixture',facts:[],decisions:[],nextSteps:[]});
 const n=options.messages.filter(m=>m.role==='tool').length;options.onThinking?.(n?'Actual provider thought in round two':'Actual provider thought in round one');
 options.onUsage?.({promptTokens:100,completionTokens:10,providerTimingMs:{promptEvalMs:24,generationMs:4,loadMs:1}});
 if(!n){assert.deepEqual(options.tools.map(x=>x.function.name),['nori_load_tools']);return {content:'',tool_calls:[{function:{name:'nori_load_tools',arguments:{}}}]}}
 assert.ok(options.tools.some(x=>x.function.name==='nori_use_tool'));return {content:'Final reply from provider',tool_calls:[]}
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false});
let browser;
try{
 const group=app.store.createGroup('Round UI fixture'),session=app.store.createSession(group.id,'Session','mock');app.store.addMessage(group.id,session.id,'assistant','Earlier answer',{status:'complete',thinking:'Legacy combined thinking without known rounds'});
 await listenFetchSafe(app.server);
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.on('pageerror',x=>errors.push(x.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.locator('.groupTitle').filter({hasText:'Round UI fixture'}).click();await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 await page.locator('#agentTools').check();await page.locator('#messageInput').fill('Please discuss the fixture');await page.locator('#sendBtn').click();
 await page.locator('#messages .modelRoundPhase[data-phase="understanding_analysis"]').waitFor({timeout:10000});analysisGate.resolve();
 await page.locator('#messages .modelRoundPhase[data-phase="understanding_consolidation"]').waitFor({timeout:10000});
 assert.equal(await page.locator('#messages details.modelThinking[data-round="1"] .modelThinkingText').textContent(),'Actual provider thought in round one');
 assert.equal(await page.locator('#messages details.modelThinking[data-round="2"] .modelThinkingText').textContent(),'Actual provider thought in round two');
 assert.equal(await page.locator('#messages .modelRoundPhase[data-phase="main"]').count(),2);
 assert.match(await page.locator('#messages .modelRoundPhase[data-phase="understanding_analysis"]').textContent(),/Input 510.*Output 24.*Cached.*50.*Reasoning 7/);
 assert.match(await page.locator('#messages .modelRoundPhase[data-phase="main"][data-phase-id="1"]').textContent(),/Input 100.*Output 10/);
 consolidationGate.resolve();await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('Final reply from provider')&&!document.getElementById('messageInput').disabled);
 assert.match(await page.locator('#messages .modelRoundPhase[data-phase="understanding_consolidation"]').textContent(),/Input 674.*Output 193/);
 assert.equal(await page.locator('#messages .modelRoundTimings,#messages .modelRoundUsage,#messages .modelAuxiliaryGenerations').count(),0,'only timeline boxes carry per-round details');
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Round UI fixture'}).click();await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('Final reply from provider'));
 assert.equal(await page.locator('#messages details.modelThinking[data-round="1"]').count(),1);assert.equal(await page.locator('#messages details.modelThinking[data-round="2"]').count(),1);
 assert.equal(await page.locator('#messages .modelRoundPhase').count(),4);assert.match(await page.locator('#messages .modelRoundPhase[data-phase="understanding_analysis"]').textContent(),/Input 510.*Output 24/);assert.match(await page.locator('#messages .modelRoundPhase[data-phase="understanding_consolidation"]').textContent(),/Input 674.*Output 193/);assert.equal(await page.locator('#messages .modelRoundTimings,#messages .modelRoundUsage,#messages .modelAuxiliaryGenerations').count(),0);assert.equal(await page.locator('#messages details.modelThinking:not([data-round]) .modelThinkingText').textContent(),'Legacy combined thinking without known rounds');await page.setViewportSize({width:390,height:800});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
 console.log('NORI_MODEL_ROUNDS_UI_PASS');
}finally{analysisGate.resolve();consolidationGate.resolve();await browser?.close();if(app.server.listening)await new Promise((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150})}
