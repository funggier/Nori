import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';
const runtime=process.env.NORI_TEST_BROWSER_DIR||path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('CONTEXT_HANDOFF_UI_SKIPPED browser runtime not installed');process.exit(0)}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-context-handoff-ui-'));
let stopObserved=false,reloadCalls=0;
const reloadAnswer=Promise.withResolvers();
const model={base:'fake://',async models(){return[{id:'mock-model',name:'Mock Model'}]},
  async chat(input){
    if(input.format?.properties?.interpretation)return JSON.stringify({
      interpretation:'The user asks for the current task goal from the saved handoff context.',
      goal:'Answer the question using the handoff summary.',
      context:'A prior session was handed off; no tool use is needed.',
      uncertainty:'None.',
      approach:'Read the handoff summary and answer concisely.',
      continuation:false,answerFirst:true,evidenceRequired:false,workIntent:'conversation'
    });
    if(input.format?.properties?.intent)return JSON.stringify({intent:'resume',taskLabel:'task_1'});
    if(input.returnMessage)return {content:'No additional observation in this fixture',tool_calls:[]};
    if(input.messages.at(-1)?.content==='Reload this response'){
      reloadCalls++;
      return reloadAnswer.promise;
    }
    if(input.messages.at(-1)?.content==='Stop this response'){
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error('Core did not stop the test response')),20000);
        const stopped=()=>{clearTimeout(timeout);resolve();};
        if(input.signal.aborted)stopped();
        else input.signal.addEventListener('abort',stopped,{once:true});
      });
      stopObserved=true;
      throw new Error('Stopped test response');
    }
    const unresolved=input.messages.find(message=>message.role==='system'&&message.content.includes('ยังยืนยันผลคำสั่ง'));
    if(unresolved)return unresolved.content;
    input.onUsage?.({promptTokens:333,completionTokens:9});
    return 'Handoff context accepted';
  }};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:model,enableUnderstandingLifecycle:false});
