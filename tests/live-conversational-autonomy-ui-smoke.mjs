import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(repo,'Plugins','WebAccess','vendor','package.json'));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(repo,'Runtime','Browsers');
const {chromium}=require('playwright-core');
const root=fs.mkdtempSync(path.join(process.env.NORI_UI_TEST_ROOT||os.tmpdir(),'nori-chat-panes-'));
const startTools=Promise.withResolvers(),finish=Promise.withResolvers();
const early='คำตอบเบื้องต้น ผมจะตรวจไฟล์ตัวอย่างต่อ';
const finding='ตรวจไฟล์ตัวอย่างเสร็จแล้ว';
const secondFinding='คุยต่อใน Session เดิม';
const firstThought='คิดเรื่องการตรวจไฟล์ครั้งแรก';
const secondThought='คิดเรื่องการสนทนาครั้งที่สอง';
const oldThought='ความคิดที่บันทึกไว้ก่อนหน้านี้';
let analyses=0,actions=0,dispatches=0,saved=0;
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const backend={base:'mock://conversation-ui',models:async()=>[{id:'mock',name:'Mock'}],async chat(options){
  const system=options.messages[0]?.content??'';
  if(system.includes('pre-action Understanding Analysis module')){
    analyses++;
    return JSON.stringify({interpretation:'ตรวจงาน',goal:'ตรวจไฟล์ตัวอย่าง',context:'ทดสอบแชท',
      uncertainty:'ตรวจสถานะจริง',approach:'ตรวจไฟล์ใน Session เดิม',continuation:false,answerFirst:analyses===1});
  }
  if(system.includes('Maintain the CURRENT understanding')){
    saved++;
    return JSON.stringify({summary:'ตรวจแล้วในงานตัวอย่าง',nextSteps:[],userQuotes:[]});
  }
  actions++;
  if(analyses>1)return {content:secondFinding,thinking:secondThought,tool_calls:[]};
  if(actions===1){
    assert.deepEqual(options.tools,[]);
    return {content:early,tool_calls:[]};
  }
  if(actions===2){
    await startTools.promise;
    return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'});
  }
  if(actions<=8)return {content:'',tool_calls:Array.from({length:18},()=>({
    function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:root}}}
  }))};
  if(!options.signal.aborted)await Promise.race([finish.promise,new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))]);
  return {content:finding,thinking:firstThought,tool_calls:[]};
}};
const adapter={
  async listLocalComputerTools(){
    return [{name:'git_status',description:'Read fixture status',inputSchema:{type:'object'},metadata:{family:'git',safety:'read-only'}}];
  },
  async invokeLocalComputer(){
    dispatches++;
    return {content:[{type:'text',text:'{"status":"read"}'}]};
  }
};
const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
let browser;
try{
  const group=app.store.createGroup('Autonomy'),session=app.store.createSession(group.id,'Conversation','mock');
  const other=app.store.createGroup('Isolated');app.store.createSession(other.id,'Other','mock');
  app.store.setPluginAccess(group.id,'LocalComputer',true,0);
  app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
  for(let i=0;i<50;i++){
    app.store.addMessage(group.id,session.id,'user','ข้อความก่อนหน้า '+i);
    app.store.addMessage(group.id,session.id,'assistant','คำตอบก่อนหน้า '+i,{status:'complete',...(i===0?{thinking:oldThought}:{})});
  }
  await listenFetchSafe(app.server);
  browser=await chromium.launchPersistentContext(path.join(root,'Browser'),{
    headless:true,...(process.env.NORI_UI_CHROMIUM?{executablePath:process.env.NORI_UI_CHROMIUM}:{}),
    args:['--no-first-run','--disable-extensions']
  });
  const page=browser.pages()[0],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1450,height:850});
  await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
  await page.getByText('Autonomy',{exact:true}).first().click();
  await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
  await page.locator('#activityThinkingOlder').click();
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),oldThought);
  await page.locator('#messageInput').fill('ตอบก่อนแล้วตรวจไฟล์ตัวอย่าง');
  await page.locator('#sendBtn').click();
  await page.locator('#messages').getByText(early,{exact:true}).waitFor();
  assert.equal(dispatches,0);
  assert.equal(await page.locator('#sendBtn').getAttribute('aria-label'),'หยุดการตอบ');
  assert.equal(await page.locator('#activityPane').isVisible(),true);
  assert.equal(await page.locator('#activityPane').getByText('ส่งคำตอบระหว่างทำงาน').count(),1);

  await page.locator('#chatArea').evaluate(node=>{node.scrollTop=250;});
  await page.waitForFunction(()=>document.getElementById('chatArea').scrollTop===250);
  startTools.resolve();
  await page.waitForFunction(()=>document.querySelectorAll('.activityEntry').length>=120);
  assert.equal(await page.locator('#chatArea').evaluate(node=>node.scrollTop),250);
  assert.equal(await page.locator('#messages').getByText('git_status',{exact:true}).count(),0);
  assert.ok(await page.locator('.activityEntry').count()<=180);

  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#messages').getByText(early,{exact:true}).waitFor();
  await page.waitForFunction(()=>document.getElementById('sendBtn').getAttribute('aria-label')==='หยุดการตอบ'&&!document.getElementById('sendBtn').disabled);
  assert.equal(await page.locator('#messages').getByText(early,{exact:true}).count(),1);
  await page.locator('#activityPane').getByText('git_status',{exact:true}).first().waitFor();
  await page.locator('#activityOlder').click();
  await page.locator('#activityLatest').click();
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#activityPane').isVisible(),false);
  await page.locator('#activityToggle').click();
  const width=await page.locator('#activityPane').evaluate(node=>node.clientWidth);
  await page.locator('#chatSplit').press('ArrowLeft');
  assert.ok(await page.locator('#activityPane').evaluate(node=>node.clientWidth)>width);

  finish.resolve();
  await page.locator('#messages').getByText(finding,{exact:true}).waitFor();
  assert.equal(await page.locator('#messages').getByText(early,{exact:true}).count(),1);
  assert.equal(analyses,1);
  assert.equal(saved,1);
  assert.equal(dispatches,108);
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),firstThought);
  await page.waitForFunction(()=>document.getElementById('sendBtn').getAttribute('aria-label')==='ส่งข้อความ');
  await page.locator('#messageInput').fill('คุยต่อได้เลย');
  await page.locator('#sendBtn').click();
  await page.locator('#messages').getByText(secondFinding,{exact:true}).waitFor();
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),secondThought);
  const archive=page.locator('#activityThinkingHistory');
  assert.ok((await archive.textContent()).includes(firstThought));
  assert.equal(await archive.locator('.modelThinkingText').filter({hasText:firstThought}).count(),1);
  assert.ok(await page.locator('#activityEntries .activityEntry').count()>0);
  await page.waitForFunction(()=>document.getElementById('sendBtn').getAttribute('aria-label')==='ส่งข้อความ');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#messages').getByText(secondFinding,{exact:true}).waitFor();
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),secondThought);
  assert.ok((await archive.textContent()).includes(firstThought));
  await page.locator('#activityThinkingOlder').click();
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),oldThought);
  await page.locator('#messages .activityLink').last().click();
  assert.equal(await page.locator('#activityPane').isVisible(),true);
  await page.setViewportSize({width:440,height:790});
  await page.locator('#conversationToggle').click();
  assert.equal(await page.locator('#chatArea').isVisible(),true);
  assert.equal(await page.locator('#activityPane').isVisible(),false);
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#chatArea').isVisible(),false);
  assert.equal(await page.locator('#activityPane').isVisible(),true);
  assert.equal(await page.locator('#messageInput').isVisible(),true);
  await page.setViewportSize({width:1450,height:850});
  await page.getByText('Isolated',{exact:true}).first().click();
  await page.waitForFunction(()=>document.querySelector('#crumbGroup').textContent==='Isolated'&&
    !document.getElementById('activityEmpty').hidden);
  assert.equal(await page.locator('#activityEntries .activityEntry').count(),0);
  assert.equal(await page.locator('#activityThinkingHistory .modelThinking').count(),0);
  assert.equal(await page.locator('#messages').getByText(early,{exact:true}).count(),0);
  await page.getByText('Autonomy',{exact:true}).first().click();
  await page.waitForFunction(value=>document.getElementById('activityThinkingHistory').textContent.includes(value),firstThought);
  assert.ok((await page.locator('#activityThinkingHistory').textContent()).includes(secondThought));
  await page.locator('#activityEntries .activityEntry').first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('CONVERSATIONAL_AUTONOMY_UI_PASS',JSON.stringify({
    early,dispatches,analyses,saved,independentScroll:true,reload:true,paging:true,thoughtHistory:true,multipleTurns:true,resizable:true,narrow:true,isolated:true
  }));
}finally{
  startTools.resolve();finish.resolve();
  await browser?.close();
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});
}
