import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

// Run on Windows: $env:NORI_RUN_BROWSER_E2E='1'; node --test tests/safe-suspension-browser-integration.test.js
// Set NORI_TEST_CHROME_BINARY when Chrome is installed outside Program Files.

const projectRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const chromeBinary=process.env.NORI_TEST_CHROME_BINARY||
  path.join(process.env.ProgramFiles||'C:\\Program Files','Google','Chrome','Application','chrome.exe');
const skipReason=process.env.NORI_RUN_BROWSER_E2E!=='1'
  ?'Set NORI_RUN_BROWSER_E2E=1 to run the isolated real-browser integration test'
  :process.platform!=='win32'?'LocalComputer browser integration requires Windows'
  :!fs.existsSync(chromeBinary)?'Chrome binary not found; set NORI_TEST_CHROME_BINARY':false;

const analysis={
  interpretation:'Create one fixture file, but wait for operator approval before writing',
  goal:'Prepare a LocalComputer write_file operation and pause safely before dispatch',
  context:'LocalComputer is enabled in Ask mode',
  uncertainty:'The write operation has not been approved or dispatched',
  approach:'Discover LocalComputer, inspect its skill and live schema, prepare write_file, then wait for approval',
  continuation:false
};
const scriptedCalls=[
  ['nori_find_plugins',{query:'LocalComputer'}],
  ['nori_read_skill',{pluginId:'LocalComputer'}],
  ['nori_find_tools',{pluginId:'LocalComputer',query:'write_file'}],
  ['nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:null}]
];

function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function waitFor(read,label,timeoutMs=15000){
  const deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    const value=await read();
    if(value)return value;
    await delay(60);
  }
  throw new Error('Timed out waiting for '+label);
}
async function closeApp(app){
  if(!app)return;
  if(app.server?.listening)await new Promise(resolve=>app.server.close(resolve));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools',
    'creativeTools','webTools','epiweaveBroker','workspaceKnowledge','processObserver','chatTickets'])
    await app[key]?.close?.();
}
function toolText(result){
  return (result?.result?.content||[]).filter(item=>item.type==='text').map(item=>item.text||'').join('\n');
}
async function invokeLocalComputer(broker,groupId,name,args){
  const prepared=await broker.prepare(groupId,name,args);
  const result=await broker.execute(groupId,prepared.ticketId,true);
  const text=toolText(result);
  assert.equal(result.success,true,name+' failed: '+text);
  try{return JSON.parse(text);}catch{return text;}
}
function snapshotText(snapshot){
  return typeof snapshot==='string'?snapshot:JSON.stringify(snapshot);
}

