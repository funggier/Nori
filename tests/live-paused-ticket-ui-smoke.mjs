import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.env.PLAYWRIGHT_BROWSERS_PATH||=path.join(root,'Runtime','Browsers');
const {chromium}=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-paused-ticket-ui-'));let rounds=0;
const backend={base:'mock://paused-ticket-ui',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
 const system=options.messages[0]?.content||'';
 if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Actual external work',goal:'Create file',context:'Current Group',uncertainty:'No tool result',approach:'Use authorized tools',continuation:false,answerFirst:false,evidenceRequired:true,workIntent:'new',toolContext:'full'});
 if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'No verified work',nextSteps:['Inspect tools'],userQuotes:[]});
 rounds++;return {content:'No action yet',tool_calls:[]};
}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableScopedSessions:true,enableAutomaticMemory:false});let browser;
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 const g=(await fetch(base+'/api/groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Paused UI fixture'})}).then(r=>r.json())).group,sid=g.rootSessionId;
 app.store.updateWorkspace(g.id,{expectedRevision:0,model:'mock',useTools:true});app.store.updateSession(g.id,sid,{model:'mock',useTools:true});
 browser=await chromium.launchPersistentContext(path.join(dir,'Profile'),{headless:true,args:['--no-first-run','--disable-extensions'],viewport:{width:1600,height:900}});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.groupTitle').filter({hasText:'Paused UI fixture'}).click();await page.waitForFunction(()=>!document.getElementById('messageInput').disabled);
 await page.locator('#messageInput').fill('Create a real file now');await page.locator('#sendBtn').click();
 await page.waitForFunction(()=>document.querySelector('.agentStatus[data-state="paused"]')&&document.getElementById('pauseBtn').hidden&&!document.getElementById('modelProvider').disabled,{},{timeout:12000});
 assert.equal(rounds,3,'one initial generation and two different no-progress recovery paths');
 const active=await fetch(base+'/api/groups/'+g.id+'/sessions/'+sid+'/chat/pending').then(r=>r.json());assert.equal(active.activeChat,null);
 const requestId=crypto.randomUUID();const {ticket}=app.chatTickets.accept(g.id,sid,requestId,{content:'Prior orphan request',model:'mock',useTools:true});
 const answer=app.store.addMessage(g.id,sid,'assistant','Previously persisted pause',{status:'paused',pauseReason:'evidence_not_attempted',chatTicketId:ticket.id,chatAttemptId:ticket.attemptId});
 await page.evaluate(({gid,requestId})=>sessionStorage.setItem('nori.runningChat',JSON.stringify({gid,requestId})),{gid:g.id,requestId});
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.getElementById('messages').textContent.includes('Previously persisted pause')&&document.getElementById('pauseBtn').hidden&&!document.getElementById('modelProvider').disabled);
 const fixed=(await fetch(base+'/api/groups/'+g.id+'/chat/requests/'+requestId).then(r=>r.json())).ticket;assert.equal(fixed.status,'paused');assert.equal(fixed.assistantId,answer.id);
 assert.equal(rounds,3,'reload/reconciliation must not replay a model request');assert.deepEqual(errors,[]);
 console.log('NORI_PAUSED_TICKET_UI_RECONCILIATION_PASS');
}finally{await browser?.close();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150})}