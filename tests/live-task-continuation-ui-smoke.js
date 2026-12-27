import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {createOllama} from '../src/core/ollama.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ui-live-task-'));
const nativeModel=process.argv[2]||null,native=nativeModel?createOllama():null;
const model=nativeModel||'mock-task';
const request='ช่วยทำสองขั้นตอนของงานนี้ให้เสร็จและตอบสั้น ๆ เป็นภาษาไทย';
const name='mock_write';
const draft=(tool,args)=>({tool_calls:[{function:{name:tool,arguments:args}}]});
const operation=label=>draft('nori_use_tool',{name,pluginId:'LocalComputer',arguments:{operation:label}});
const rounds=[
 draft('nori_find_plugins',{query:'Local Computer'}),
 draft('nori_read_skill',{pluginId:'LocalComputer'}),
 draft('nori_find_tools',{pluginId:'LocalComputer',query:name}),
 operation('first'),operation('discarded'),operation('discarded'),operation('second')
];
let calls=[],index=0,realAnswers=0,windowTokens=8192;
const backend={
 base:native?.base||'mock://task-browser',
 models:async()=>[{id:model,name:model}],
 activeContextWindow:async()=>windowTokens,
 async chat(options){
  const round=index++;
  if(round===5||round===6)assert.match(options.messages[0].content,/continuing the same live user request/);
  if(round<rounds.length){
   options.onUsage?.({promptTokens:round>=4?Math.ceil(windowTokens*0.9):1200,completionTokens:15});
   return rounds[round];
  }
  if(native){
   realAnswers++;
   const response=await native.chat({...options,tools:undefined,think:false,numPredict:100});
   return {content:response.content,tool_calls:[]};
  }
  return {content:'ทำงานครบทั้งสองขั้นตอนแล้วครับ',tool_calls:[]};
 }
};
const adapter={
 async listLocalComputerTools(){return [{name,description:name,inputSchema:{type:'object'},
  metadata:{safety:'filesystem-write'}}]},
 async invokeLocalComputer(tool,args){
  calls.push(args.operation);
  return {isError:false,content:[{type:'text',text:'Fixture confirmed '+args.operation}]};
 }
};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,toolAdapter:adapter,
 enableAutomaticMemory:false,enableUnderstandingLifecycle:false});
let browser,g;
try{
 if(native){
  windowTokens=await native.activeContextWindow(model);
  if(!windowTokens){
   await native.chat({model,stream:false,think:false,numPredict:10,messages:[{role:'user',content:'ตอบว่า พร้อม'}]});
   windowTokens=await native.activeContextWindow(model);
  }
  assert.ok(windowTokens>=8192,'Native Ollama active Context window');
 }
 g=app.store.createGroup('Live Task Workspace');
 const source=app.store.createSession(g.id,'Original Chat',model);
 app.store.setPluginAccess(g.id,'LocalComputer',true,0);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await openCurrentGroupMenu(page);await page.locator('#groupSettings').click();await page.locator('#groupAgentRules').waitFor();
 assert.equal(await page.locator('#durableTasks').count(),0);
 assert.equal(await page.locator('#taskInChat').count(),0);
 await page.locator('#dialogClose').click();
 await page.locator('#messageInput').fill(request);
 await page.locator('#messageInput').press('Enter');
 const approval=page.getByRole('button',{name:'อนุญาตครั้งนี้',exact:true});
 await approval.click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession').textContent.includes('ต่อจาก'));
 await approval.click();
 await page.waitForFunction(()=>!document.querySelector('#understandingToggle').disabled,null,{timeout:45000});
 const successor=app.store.listSessions(g.id).find(session=>session.id!==source.id);
 const answer=app.store.messages(g.id,successor.id).at(-1);
 assert.match(answer.content,/[\u0e00-\u0e7f]/);
 assert.equal(answer.status,'complete');
 assert.deepEqual(calls,['first','second']);
 assert.equal(index,8);
 assert.equal(realAnswers,native?1:0);
 assert.equal(app.store.listSessions(g.id).length,2);
 assert.equal(successor.handoff.provenance.kind,'live_task_continuation');
 const ticket=app.chatTickets.get(g.id,successor.handoff.provenance.chatTicketId);
 assert.equal(ticket.attemptId,successor.handoff.provenance.chatAttemptId);
 assert.equal(ticket.sourceSessionId,source.id);
 assert.equal(ticket.sessionId,successor.id);
 assert.equal(ticket.assistant.id,answer.id);
 assert.equal(ticket.status,'completed');
 const ref=successor.handoff.provenance.understandingCheckpoint;
 assert.equal((await app.memory.readWork(g.id,ref.revision)).hash,ref.hash);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('.message.user .bubble').getByText(request,{exact:true}).waitFor();
 await page.locator('.message.assistant .bubble').getByText(answer.content,{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:800});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);
 console.log('LIVE_TASK_CONTINUATION_UI_PASS '+JSON.stringify({realAnswers,model,windowTokens,
  thresholdSimulated:true,automaticMove:true,ticketPersistedAcrossHandoff:true,toolDispatches:calls.length,preservedRequest:true,checkpointRevision:ref.revision}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening&&g){
  const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id+'/sessions/';
  for(const session of app.store.listSessions(g.id)){
   if(['running','pending_approval'].includes(session.status))
    await fetch(base+session.id+'/chat/stop',{method:'POST'}).catch(()=>{});
  }
 }
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:110});
}
