import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const {chromium}=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-voice-ui-'));
const wav=path.join(temp,'mic.wav'),samples=16000*5,b=Buffer.alloc(44+samples*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40);for(let i=0;i<16000*1.2;i++)b.writeInt16LE(Math.round(10000*Math.sin(i*.1)),44+i*2);fs.writeFileSync(wav,b);
let leaseCount=0,finals=0,closes=0,speech=0,streamingAvailable=false,ttsModelAvailable=true,ttsVoiceAvailable=true,nativeModelsAvailable=true;
const runtime={catalog:()=>[{id:'dictation',label:'Fixture whole-utterance dictation',available:true,streaming:false},...(streamingAvailable?[{id:'stream',label:'Fixture streaming',available:true,streaming:true,package:{languages:['th']}}]:[])],configure:async()=>{},status:()=>({state:'ready'}),unload:async()=>{},close:async()=>{},acquire:async()=>{leaseCount++;return {open:async()=>({push:async()=>({text:'Fixture partial'}),finalize:async()=>({text:'Live voice fixture final '+(++finals)}),cancel:async()=>{}}),close:async()=>{closes++;}}}};
const tts={describe:async()=>({models:ttsModelAvailable?[{id:'voice',label:'Fixture TTS',available:true,voices:ttsVoiceAvailable?[{id:'th',label:'Thai'}]:[]}]:[]}),async *synthesizeChunks(){speech++;yield {sampleRate:24000,pcm:Buffer.alloc(2400)};},close:async()=>{}};
const backend={base:'mock://roles',models:async()=>(nativeModelsAvailable?['talk','analysis','worker']:[]).map(id=>({id,name:id})),async chat(options){if(options.model==='analysis')return JSON.stringify({summary:'Fixture understanding',work:[]});options.onToken?.('LIVE_REPLY');return 'LIVE_REPLY';}};
let stsAvailable=false,stsTurns=0;const nativeSTSRuntime={catalog:async endpoint=>({available:stsAvailable,endpoint,models:stsAvailable?[{id:'fixture-sts',label:'Fixture STS',available:true}]:[],reason:'Start native server'}),open:async(settings,{onAudio})=>({push:async()=>{},finalize:async()=>{stsTurns++;onAudio(Buffer.alloc(2400),24000);return {nativeResponseCount:1,userText:'Native speech fixture '+stsTurns,assistantText:'Native spoken answer '+stsTurns,transcriptSource:'same-model-asr'};},cancel:async()=>{}})};
const app=createApp({nativeSTSRuntime,dataDir:path.join(temp,'Data'),liveVoiceRuntime:runtime,readAloudProvider:tts,modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false,enableChatGPTMcp:true});let browser;
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Live UI'})})).json();const gid=group.id,sid=group.rootSessionId;app.store.updateSession(gid,sid,{model:'talk'});
 browser=await chromium.launchPersistentContext(path.join(temp,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+wav]});
 const page=browser.pages()[0]||await browser.newPage();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Live UI'}).click();await page.waitForFunction(()=>!document.querySelector('#messageInput').disabled);
 assert.equal(await page.locator('#chatMode option[value=live]').isDisabled(),true);assert.equal(await page.locator('#chatMode option[value=live]').textContent(),'LiveTalk');
 async function openLiveTalkSettings(){await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'LiveTalk',exact:true}).click();await page.getByText('Enable LiveTalk',{exact:true}).waitFor();await page.getByRole('heading',{name:'LiveTalk speech output'}).waitFor();}
 async function closeSettings(){await page.locator('#dialogClose').click();await page.locator('#dialog').waitFor({state:'hidden'});}
 const why=page.locator('#liveVoiceAvailability'),enable=page.locator('#liveVoiceEnabled');
 await openLiveTalkSettings();assert.equal(await enable.isDisabled(),true);assert.equal(await why.count(),1,'Disabled LiveTalk must visibly explain the missing capability');assert.ok(await why.isVisible());assert.match(await why.textContent(),/No ready streaming STT model/i);assert.match(await why.textContent(),/Whole-utterance dictation/i);assert.doesNotMatch(await why.textContent(),/No ready TTS model/i);assert.equal(await page.locator('#liveVoiceSttModel option[value=dictation]').count(),0);assert.equal(await page.locator('#readAloudModel').inputValue(),'voice');assert.equal(await why.getByRole('link',{name:'ModelLists'}).getAttribute('href'),'https://github.com/funggier/ModelLists');assert.equal(await enable.getAttribute('aria-describedby'),'liveVoiceAvailability');await closeSettings();
 streamingAvailable=true;ttsModelAvailable=false;await openLiveTalkSettings();assert.equal(await enable.isDisabled(),true);assert.match(await why.textContent(),/No ready TTS model/i);assert.doesNotMatch(await why.textContent(),/No ready streaming STT model/i);await closeSettings();
 ttsModelAvailable=true;ttsVoiceAvailable=false;await openLiveTalkSettings();assert.equal(await enable.isDisabled(),true);assert.match(await why.textContent(),/No ready TTS voice/i);assert.doesNotMatch(await why.textContent(),/No ready TTS model/i);await closeSettings();
 ttsVoiceAvailable=true;await openLiveTalkSettings();assert.equal(await enable.isDisabled(),false);assert.equal(await why.isVisible(),false);await enable.check();await page.locator('#liveVoiceSilence').fill('0.6');await page.locator('#dialogSave').click();
 assert.equal(await page.locator('#chatMode option[value=live]').isDisabled(),true);
 for(const mode of ['split_conversation','split_all']){
  app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode,understanding:'analysis',working:'worker'}});
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!document.querySelector('#chatMode option[value=live]').disabled&&!document.querySelector('#modelSelect').disabled);
  if(mode==='split_conversation'){
   await page.locator('#modelProvider').selectOption('chatgpt-mcp');
   await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='chatgpt-mcp'&&!document.querySelector('#modelProvider').disabled);
   assert.equal(app.store.getSession(gid,sid).externalIntelligenceProvider,'chatgpt-mcp');
   assert.equal(await page.locator('#chatMode option[value=live]').isDisabled(),false,'Normal MCP must not prevent selecting LiveTalk');
   assert.equal(await page.locator('#liveVoiceBtn').isVisible(),false);
   await page.locator('#chatMode').selectOption('live');
   await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='ollama'&&!document.querySelector('#liveVoiceBtn').disabled);
   assert.equal(await page.locator('#modelProvider option[value=chatgpt-mcp]').count(),0);
   assert.equal(app.store.getSession(gid,sid).externalIntelligenceProvider,'none');
   assert.equal(app.store.getSession(gid,sid).model,'talk');
   assert.equal(leaseCount,0,'Selecting mode never opens microphone');
   await page.locator('#chatMode').selectOption('normal');
   await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='chatgpt-mcp'&&!document.querySelector('#modelProvider').disabled);
   assert.equal(app.store.getSession(gid,sid).externalIntelligenceProvider,'chatgpt-mcp');
   assert.equal(await page.locator('#liveVoiceBtn').isVisible(),false);
   await page.locator('#modelProvider').selectOption('ollama');
   await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='ollama'&&!document.querySelector('#modelProvider').disabled);
  }
  await page.locator('#chatMode').selectOption('live');await page.locator('#messageInput').fill('Typed draft must stay untouched');
  const before=finals;assert.equal(await page.locator('#liveVoiceBtn').getAttribute('aria-label'),'Start LiveTalk');await page.locator('#liveVoiceBtn').click();await page.getByRole('button',{name:'Stop LiveTalk',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#liveVoiceCaption').textContent==='Fixture partial');
  await page.waitForFunction(n=>document.querySelector('#messages').textContent.includes('Live voice fixture final '+n),before+1);
  await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('LIVE_REPLY'));
  await page.locator('#liveVoiceBtn').click();await page.waitForFunction(()=>document.querySelector('#liveVoiceStatus').textContent==='Stopped');
  assert.equal(await page.locator('#liveVoiceBtn').getAttribute('aria-label'),'Start LiveTalk');assert.equal(await page.locator('#messageInput').inputValue(),'Typed draft must stay untouched');
  const messages=app.store.messages(gid,sid,100).filter(m=>m.role==='user'&&m.content==='Live voice fixture final '+(before+1));assert.equal(messages.length,1);
  await page.locator('#chatMode').selectOption('normal');assert.equal(await page.locator('#liveVoiceBtn').isVisible(),false);
 }
 // No installed native conversation model: mode remains selectable, mic does not.
 nativeModelsAvailable=false;
 await page.locator('#modelProvider').selectOption('chatgpt-mcp');
 await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='chatgpt-mcp'&&!document.querySelector('#modelProvider').disabled);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='chatgpt-mcp'&&!document.querySelector('#chatMode option[value=live]').disabled);
 await page.locator('#chatMode').selectOption('live');
 await page.waitForFunction(()=>document.querySelector('#chatMode').value==='live'&&!document.querySelector('#modelProvider').disabled);
 assert.equal(await page.locator('#modelProvider option[value=chatgpt-mcp]').count(),0);
 assert.equal(await page.locator('#liveVoiceBtn').isDisabled(),true);
 assert.equal(app.store.getSession(gid,sid).externalIntelligenceProvider,'none');
 assert.equal(leaseCount,2);
 await page.locator('#chatMode').selectOption('normal');
 await page.waitForFunction(()=>document.querySelector('#modelProvider').value==='chatgpt-mcp'&&!document.querySelector('#modelProvider').disabled);
 assert.equal(app.store.getSession(gid,sid).externalIntelligenceProvider,'chatgpt-mcp'); assert.equal(closes,2);assert.ok(speech>=2);assert.deepEqual(errors,[]);
 // Native STS does not depend on any cascade model or normal Conversation model.
 stsAvailable=true;streamingAvailable=false;ttsModelAvailable=false;
 await openLiveTalkSettings();await page.locator('#liveVoiceEngineMode').selectOption('sts');
 assert.equal(await page.locator('#liveVoiceSttModel').isVisible(),false);assert.equal(await page.locator('#readAloudModel').isVisible(),false);
 assert.equal(await page.locator('#liveVoiceStsModel').inputValue(),'fixture-sts');assert.equal(await enable.isDisabled(),false);
 await enable.check();await page.locator('#liveVoiceStsLanguage').selectOption('en');await page.locator('#dialogSave').click();
 await page.locator('#chatMode').selectOption('live');await page.waitForFunction(()=>!document.querySelector('#liveVoiceBtn').disabled);
 await page.locator('#liveVoiceBtn').click();await page.getByRole('button',{name:'Stop LiveTalk',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('Native spoken answer 1'));
 assert.equal(app.store.messages(gid,sid,100).filter(m=>m.content==='Native speech fixture 1').length,1);
 assert.equal(app.store.messages(gid,sid,100).filter(m=>m.content==='Native spoken answer 1').length,1);
 assert.equal(leaseCount,2,'Native STS must not start cascade recognition');assert.equal(stsTurns,1);
 await page.locator('#liveVoiceBtn').click();await page.waitForFunction(()=>document.querySelector('#liveVoiceStatus').textContent==='Stopped');assert.deepEqual(errors,[]);
 console.log('NATIVE_STS_UI_FIXTURE_PASS');
 console.log('LIVE_VOICE_UI_FIXTURE_PASS LiveTalk labels and missing STT/TTS explanations, continuous mic, real browser transport, one final per role mode, independent settings, draft preserved, scoped TTS, stop');
}finally{await browser?.close();await new Promise(r=>app.server.close(r));fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:150});}
