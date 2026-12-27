import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH||=path.join(root,'Runtime','Browsers');
const {chromium}=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-goal-ui-'));let resumed=0;
const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const backend={base:'mock://goal-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
 const sys=options.messages[0].content;
 if(sys.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Work',goal:'Inspect repo',context:'Goal',uncertainty:'None',approach:'Inspect',continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new',toolContext:'full'});
 if(sys.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Goal state',nextSteps:[],userQuotes:[]});
 const n=options.messages.filter(x=>x.role==='tool').length;
 if(sys.includes('Core-scheduled goal continuation')){
  if(!n){resumed++;return tool('nori_find_tools',{pluginId:'LocalComputer',query:'git_status'})}
  if(n===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'git_status',arguments:{}});
  return {content:'GOAL_UI_OBSERVED_RESULT',tool_calls:[]};
 }
 return tool('nori_defer_goal',{method:'research',reason:'Wait for next observation',experiment:'Read actual repository status',delayMs:4000,update:'Scheduled next goal experiment.'});
}};
const toolAdapter={async listLocalComputerTools(){return [{name:'git_status',description:'Check status',inputSchema:{type:'object'},metadata:{family:'git',safety:'read-only'}}]},async invokeLocalComputer(){return {content:[{type:'text',text:'{"status":"clean"}'}]}}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,toolAdapter,enableScopedSessions:true,enableAutomaticMemory:false});let browser;
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const group=(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Goal UI'})}).then(r=>r.json())).group,sid=group.rootSessionId;
 app.store.updateWorkspace(group.id,{expectedRevision:0,model:'mock',useTools:true});app.store.updateSession(group.id,sid,{model:'mock',useTools:true});app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 browser=await chromium.launchPersistentContext(path.join(dir,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions'],viewport:{width:1600,height:900}});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Goal UI'}).click();await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 const send=async message=>{await page.locator('#messageInput').fill(message);await page.locator('#sendBtn').click();await page.waitForFunction(()=>document.querySelector('#goalContinuityCard[data-state="scheduled"]')&&document.getElementById('pauseBtn').hidden)};
 await send('Inspect repo, continue independently.');
 const card=page.locator('#goalContinuityCard');assert.match(await card.textContent(),/Goal Continuity.*Scheduled/);
 if(await page.locator('#activityPane').evaluate(el=>el.hidden))await page.locator('#activityToggle').click();await card.getByRole('button',{name:'Stop goal',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#goalContinuityCard[data-state="stopped"]'));assert.equal(resumed,0);
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#goalContinuityCard[data-state="stopped"]')&&!document.getElementById('messageInput').disabled);
 await send('Inspect again, continue independently.');
 await page.waitForFunction(()=>document.querySelector('#goalContinuityCard[data-state="result_reported"]')&&document.getElementById('messages').textContent.includes('GOAL_UI_OBSERVED_RESULT'),{},{timeout:18000});
 assert.equal(resumed,1);assert.equal(app.store.messages(group.id,sid,20).filter(m=>m.role==='user').length,2,'no invented user bubble during scheduled continuation');assert.deepEqual(errors,[]);
 console.log('NORI_GOAL_CONTINUITY_UI_PASS');
}finally{await browser?.close();if(app.server.listening)await new Promise((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150})}