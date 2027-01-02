import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const {chromium}=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-voice-ui-'));let settings={enabled:false,provider:'localonnx',model:'paxa-poopeyasr-50m',autoStop:true,silenceSeconds:1.5},recordings=[];
const voiceInputService={getSettings:()=>settings,updateSettings:patch=>(settings={...settings,...patch}),catalog:async()=>({providers:[{id:'localonnx',label:'LocalONNX',models:[{id:'paxa-poopeyasr-50m',label:'Paxa',available:true},{id:'missing-model',label:'Missing',available:false}]}]}),transcribe:async({wav})=>{recordings.push(wav);return{text:'Synthetic voice draft'}},close:async()=>{}};
const backend={base:'mock://voice',models:async()=>[{id:'talk',name:'talk'}]};
const app=createApp({dataDir:temp,voiceInputService,modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false});let browser;
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Voice UI'})})).json();app.store.updateSession(group.id,group.rootSessionId,{model:'talk'});
 browser=await chromium.launchPersistentContext(path.join(temp,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const page=browser.pages()[0]||await browser.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Voice UI'}).click();await page.waitForFunction(()=>!document.querySelector('#messageInput').disabled);
 assert.equal(await page.locator('#voiceInputBtn').isVisible(),false);
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Voice Input',exact:true}).click();
 await page.locator('#voiceInputModel').waitFor();assert.deepEqual(await page.locator('#voiceInputModel option').evaluateAll(opts=>opts.map(o=>o.value)),['paxa-poopeyasr-50m']);assert.equal(await page.locator('#voiceInputSilence').getAttribute('type'),'range');assert.equal(await page.locator('#voiceInputSilence').getAttribute('min'),'.5');assert.equal(await page.locator('#voiceInputSilence').getAttribute('max'),'5');assert.deepEqual(await page.locator('#dialogContent input,#dialogContent select').evaluateAll(els=>els.map(e=>e.id)),['voiceInputEnabled','voiceInputAutoStop','voiceInputSilence','voiceInputKeepLoaded','voiceInputProvider','voiceInputModel']);await page.locator('#voiceInputEnabled').check();await page.locator('#voiceInputAutoStop').uncheck();assert.equal(await page.locator('#voiceInputSilence').isDisabled(),true);await page.locator('#dialogSave').click();await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 await page.locator('#voiceInputBtn').waitFor({state:'visible'});assert.equal(settings.enabled,true);assert.equal(settings.autoStop,false);
 await page.locator('#messageInput').fill('Existing draft:');await page.locator('#voiceInputBtn').click();await page.getByText('Listening…',{exact:true}).waitFor();await page.waitForTimeout(700);
 await page.locator('#voiceInputBtn').click();await page.waitForFunction(()=>document.querySelector('#messageInput').value==='Existing draft: Synthetic voice draft');
 assert.equal(recordings.length,1);assert.equal(recordings[0].toString('ascii',0,4),'RIFF');assert.equal(recordings[0].readUInt32LE(24),16000);assert.ok(recordings[0].length>1000);
 assert.equal(await page.locator('#messages .message').count(),0);
 await page.locator('#voiceInputBtn').click();await page.getByText('Listening…',{exact:true}).waitFor();await page.reload();await page.waitForFunction(()=>!document.querySelector('#messageInput').disabled);assert.equal(recordings.length,1);
 assert.deepEqual(errors,[]);console.log('Voice Input UI: settings, fake mic, WAV, draft-only, reload cancellation passed');
}finally{await browser?.close();await new Promise(r=>app.server.close(r));fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});}