test('Browser E2E: scripted model reaches LocalComputer Ask approval, Pause persists checkpoint and fences dispatch',
  {timeout:90000,skip:skipReason},async t=>{
    const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-safe-suspension-browser-'));
    const dataDir=path.join(temp,'Data');
    const blockedWritePath=path.join(temp,'must-not-be-created.txt');
    const phases=[],actionCalls=[];
    let app=null,reopened=null,browserBroker=null,browserSessionId=null,group=null,navigationServer=null;
    const backend={
      base:'mock://safe-suspension-browser',
      models:async()=>[{id:'mock',name:'Scripted Browser Fixture'}],
      chat:async options=>{
        const system=options.messages[0]?.content??'';
        if(system.includes('pre-action Understanding Analysis module')){
          phases.push('analysis');
          return JSON.stringify(analysis);
        }
        if(system.includes('Maintain the CURRENT understanding')){
          phases.push('consolidation');
          return JSON.stringify({
            summary:'Paused while LocalComputer write_file was awaiting Ask approval; no dispatch occurred',
            nextSteps:['Continue only after a new explicit user request'],
            userQuotes:[]
          });
        }
        phases.push('action');
        options.onThinking?.('Provider-exposed Thinking: verifying the current action boundary before requesting approval. '+'x'.repeat(600));
        const completed=options.messages.filter(message=>message.role==='tool').length;
        const next=scriptedCalls[completed];
        assert.ok(next,'Unexpected scripted model action after '+completed+' tool results');
        actionCalls.push(next[0]);
        const args=next[0]==='nori_use_tool'
          ?{...next[1],arguments:{path:blockedWritePath,content:'This file must never be written'}}
          :next[1];
        return {content:'',tool_calls:[{function:{name:next[0],arguments:args}}]};
      }
    };

    t.after(async()=>{
      if(browserSessionId&&browserBroker&&group){
        try{await invokeLocalComputer(browserBroker,group.id,'browser_stop',{browser_session_id:browserSessionId});}
        catch{}
      }
      if(navigationServer?.listening)await new Promise(resolve=>navigationServer.close(resolve));
      await browserBroker?.close?.().catch(()=>{});
      await closeApp(reopened);
      await closeApp(app);
      fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:100});
    });

    app=createApp({
      dataDir,
      pluginDir:path.join(projectRoot,'Plugins'),
      webDir:path.join(projectRoot,'web'),
      attachmentRuntimeDir:path.join(temp,'Attachments'),
      modelBackend:backend,
      enableAutomaticMemory:false,
      enableUnderstandingLifecycle:true
    });
    group=app.store.createGroup('Deterministic Browser Safe Suspension');
    const session=app.store.createSession(group.id,'Approval Pause Checkpoint','mock');
    app.store.setPluginAccess(group.id,'LocalComputer',true,0);
    app.store.setPluginPermission(group.id,'LocalComputer','ask',1,true);

    // This second instance is the same real LocalComputer broker/adapter, kept
    // in scoped mode. It is used only by the test harness to drive its isolated
    // Chrome session; the model's write_file remains behind the app's Ask gate.
    browserBroker=createToolBroker({pluginDir:path.join(projectRoot,'Plugins'),store:app.store,unifiedPermission:false});
    await listenFetchSafe(app.server);
    const base='http://127.0.0.1:'+app.server.address().port;
    const sessionRoute=base+'/api/groups/'+group.id+'/sessions/'+session.id;
    const pendingUrl=sessionRoute+'/chat/pending';

    const browserUrl=base.replace('127.0.0.1','localhost');
    const started=await invokeLocalComputer(browserBroker,group.id,'browser_start',{
      browser:'chrome',
      url:browserUrl,
      headless:true,
      // The disposable test browser must reach the loopback UI server on Windows.
      options:{chrome_binary:chromeBinary,chrome_args:['--disable-features=NetworkServiceSandbox']}
    });
    browserSessionId=started?.session?.browser_session_id;
    assert.ok(browserSessionId,'The isolated managed Chrome session must start');
    const appProbe=await fetch(base);
    assert.equal(appProbe.status,200,'The relocated Nori UI server must respond before Browser navigation');
    await appProbe.body?.cancel();
    const tabsBeforeNavigation=await invokeLocalComputer(browserBroker,group.id,'browser_tabs',{browser_session_id:browserSessionId});
    const expectedOrigin=new URL(browserUrl).origin;
    assert.ok(tabsBeforeNavigation.result?.tabs?.some(tab=>{
      try{return new URL(tab.url).origin===expectedOrigin;}catch{return false;}
    }),'browser_start must expose the navigated page tab');

    const delayedImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==','base64');
    navigationServer=http.createServer((req,res)=>{
      if(req.url.startsWith('/slow-image.png')){
        setTimeout(()=>{
          if(res.destroyed)return;
          res.writeHead(200,{'content-type':'image/png','cache-control':'no-store'});
          res.end(delayedImage);
        },2500);
      }else if(req.url==='/slow'){
        res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
        res.end('<!doctype html><html><head><title>Delayed navigation</title></head><body><img src="/slow-image.png"></body></html>');
      }else{
        res.writeHead(404);res.end();
      }
    });
    await new Promise((resolve,reject)=>{
      navigationServer.once('error',reject);
      navigationServer.listen(0,'127.0.0.1',resolve);
    });
    const navigationUrl='http://127.0.0.1:'+navigationServer.address().port+'/slow';
    const interactiveStarted=Date.now();
    const interactive=await invokeLocalComputer(browserBroker,group.id,'browser_navigate',{
      browser_session_id:browserSessionId,url:navigationUrl,wait:'interactive',timeout_ms:10000
    });
    const interactiveElapsed=Date.now()-interactiveStarted;
    assert.equal(interactive.result?.ready_state,'interactive',
      'wait=interactive must report the newly navigated document, not the previous page');
    assert.ok(interactiveElapsed<2200,
      `wait=interactive should return before the delayed image completes (elapsed=${interactiveElapsed} ms)`);

    const completeStarted=Date.now();
    const complete=await invokeLocalComputer(browserBroker,group.id,'browser_navigate',{
      browser_session_id:browserSessionId,url:navigationUrl,wait:'complete',timeout_ms:10000
    });
    const completeElapsed=Date.now()-completeStarted;
    assert.equal(complete.result?.ready_state,'complete');
    assert.ok(completeElapsed>=2200,
      `wait=complete must wait for the delayed image (elapsed=${completeElapsed} ms)`);

    const restored=await invokeLocalComputer(browserBroker,group.id,'browser_navigate',{
      browser_session_id:browserSessionId,url:browserUrl,wait:'complete',timeout_ms:10000
    });
    assert.equal(restored.result?.ready_state,'complete');
    assert.equal(new URL(restored.result.url).origin,expectedOrigin);
    await new Promise(resolve=>navigationServer.close(resolve));
    navigationServer=null;

    const initialSnapshot=await waitFor(async()=>{
      try{
        const snapshot=await invokeLocalComputer(browserBroker,group.id,'browser_snapshot',{
          browser_session_id:browserSessionId,
          target:'#messageInput',
          max_chars:30000,
          mode:'dom',
          include_state:true
        });
        return snapshotText(snapshot).includes('messageInput')&&snapshot.result?.state?.disabled===false?snapshot:null;
      }catch{return null;}
    },'Nori UI composer in the isolated browser');
    assert.equal(initialSnapshot.result?.state?.disabled,false,'Composer must be enabled before sending');

    await invokeLocalComputer(browserBroker,group.id,'browser_type',{
      browser_session_id:browserSessionId,
      target:'#messageInput',
      text:'Please create the harmless fixture file now, but ask me before writing it.',
      clear:true
    });
    await invokeLocalComputer(browserBroker,group.id,'browser_click',{
      browser_session_id:browserSessionId,
      target:'#sendBtn'
    });

    const approval=await waitFor(async()=>{
      const response=await fetch(pendingUrl);
      if(!response.ok)return null;
      const value=await response.json();
      return value.pending?{...value,requestId:value.activeChat?.requestId}:null;
    },'the real pending LocalComputer Ask approval');
    assert.equal(approval.pending.toolName,'write_file');
    assert.equal(approval.pending.plugin,'Local Computer');
    const thinkingTimeline=await waitFor(async()=>{
      try{
        const snapshot=await invokeLocalComputer(browserBroker,group.id,'browser_snapshot',{
          browser_session_id:browserSessionId,target:'details.modelThinking',max_chars:12000,mode:'dom'
        });
        return snapshotText(snapshot).includes('Model Thinking')?snapshot:null;
      }catch{return null;}
    },'Provider-exposed Thinking in the Conversation Timeline');
    assert.match(snapshotText(thinkingTimeline),/Provider-exposed Thinking/);
    await invokeLocalComputer(browserBroker,group.id,'browser_navigate',{
      browser_session_id:browserSessionId,url:browserUrl,wait:'complete',timeout_ms:10000
    });
    const restoredThinking=await waitFor(async()=>{
      try{
        const snapshot=await invokeLocalComputer(browserBroker,group.id,'browser_snapshot',{
          browser_session_id:browserSessionId,target:'details.modelThinking',max_chars:12000,mode:'dom'
        });
        return snapshotText(snapshot).includes('Model Thinking')?snapshot:null;
      }catch{return null;}
    },'durable Thinking restored after browser refresh');
    assert.match(snapshotText(restoredThinking),/Provider-exposed Thinking/);
    assert.ok(approval.requestId,'The active chat request ID must be observable');

    const approvalUi=await waitFor(async()=>{
      const snapshot=await invokeLocalComputer(browserBroker,group.id,'browser_snapshot',{
        browser_session_id:browserSessionId,
        max_chars:30000,
        mode:'dom',
        include_state:true
      });
      const text=snapshotText(snapshot);
      return text.includes('write_file')&&text.includes('อนุญาตครั้งนี้')&&text.includes('ไม่อนุญาต')
        ?{snapshot,text}:null;
    },'the browser approval card');
    assert.match(approvalUi.text,/พัก/,'The Pause control must be available while approval is pending');

    const ticketUrl=base+'/api/groups/'+group.id+'/chat/requests/'+approval.requestId;
    const before=await (await fetch(ticketUrl)).json();
    assert.equal(before.ticket.status,'running');

    await invokeLocalComputer(browserBroker,group.id,'browser_click',{
      browser_session_id:browserSessionId,
      target:'#pauseBtn'
    });

    const lifecycle=await waitFor(async()=>{
      const value=await app.memory.lifecycleView(group.id);
      return value.current?.phase==='paused'&&value.current?.workCheckpoint?value:null;
    },'the persisted Safe Suspension checkpoint');
    const ticket=await waitFor(async()=>{
      const response=await fetch(ticketUrl);
      if(!response.ok)return null;
      const value=await response.json();
      return value.ticket?.status==='paused'?value.ticket:null;
    },'the paused Chat Ticket');
    assert.equal(ticket.reason,'user_pause');

    const afterPending=await (await fetch(pendingUrl)).json();
    assert.equal(afterPending.pending,null,'Pause must resolve and clear the pending approval');

    const pausedUi=await waitFor(async()=>{
      const snapshot=await invokeLocalComputer(browserBroker,group.id,'browser_snapshot',{
        browser_session_id:browserSessionId,
        max_chars:30000,
        mode:'dom',
        include_state:true
      });
      const text=snapshotText(snapshot);
      return text.includes('Execution Checkpoint saved')?{snapshot,text}:null;
    },'the browser checkpoint notice');
    assert.match(pausedUi.text,/Execution Checkpoint saved/);

    assert.deepEqual(actionCalls,[
      'nori_find_plugins','nori_read_skill','nori_find_tools','nori_use_tool'
    ]);
    assert.ok(phases.includes('analysis'));
    assert.equal(phases.includes('consolidation'),false,'Suspension must not run semantic consolidation');
    assert.equal(lifecycle.current.phase,'paused');
    assert.ok(lifecycle.current.workCheckpoint);
    assert.equal(lifecycle.current.workCheckpoint.effectIds.length,1,
      'The checkpoint should retain the blocked journal reference for reconciliation');
    assert.equal(lifecycle.recent[0].toolName,'write_file');
    assert.equal(lifecycle.recent[0].status,'blocked');
    assert.equal(lifecycle.recent[0].externalActionId,null,
      'The blocked LocalComputer action must have no external dispatch receipt');
    assert.ok(lifecycle.current.workCheckpoint.effectIds.includes(lifecycle.recent[0].id));
    assert.equal(lifecycle.unresolved.length,0);
    assert.equal((await app.memory.read(group.id)).revision,0);
    assert.equal(fs.existsSync(blockedWritePath),false,'The proposed write must never reach the filesystem');

    const auditPath=path.join(dataDir,'SessionGroups',group.id,'Tools','audit.jsonl');
    const audit=fs.existsSync(auditPath)
      ?fs.readFileSync(auditPath,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];
    assert.equal(audit.filter(entry=>entry.toolName==='write_file').length,0,
      'No LocalComputer write_file dispatch/audit receipt may exist');

    const browserStopped=await invokeLocalComputer(browserBroker,group.id,'browser_stop',{browser_session_id:browserSessionId});
    assert.equal(browserStopped.result?.stopped,true);
    assert.equal(browserStopped.result?.process_owned,true);
    assert.equal(browserStopped.result?.browser_shutdown_confirmed,true,
      `Owned Chrome process must fully exit before profile cleanup: ${JSON.stringify(browserStopped.result)}`);
    assert.equal(browserStopped.result?.profile_cleanup?.attempted,true);
    assert.equal(browserStopped.result?.profile_cleanup?.succeeded,true,
      `Managed Chrome profile must be removed after the isolated browser session stops: ${JSON.stringify(browserStopped.result)}`);
    assert.equal(browserStopped.result?.profile_cleanup?.residue_exists,false);
    browserSessionId=null;
    await browserBroker.close();
    browserBroker=null;
    await closeApp(app);
    app=null;

    reopened=createApp({
      dataDir,
      pluginDir:path.join(projectRoot,'Plugins'),
      webDir:path.join(projectRoot,'web'),
      attachmentRuntimeDir:path.join(temp,'Attachments'),
      modelBackend:backend,
      enableAutomaticMemory:false,
      enableUnderstandingLifecycle:true
    });
    const recovered=await reopened.memory.lifecycleView(group.id);
    assert.equal(recovered.current.phase,'paused');
    assert.ok(recovered.current.workCheckpoint,'Checkpoint must survive Core re-open');
    assert.equal(recovered.current.workCheckpoint.effectIds.length,1);
    assert.equal(recovered.recent[0].toolName,'write_file');
    assert.equal(recovered.recent[0].status,'blocked');
    assert.equal(recovered.recent[0].externalActionId,null);
  });