let context;
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+app.server.address().port;
 context=await chromium.launchPersistentContext(path.join(dir,'BrowserProfile'),{
   headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions']
 });
 const page=context.pages()[0]||await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.locator('#addGroup').click();
 await page.locator('#groupName').fill('Safe Handoff UI');
 await page.locator('#dialogSave').click();
 const gid=app.store.listGroups().find(x=>x.name==='Safe Handoff UI').id;
 app.store.createSession(gid,'Original','mock-model');
 await page.reload({waitUntil:'domcontentloaded'});
 const prior=app.store.listSessions(gid);
 const source=prior[0];
 await page.locator('#contextUsage').click();
 await page.locator('#contextWindowInput').fill('8192');
 await page.locator('#dialogSave').click();
 await page.locator('#dialog').waitFor({state:'hidden'});
 if(app.store.getSession(gid,source.id).contextWindow!==8192)throw Error('Context budget not stored');
 await page.locator('#workspaceMenu').click();
 if(await page.locator('#durableTasks').count())throw Error('Task management is still visible');
 await page.locator('#handoffSession').click();
 await page.locator('#handoffSummary').fill('User confirmed goal and scope for next session');
 await page.locator('#dialogSave').click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent.includes('ต่อจาก'),null,{timeout:10000});
 const sessions=app.store.listSessions(gid);
 if(sessions.length!==prior.length+1)throw Error('Handoff must create exactly one new Session: '+JSON.stringify({before:prior.length,sessions:sessions.map(s=>({id:s.id,title:s.title})),toast:await page.locator('#toast').innerText(),crumb:await page.locator('#crumbSession').innerText()}));
 const target=sessions.find(s=>s.handoff?.sourceSessionId===source.id&&!prior.some(p=>p.id===s.id));
 if(!target)throw Error('Handoff target missing');
 if(app.store.messages(gid,target.id).length)throw Error('Prior messages leaked into new Session');
 if(app.durable.list(gid).length)throw Error('A summary-only handoff created a work ledger');
 await page.locator('#agentTools').uncheck();
 await page.locator('#messageInput').fill('What is the task goal?');
 await page.locator('#sendBtn').click();
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor({timeout:15000});
 const final=app.store.getSession(gid,target.id);
 if(final.lastUsage?.promptTokens!==333)throw Error('Actual provider tokens not persisted after new Session chat');

 const send=page.locator('#sendBtn');
 const admitted=page.waitForResponse(r=>r.url().endsWith('/'+target.id+'/chat')&&r.request().method()==='POST');
 await page.locator('#messageInput').fill('Stop this response');
 await send.click();
 if(!(await admitted).ok())throw Error('Core did not admit the test response');
 const stop=page.getByRole('button',{name:'หยุดการตอบ',exact:true});
 await stop.waitFor();
 await page.locator('#messageInput').fill('Follow-up in the same Session');
 await page.getByRole('button',{name:'ส่งข้อความระหว่างทำงาน',exact:true}).waitFor();
 await page.locator('#messageInput').fill('');
 const stopping=page.waitForResponse(r=>r.url().includes('/chat/requests/')&&r.url().endsWith('/stop'));
 await stop.click();
 if(!(await (await stopping).json()).stopped)throw Error('Core did not acknowledge Stop');
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor({timeout:15000});
 if(!stopObserved||app.store.messages(gid,target.id).at(-1)?.status!=='interrupted')
   throw Error('Stop button did not interrupt the active model response');
 const historyFailure='Temporary history request failure';
 await page.route(new RegExp('/sessions/'+target.id+'/messages\\?limit=80$'),route=>
  route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:historyFailure})}),{times:1});
 await page.locator('#messageInput').fill('Follow-up in the same Session');
 await send.click();
 await page.locator('#toast').getByText(historyFailure,{exact:true}).waitFor();
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor({timeout:15000});
 const afterStop=app.store.messages(gid,target.id);
 const follows=afterStop.filter(message=>message.role==='user'&&message.content==='Follow-up in the same Session');
 if(follows.length!==1||afterStop.at(-1)?.status!=='complete'||app.store.listSessions(gid).length!==sessions.length)
   throw Error('The composer must send the next message once in the same Session after Stop');
 await page.getByText('Follow-up in the same Session',{exact:true}).waitFor({timeout:5000});
 await page.getByText(afterStop.at(-1).content,{exact:true}).last().waitFor({timeout:5000});
 if(!await page.locator('#messageInput').isEnabled())
   throw Error('A failed history reload disabled the current transcript');

 const reloadAdmitted=page.waitForResponse(r=>r.url().endsWith('/'+target.id+'/chat')&&r.request().method()==='POST');
 await page.locator('#messageInput').fill('Reload this response');
 await send.click();
 await reloadAdmitted;
 await page.reload({waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'หยุดการตอบ',exact:true}).waitFor({timeout:15000});
 reloadAnswer.resolve('Answer restored from the same Ticket');
 await page.getByText('Answer restored from the same Ticket',{exact:true}).waitFor({timeout:15000});
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor({timeout:15000});
 if(reloadCalls!==1)throw Error('Reload reissued the model call');

 const t=app.durable.create(gid,{goal:'Confirm previous browser action',sessionId:target.id});
 app.store.bindAutomaticTask(gid,target.id,t.id);
 const taskRun=app.durable.startTurn(gid,t.id,target.id);
 const action=app.durable.beforeAction(gid,t.id,taskRun.runId,
  {pluginId:'WebAccess',toolName:'web_browser_click',args:{selector:'.fixture'},risk:'website-interaction'});
 app.durable.actionState(gid,t.id,taskRun.runId,action.id,'dispatching');
 app.durable.actionState(gid,t.id,taskRun.runId,action.id,'uncertain');
 app.durable.finishTurn(gid,t.id,taskRun.runId,{result:'interrupted'});
 const receipt=page.getByText(/ยังยืนยันผลคำสั่ง 1 รายการของงาน “Confirm previous browser action” ไม่ได้ \(#1 WebAccess \/ web_browser_click\)/);
 await page.locator('#agentTools').check();
 await page.locator('#messageInput').fill('ทำต่อครับ');
 const recovery=page.waitForResponse(r=>r.url().endsWith('/'+target.id+'/chat')&&r.request().method()==='POST');
 await send.click();
 if(!(await recovery).ok())throw Error('The evidence check did not start through Chat');
 await receipt.waitFor({timeout:15000});
 const actions=app.durable.get(gid,t.id).actions;
 if(actions.length!==1||actions[0].id!==action.id||actions[0].status!=='uncertain')
   throw Error('Evidence check must preserve the unresolved browser receipt without replay');
 await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor({timeout:15000});
 if(await page.locator('#messageInput').inputValue())throw Error('Recorded request was restored as an unsent draft');
 await page.locator('#messageInput').fill('Unsent draft survives refresh');
 await page.locator('#attachmentPicker').setInputFiles({name:'durable-draft.txt',mimeType:'text/plain',buffer:Buffer.from('Attachment draft survives refresh')});
 await page.locator('#composerAttachments .composerAttachmentStatus').filter({hasText:'อัปโหลดแล้ว'}).waitFor({timeout:10000});
 app.store.appendAgentEvent(gid,target.id,{event:'agent_step',summary:'Persisted agent milestone'});
 const unrelated=app.store.createSession(gid,'Unrelated newer Session','mock-model');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.getByText('ทำต่อครับ',{exact:true}).waitFor({timeout:15000});
 await receipt.waitFor({timeout:15000});
 if((await page.locator('#crumbSession').innerText())!==target.title)throw Error('The selected Session was not restored after refresh');
 if(await page.locator('#messageInput').inputValue()!=='Unsent draft survives refresh')throw Error('The unsent composer draft was not restored after refresh');
 await page.locator('#composerAttachments .composerAttachment').filter({hasText:'durable-draft.txt'}).waitFor({timeout:10000});
 await page.locator('#activityEntries .activityEntry').filter({hasText:'Persisted agent milestone'}).waitFor({timeout:10000});
 await page.locator('.workProgress').filter({hasText:'Confirm previous browser action'}).waitFor({timeout:10000});
 await page.locator('#composerAttachments .attachmentRemove').click();
 const stagedAfterRemove=await fetch(url+'/api/groups/'+gid+'/sessions/'+target.id+'/attachments').then(response=>response.json());
 if(stagedAfterRemove.attachments.length)throw Error('Removing a restored draft did not delete its staged Core attachment');
 if(await page.locator('#contextHandoffCount').innerText()!=='Context handoffs: 1')
   throw Error('Context handoff counter did not survive a full page reload');
 // Drafts are scoped to the exact Group/Session and must not bleed across Sessions.
 await page.locator('.sessionDisclosure').click();
 await page.locator('.sessionItem').filter({hasText:unrelated.title}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Unrelated newer Session');
 if(await page.locator('#messageInput').inputValue())throw Error('A different Session inherited another Session draft');
 await page.locator('#messageInput').fill('Draft belongs to unrelated Session');
 await page.locator('.sessionItem').filter({hasText:target.title}).click();
 await page.waitForFunction(title=>document.querySelector('#crumbSession')?.textContent===title,target.title);
 if(await page.locator('#messageInput').inputValue()!=='Unsent draft survives refresh')throw Error('Switching Sessions lost the original Session draft');
 await page.locator('.sessionItem').filter({hasText:unrelated.title}).click();
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Unrelated newer Session');
 if(await page.locator('#messageInput').inputValue()!=='Draft belongs to unrelated Session')throw Error('The second Session draft was not isolated');
 await page.locator('.sessionItem').filter({hasText:target.title}).click();
 await page.waitForFunction(title=>document.querySelector('#crumbSession')?.textContent===title,target.title);
 // Deleting the selected Session must safely fall back to an extant Session.
 const deleted=await fetch(url+'/api/groups/'+gid+'/sessions/'+target.id,{method:'DELETE',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({confirmTitle:target.title,permanent:true})});
 if(!deleted.ok)throw Error('Could not exercise deleted-Session fallback: '+await deleted.text());
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Unrelated newer Session',null,{timeout:10000});
 if(await page.locator('#messageInput').inputValue()!=='Draft belongs to unrelated Session')throw Error('Deleted-Session fallback did not restore the surviving Session draft');
 await page.setViewportSize({width:390,height:800});
 const mobile=await page.evaluate(()=>({viewport:innerWidth,docWidth:document.documentElement.scrollWidth,
   actionsClient:document.querySelector('#topbar .topActions').clientWidth,
   actionsScroll:document.querySelector('#topbar .topActions').scrollWidth}));
 if(mobile.docWidth>mobile.viewport+1)throw Error('Mobile UI horizontal document overflow '+JSON.stringify(mobile));
 if(errors.length)throw Error('Browser JavaScript errors: '+errors.join('; '));
 console.log('CONTEXT_HANDOFF_UI_REAL '+JSON.stringify({success:true,contextWindow:final.contextWindow,
   sessionCount:sessions.length,taskControlsRemoved:true,priorMessagesCopied:0,
   actionsReplayed:0,ollamaReportedPromptTokens:final.lastUsage.promptTokens,
   stoppedFromSendButton:true,draftPreserved:true,sameSessionFollowUp:true,restoredTicketWithoutReplay:true,evidenceOutcomeSurvivesReload:true,
   workProgressSurvivesReload:true,contextHandoffCount:1}));
}finally{
 reloadAnswer.resolve('Answer restored from the same Ticket');
 if(context)await context.close().catch(()=>{});
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
