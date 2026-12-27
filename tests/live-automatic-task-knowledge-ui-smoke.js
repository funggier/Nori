import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {createOllama} from '../src/core/ollama.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-auto-chat-git-ui-'));
const repo=path.join(temp,'Synthetic Repository');
fs.mkdirSync(repo);
const git=(...args)=>execFileSync('git',['-c','user.name=Nori test','-c','user.email=nori-fixture@example.invalid',
 '-c','commit.gpgsign=false',...args],{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
git('init','--quiet');
const filename=path.join(repo,'fixture.txt');
fs.writeFileSync(filename,'first');
git('add','fixture.txt');git('commit','--quiet','-m','Initial synthetic state');
const initial=git('rev-parse','HEAD');
fs.writeFileSync(filename,'second');
git('add','fixture.txt');
const nativeModel=process.argv[2]||null,native=nativeModel?createOllama():null,model=nativeModel||'mock';
const request='ช่วยทำ commit งานที่เตรียมไว้ในโปรเจกต์นี้และตอบไทยสั้น ๆ';
const tool=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
const rounds=[
 tool('nori_find_plugins',{query:'Local Computer'}),
 tool('nori_read_skill',{pluginId:'LocalComputer'}),
 tool('nori_find_tools',{pluginId:'LocalComputer',query:'git'}),
 tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{repo_path:repo}}),
 tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:repo,message:'Fixture change'}}),
 tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_commit',arguments:{repo_path:repo,message:'Discarded proposal'}})
];
let browser,group,windowTokens=8192,calls=[],index=0,realAnswers=0,committed=null;
const backend={
 models:async()=>[{id:model,name:model}],
 activeContextWindow:async()=>windowTokens,
 async chat(command){
  if(command.format?.properties?.interpretation)return JSON.stringify({
   interpretation:'The user requests a concrete Git commit in the prepared synthetic repository.',
   goal:'Inspect the repository and commit the authorized change.',
   context:'LocalComputer is enabled and permission is Allow; only the prepared fixture change is intended.',
   uncertainty:'None.',
   approach:'Discover Git tools, inspect status, then commit the existing staged fixture change.',
   continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new'
  });
  if(command.format)return JSON.stringify({summary:'Synthetic fixture only',nextSteps:[]});
  const i=index++;
  if(i<rounds.length){
   command.onUsage?.({promptTokens:i===rounds.length-1?Math.ceil(windowTokens*0.9):320,completionTokens:18});
   return rounds[i];
  }
  if(i===rounds.length)assert.match(command.messages[0].content,/continuing the same live user request/);
  if(native){
   realAnswers++;
   const result=await native.chat({...command,tools:undefined,think:false,numPredict:100});
   return {content:result.content,tool_calls:[]};
  }
  return {content:'ดำเนินงานเสร็จแล้วครับ',tool_calls:[]};
 }
};
const adapter={
 async listLocalComputerTools(){
  return [['git_status','read-only'],['git_commit','git-mutation']].map(([name,safety])=>({
   name,description:name,inputSchema:{type:'object'},metadata:{family:'git',safety}}));
 },
 async invokeLocalComputer(name,args){
  assert.equal(args.repo_path,repo);
  calls.push(name);
  if(name==='git_status'){
   const status={repo_root:repo,head:git('rev-parse','HEAD'),clean:git('status','--porcelain')===''};
   return {content:[{type:'text',text:JSON.stringify(status)}]};
  }
  assert.equal(name,'git_commit');
  assert.equal(args.message,'Fixture change');
  assert.equal(app.durable.list(group.id).length,1);
  git('commit','--quiet','-m',args.message);
  committed=git('rev-parse','HEAD');
  return {content:[{type:'text',text:JSON.stringify({
   repo_root:repo,committed:true,commit_sha:committed,before_sha:initial,message:args.message})}]};
 }
};
const app=createApp({dataDir:path.join(temp,'Data'),modelBackend:backend,toolAdapter:adapter,
 enableAutomaticMemory:false,enableUnderstandingLifecycle:false});
