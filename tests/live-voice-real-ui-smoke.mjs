import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';import {createONNXPackages} from '../src/core/voice-input/onnx-packages.js';import {createLocalPython} from '../src/core/voice-input/localpython.js';import {createLocalPythonTTS} from '../src/core/voice-input/localpython-tts.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const model=(process.env.NORI_TEST_STREAMING_MODEL||process.env.NORI_TEST_PAXA_STREAM_MODEL),pack=process.env.NORI_TEST_TTS_MODEL,wav=process.env.NORI_TEST_THAI_WAV;if(!model||!pack||!wav)throw Error('Set exact authorized streaming ASR, TTS and Thai WAV fixtures');
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(repo,'Runtime','Browsers');
const {chromium}=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'))('playwright-core'),dist=path.join(repo,'dist');fs.mkdirSync(dist,{recursive:true});
const temp=fs.mkdtempSync(path.join(dist,'LiveVoiceRealUI-')),dataDir=path.join(temp,'Data');
function withTrailingSilence(){
 const input=fs.readFileSync(wav);let fmt,data;for(let p=12;p+8<=input.length;){const name=input.toString('ascii',p,p+4),size=input.readUInt32LE(p+4),chunk=input.subarray(p+8,p+8+size);if(name==='fmt ')fmt=chunk;if(name==='data')data=chunk;p+=8+size+(size%2);}
 assert.ok(fmt&&data);assert.equal(fmt.readUInt16LE(0),1);assert.equal(fmt.readUInt16LE(2),1);assert.equal(fmt.readUInt16LE(14),16);
 const rate=fmt.readUInt32LE(4),n=Math.floor(data.length/2*16000/rate),out=Buffer.alloc(44+(n+128000)*2);out.write('RIFF');out.writeUInt32LE(out.length-8,4);out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);out.writeUInt32LE(16000,24);out.writeUInt32LE(32000,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(out.length-44,40);
 for(let i=0;i<n;i++){const x=i*rate/16000,k=Math.floor(x),f=x-k,a=data.readInt16LE(k*2),b=data.readInt16LE(Math.min(data.length/2-1,k+1)*2);out.writeInt16LE(Math.round(a+(b-a)*f),44+i*2);}
 const audio=path.join(temp,'ThaiLiveMic.wav');fs.writeFileSync(audio,out);return audio;
}
const audio=withTrailingSilence(),shared=createLocalPython({dataDir}),tts=createLocalPythonTTS({dataDir,runtimeProvider:shared}),calls=[];const synth=tts.synthesizeChunks.bind(tts);
tts.synthesizeChunks=async function*(options){const call={model:options.model,rate:0,bytes:0};calls.push(call);for await(const x of synth(options)){call.bytes+=x.pcm.length;call.rate=x.sampleRate;yield x;}call.complete=true;};
const backend={base:'mock://roles',models:async()=>['talk','analysis','worker'].map(id=>({id,name:id})),async chat(options){if(options.model==='analysis')return JSON.stringify({summary:'Thai live voice QA',work:[]});return 'รับทราบครับ ระบบเสียงสดทำงานแล้ว';}};
const app=createApp({dataDir,readAloudProvider:tts,enableScopedSessions:true,enableAutomaticMemory:false,modelBackend:backend});let browser;
try{
 const packages=createONNXPackages({dataDir}),preview=await packages.inspect(model),installed=await packages.install(model,{sha256:preview.sha256});
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const {group}=await(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Real Live Voice'})})).json();const gid=group.id,sid=group.rootSessionId;
 app.store.updateSession(gid,sid,{model:'talk'});app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode:'split_all',understanding:'analysis',working:'worker'}});
 browser=await chromium.launchPersistentContext(path.join(temp,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+audio]});
 await browser.addInitScript(()=>{window.__audioFrames=0;const old=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...args){window.__audioFrames++;return old.apply(this,args)};});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.setDefaultTimeout(120000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Real Live Voice'}).click();
 await page.locator('#settingsBtn').click();await page.getByRole('button',{name:'Local Runtime Models',exact:true}).click();await page.locator('#acceptLocalPythonRuntimeTerms').check();await page.getByText('LocalPython runtime ready.',{exact:true}).waitFor();
 await page.locator('#modelPackagePicker').setInputFiles(pack);await page.locator('#trustModelWorker').check();await page.locator('#installModelPackage').click();await page.getByText('ID: makham-paradee@1.0.0',{exact:true}).waitFor();
 await page.getByRole('button',{name:'LiveTalk STT',exact:true}).click();await page.locator('#liveVoiceSttModel').selectOption(installed.id);await page.locator('#liveVoiceSttKeepLoaded').check();await page.locator('#liveVoiceEnabled').check();await page.locator('#dialogSave').click();await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');
 await page.getByRole('button',{name:'LiveTalk TTS + ReadAloud',exact:true}).click();await page.locator('#readAloudModel').selectOption('makham-paradee@1.0.0');await page.locator('#readAloudVoice').selectOption('paradee_thai');await page.locator('#readAloudKeepLoaded').check();await page.locator('#dialogSave').click();await page.waitForFunction(()=>document.querySelector('#dialogSaveStatus').textContent==='Saved');await page.locator('#dialogClose').click();
 await page.waitForFunction(()=>!document.querySelector('#chatMode option[value=live]').disabled);
 await page.locator('#chatMode').selectOption('live');await page.locator('#messageInput').fill('Preserved draft');await page.locator('#liveVoiceBtn').click();
 await page.waitForFunction(()=>/[\u0e00-\u0e7f]/.test(document.querySelector('#liveVoiceCaption').textContent));
 const partial=await page.locator('#liveVoiceCaption').textContent();assert.equal(app.store.messages(gid,sid,100).filter(m=>m.role==='user').length,0,'partial must not be admitted');
 await page.waitForFunction(()=>document.querySelector('#messages').textContent.includes('รับทราบครับ ระบบเสียงสดทำงานแล้ว'));
 await page.waitForFunction(()=>window.__audioFrames>0);
 const users=app.store.messages(gid,sid,100).filter(m=>m.role==='user');assert.equal(users.length,1);assert.match(users[0].content,/^สวัสดีครับวันนี้อากาศดี/,'the first Thai words must not disappear while the microphone session opens');assert.ok(users[0].content.length>15);assert.equal(await page.locator('#messageInput').inputValue(),'Preserved draft');
 await page.locator('#liveVoiceBtn').click();await page.waitForFunction(()=>document.querySelector('#liveVoiceStatus').textContent==='Stopped');
 assert.ok(calls.some(c=>c.bytes>1000&&c.rate===24000));assert.deepEqual(errors,[]);
 const status=await(await fetch(base+'/api/live-voice/status')).json();assert.ok(status.stt.state==='ready'||status.stt.state==='unloaded');
 console.log('REAL_LIVE_VOICE_UI_PASS '+JSON.stringify({partial,final:users[0].content,tts:calls,actualBrowser:true,actualASR:true,actualTTS:true}));
}finally{await browser?.close();await new Promise(r=>app.server.close(r));await shared.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:250});}
