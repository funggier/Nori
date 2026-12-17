import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-thinking-skills-'));
const prompts=[];
const backend={base:'mock://thinking-skills',models:async()=>[{id:'mock',name:'Mock'}],async chat(options){
  const system=options.messages[0]?.content||'';
  if(system.includes('pre-action Understanding Analysis module')){
    return JSON.stringify({interpretation:'Explore architecture',goal:'Compare growth options',context:'Current workspace',uncertainty:'Design alternatives',approach:'Consider alternatives and evidence',continuation:false});
  }
  if(system.includes('Maintain the CURRENT understanding')){
    return JSON.stringify({summary:'Discussed future architecture options',nextSteps:[],userQuotes:[]});
  }
  if(options.format)return JSON.stringify({summary:'fixture',facts:[],decisions:[],nextSteps:[]});
  prompts.push(system);
  const content='Thinking skills fixture answer';
  if(options.returnMessage)return {content,tool_calls:[]};
  options.onToken?.(content);return content;
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false});
let browser;
try{
  const group=app.store.createGroup('Thinking Skills');
  app.store.createSession(group.id,'Design','mock');
  await listenFetchSafe(app.server);
  browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,args:['--no-first-run','--disable-extensions']});
  const page=browser.pages()[0]||await browser.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
  await page.locator('.groupTitle').filter({hasText:'Thinking Skills'}).click();
  const composer=page.locator('#messageInput');
  await composer.waitFor();await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
  await page.locator('#agentTools').uncheck();
  await composer.fill('@DFG');
  await page.locator('#skillOption-ThinkingDesignForGrowth').waitFor();
  assert.equal(await page.locator('#skillOptions [role=option]').count(),1);
  await composer.press('Enter');assert.equal(await composer.inputValue(),'@DFG ');
  await composer.fill('@ThinkingFE');
  await page.locator('#skillOption-ThinkingForEfficiency').waitFor();
  await composer.press('Enter');
  await composer.fill('@CNX @AR @EVO @DFG @FE @ThinkingFE Compare future architecture options.');
  await page.locator('#sendBtn').click();
  await page.getByText('Thinking skills fixture answer',{exact:true}).waitFor({timeout:15000});
  await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
  for(const id of ['ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency']){
    assert.ok(prompts.at(-1).includes('Referenced Skill @'+id),id+' guidance must reach action model');
  }
  assert.equal(prompts.at(-1).split('Referenced Skill @ThinkingDesignForGrowth').length,2);
  const access=app.store.getPluginAccess(group.id);
  app.store.setPluginAccess(group.id,'ThinkingDesignForGrowth',false,access.revision);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
  await composer.fill('@DFG');
  await page.locator('#skillPicker').waitFor();
  await page.waitForFunction(()=>!document.getElementById('skillPickerStatus').hidden);
  assert.equal(await page.locator('#skillOption-ThinkingDesignForGrowth').count(),0);
  await composer.fill('@DFG Consider another option.');
  await page.locator('#sendBtn').click();
  await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length>=2&&!document.getElementById('messageInput').disabled);
  assert.ok(!prompts.at(-1).includes('Referenced Skill @ThinkingDesignForGrowth'));
  assert.match(prompts.at(-1),/Skills disabled in this SessionGroup: @ThinkingDesignForGrowth/);
  assert.deepEqual(errors,[]);
  console.log('THINKING_SKILLS_UI_PASS: picker, combined mentions, current Understanding lifecycle, disabled Skill.');
}finally{
  await browser?.close();
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