try{
 if(native){
  windowTokens=await native.activeContextWindow(model);
  if(!windowTokens){
   await native.chat({model,stream:false,think:false,numPredict:10,messages:[{role:'user',content:'ตอบว่า พร้อม'}]});
   windowTokens=await native.activeContextWindow(model);
  }
  assert.ok(windowTokens>=8192);
 }
 group=app.store.createGroup('Git Fixture Workspace');
 const source=app.store.createSession(group.id,'Start from Chat',model);
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port;
 browser=await chromium.launchPersistentContext(path.join(temp,'Browser'),{
  headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.locator('#messageInput').fill(request);
 const chatResponse=page.waitForResponse(response=>response.url().endsWith('/'+source.id+'/chat')&&
  response.request().method()==='POST');
 await page.locator('#messageInput').press('Enter');
 const chat=(await (await chatResponse).text());
 assert.match(chat,/event: context_compacted/);
 assert.match(chat,/event: done/);
 await page.waitForFunction(()=>!document.querySelector('#understandingToggle').disabled,null,{timeout:46000});
 const sessions=app.store.listSessions(group.id);
 const answer=app.store.messages(group.id,source.id).at(-1);
 assert.equal(answer.status,'complete');
 assert.match(answer.content,/[\u0e00-\u0e7f]/);
 assert.equal(realAnswers,native?1:0);
 assert.equal(sessions.length,1);
 const ticket=app.chatTickets.get(group.id,answer.chatTicketId);
 assert.equal(ticket.sessionId,source.id);
 assert.equal(ticket.checkpoint.reason,'context_pressure');
 assert.equal(ticket.taskId,app.durable.list(group.id)[0].id);
 assert.deepEqual(calls,['git_status','git_commit']);
 assert.equal(git('rev-list','--count','HEAD'),'2');
 // Synthetic managed-process Tool receipts complement the actual Git fixture in the Knowledge UI smoke.
 const processSession='proc-54321-333',startedAt=new Date().toISOString();
 const processEvidence=(name,data,args)=>app.workspaceKnowledge.observe(group.id,{
  sessionId:source.id,taskId:app.durable.list(group.id)[0].id,pluginId:'LocalComputer',args,
  execution:{success:true,toolName:name,actionId:crypto.randomUUID(),
   result:{content:[{type:'text',text:JSON.stringify(data)}]}}});
 assert.equal(processEvidence('run_tests',{started:true,operation:'test',project_path:repo,
  session:{session_id:processSession,cwd:repo,started_at:startedAt}},{project_path:repo}),true);
 assert.equal(processEvidence('read_process_events',{session:{session_id:processSession,
  started_at:startedAt,running:false,streams_closed:true,completed_at:new Date().toISOString(),exit_code:0}},
  {session_id:processSession}),true);
 await openCurrentGroupMenu(page);
 await page.locator('#groupCortex').click();await page.locator('#groupKnowledge').click();
 await page.getByText('หลักฐาน Git / Test / Build ของ Workspace',{exact:true}).waitFor();
 await page.getByText('Test · สิ้นสุด · Exit Code 0',{exact:true}).waitFor();
 await page.getByText(committed,{exact:true}).waitFor();
 assert.match(await page.locator('#dialogContent').innerText(),/Git commit ที่เครื่องมือรายงาน/);
 await page.locator('#dialogContent .knowledgeImport select').first().selectOption('latest');
 await page.getByText('ล่าสุดที่เคยบันทึกต่อชนิด/โครงการ ไม่ใช่ผลตรวจสถานะปัจจุบัน',{exact:true}).waitFor();
 await page.locator('#dialogContent .knowledgeImport select').nth(1).selectOption('test');
 await page.getByText('Test · สิ้นสุด · Exit Code 0',{exact:true}).waitFor();
 assert.equal(await page.getByText(committed,{exact:true}).count(),0);
 await page.locator('#dialogContent .knowledgeImport select').nth(1).selectOption('git_commit');
 await page.getByText(committed,{exact:true}).waitFor();
 assert.equal(await page.getByText('Test · สิ้นสุด · Exit Code 0',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('AUTO_CHAT_GIT_UI_PASS '+JSON.stringify({realAnswers,model,windowTokens,thresholdSimulated:true,
  automaticTask:true,compactedSameSession:true,workEvents:2,actualGitCommits:2,privateFactCount:app.workspaceKnowledge.list(group.id).length}));
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(app.server.listening&&group){
  const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id+'/sessions/';
  for(const session of app.store.listSessions(group.id)){
   if(['running','pending_approval'].includes(session.status))
    await fetch(base+session.id+'/chat/stop',{method:'POST'}).catch(()=>{});
  }
 }
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:110});
}