import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const projectDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const chromium=process.env.NORI_CHROMIUM_PATH||
  path.join(projectDir,'Runtime','Browsers','chromium-1255','chrome-win64','chrome.exe');
if(!fs.existsSync(chromium)){
  console.error('Set NORI_CHROMIUM_PATH to a Chromium/Chrome executable to run this browser smoke test.');
  process.exitCode=2;
}else{
  await run().catch(error=>{console.error(error);process.exitCode=1;});
}

async function run(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-archive-browser-'));
  const profile=path.join(root,'profile'),downloads=path.join(root,'downloads');
  fs.mkdirSync(downloads,{recursive:true});
  let app,chrome,ws,cdp;
  try{
    const backend={
      base:'mock://group-archive-browser',
      models:async()=>[{id:'browser-test-model',name:'Browser test model'}],
      visionAvailable:async()=>true,
      chat:async()=>'Attachment received and saved.'
    };
    app=createApp({
      dataDir:path.join(root,'data'),
      attachmentRuntimeDir:path.join(root,'runtime','attachments'),
      enableUnderstandingLifecycle:false,
      enableAutomaticMemory:false,
      modelBackend:backend
    });
    await new Promise((resolve,reject)=>{
      app.server.once('error',reject);
      app.server.listen(0,'127.0.0.1',resolve);
    });
    const origin='http://127.0.0.1:'+app.server.address().port;
    const first=app.store.createGroup('Archive Browser Primary');
    const second=app.store.createGroup('Archive Browser Secondary');
    const session=app.store.createSession(first.id,'Archive Browser Session','browser-test-model');
    const sessionUrl=origin+'/api/groups/'+first.id+'/sessions/'+session.id;
    const filename='group-archive-browser-smoke.txt';
    const expected='Group Archive browser preview and download verification.';

    const upload=await fetch(sessionUrl+'/attachments',{
      method:'POST',
      headers:{'Content-Type':'text/plain','X-Nori-Filename':encodeURIComponent(filename)},
      body:expected
    });
    assert.equal(upload.status,201,'test attachment should upload');
    const {attachment}=await upload.json();
    const groupDir=path.join(app.store.baseDir,'Attachments',fs.readdirSync(path.join(app.store.baseDir,'Attachments')).find(name=>name.endsWith('--'+first.id)));
    const outputName='group-output-browser-smoke.txt';
    const outputExpected='Generated Output remains downloadable after Session deletion.';
    const outputDir=path.join(groupDir,session.id,'Output',crypto.randomUUID());
    fs.mkdirSync(outputDir,{recursive:true});
    fs.writeFileSync(path.join(outputDir,outputName),outputExpected);
    const chat=await fetch(sessionUrl+'/chat',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({requestId:crypto.randomUUID(),content:'',attachmentIds:[attachment.id],useTools:false})
    });
    assert.equal(chat.status,200,'attachment should be submitted in Chat');
    assert.match(await chat.text(),/event: done/,'Chat should finish and persist its message');

    const port=await freePort();
    chrome=spawn(chromium,[
      '--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
      '--no-first-run','--no-default-browser-check','--remote-debugging-port='+port,
      '--user-data-dir='+profile,'about:blank'
    ],{stdio:'ignore',windowsHide:true});
    let page;
    for(let i=0;i<100;i++){
      try{
        const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
        page=targets.find(target=>target.type==='page');
        if(page?.webSocketDebuggerUrl)break;
      }catch{}
      await delay(100);
    }
    assert.ok(page?.webSocketDebuggerUrl,'Chromium DevTools endpoint should expose a page target');
    ws=new WebSocket(page.webSocketDebuggerUrl);
    await once(ws,'open');
    cdp=createCdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    await cdp.send('Page.navigate',{url:origin});
    await waitFor(async()=>await evaluate(cdp,
      "!!document.querySelector('#groups .groupTitle') && !document.querySelector('#groupArchive') && !document.querySelector('#groupOutputs')"),
      'Nori should load the selected Group and keep Group file panels out of the composer');

    const initialGroup=await evaluate(cdp,"document.querySelector('#groups')?.innerText||''");
    assert.match(initialGroup,/Archive Browser Primary/,'primary Group should be selected');
    await evaluate(cdp,"(()=>{if(!document.querySelector('#groups .groupFilesButton'))document.querySelector('#groups .sessionDisclosure').click();document.querySelector('#groups .groupFilesButton').click();})()");
    await waitFor(async()=>await evaluate(cdp,
      "document.querySelector('#dialog').open && document.querySelector('#dialogTitle').textContent.includes('Group Files') && document.querySelector('#groupFilesArchiveList')?.innerText.includes('ยังไม่มีไฟล์ที่เก็บไว้ใน Group Archive')"),
      'Group Files popup should show the empty archived attachments section');
    await waitFor(async()=>await evaluate(cdp,
      "!!document.querySelector('#groupFilesOutputsList .attachmentCard')"),
      'live Session Output should render in the Group Files popup');
    const liveOutput=await evaluate(cdp,"({name:document.querySelector('#groupFilesOutputsList .attachmentCard strong')?.textContent,status:document.querySelector('#groupFilesOutputsList .attachmentCard small')?.textContent})");
    assert.equal(liveOutput.name,outputName);
    assert.match(liveOutput.status,/Session ที่ยังอยู่/,'live Output should be identified as owned by an active Session');

    const deletion=await fetch(sessionUrl,{
      method:'DELETE',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({permanent:true,confirmTitle:session.title})
    });
    assert.equal(deletion.status,200,'source Session should delete permanently');
    const archive=await fetch(origin+'/api/groups/'+first.id+'/attachments').then(r=>r.json());
    assert.equal(archive.attachments.length,1,'Group archive should retain the sent attachment');
    assert.ok(archive.attachments[0].downloadUrl&&archive.attachments[0].viewUrl,
      'archive metadata should expose download and view URLs');
    const outputs=await fetch(origin+'/api/groups/'+first.id+'/outputs').then(r=>r.json());
    assert.equal(outputs.outputs.length,1,'Group Output API should discover archived generated files');
    assert.equal(outputs.outputs[0].archived,true);
    assert.equal(outputs.outputs[0].name,outputName);

    await evaluate(cdp,"document.querySelector('#dialogClose').click();document.querySelector('#groups .groupFilesButton').click()");
    await waitFor(async()=>await evaluate(cdp,
      "!!document.querySelector('#groupFilesArchiveList .attachmentCard')"),
      'retained attachment card should render in the Group Files popup');
    const card=await evaluate(cdp,"({name:document.querySelector('#groupFilesArchiveList .attachmentCard strong')?.textContent,href:document.querySelector('#groupFilesArchiveList .attachmentDownload')?.href})");
    assert.equal(card.name,filename,'archive card should show the original filename');
    assert.ok(card.href.endsWith('/download'),'archive card should expose a download link');

    await evaluate(cdp,"document.querySelector('#groupFilesArchiveList .attachmentDetail > summary').click()");
    await waitFor(async()=>await evaluate(cdp,
      "document.querySelector('#groupFilesArchiveList .attachmentDocument')?.textContent||''")===expected,
      'attachment preview should show the exact retained text');

    await evaluate(cdp,"document.querySelector('#groupFilesArchiveList .attachmentDownload').click()");
    let downloaded;
    for(let i=0;i<100;i++){
      const files=fs.readdirSync(downloads).filter(name=>!name.endsWith('.crdownload'));
      if(files.includes(filename)){downloaded=path.join(downloads,filename);break;}
      await delay(100);
    }
    assert.ok(downloaded,'clicking the archive download link should create a downloaded file');
    assert.equal(fs.readFileSync(downloaded,'utf8'),expected,'downloaded bytes should match the original attachment');
    await waitFor(async()=>await evaluate(cdp,
      "!!document.querySelector('#groupFilesOutputsList .attachmentCard')"),
      'archived generated Output should remain visible in the Group Files popup');
    const outputCard=await evaluate(cdp,"({name:document.querySelector('#groupFilesOutputsList .attachmentCard strong')?.textContent,href:document.querySelector('#groupFilesOutputsList .attachmentDownload')?.href})");
    assert.equal(outputCard.name,outputName,'Group Output panel should show the generated filename');
    const archivedOutputStatus=await evaluate(cdp,"document.querySelector('#groupFilesOutputsList .attachmentCard small')?.textContent||''");
    assert.match(archivedOutputStatus,/Session ที่ลบแล้ว/,'retained Output should be identified as archived after Session deletion');
    await evaluate(cdp,"document.querySelector('#groupFilesOutputsList .attachmentDownload').click()");
    let outputDownload;
    for(let i=0;i<100;i++){
      const files=fs.readdirSync(downloads).filter(name=>!name.endsWith('.crdownload'));
      if(files.includes(outputName)){outputDownload=path.join(downloads,outputName);break;}
      await delay(100);
    }
    assert.ok(outputDownload,'clicking Group Output download should create a file');
    assert.equal(fs.readFileSync(outputDownload,'utf8'),outputExpected,'downloaded Group Output bytes should match the generated file');

    await evaluate(cdp,"document.querySelector('#dialogClose').click()");
    await evaluate(cdp,"(()=>{const section=[...document.querySelectorAll('.groupSection')].find(item=>item.innerText.includes('Archive Browser Secondary'));const disclosure=section?.querySelector('.sessionDisclosure');if(!disclosure)throw new Error('secondary Group disclosure was not found');disclosure.click();})()");
    await waitFor(async()=>await evaluate(cdp,
      "!![...document.querySelectorAll('.groupSection')].find(item=>item.innerText.includes('Archive Browser Secondary'))?.querySelector('.groupFilesButton')"),
      'secondary Group should expose its own Group Files entry');
    await evaluate(cdp,"(()=>{const section=[...document.querySelectorAll('.groupSection')].find(item=>item.innerText.includes('Archive Browser Secondary'));section.querySelector('.groupFilesButton').click();})()");
    await waitFor(async()=>await evaluate(cdp,
      "document.querySelector('#dialog').open && document.querySelector('#groupFilesArchiveList')?.innerText.includes('ยังไม่มีไฟล์ที่เก็บไว้ใน Group Archive') && document.querySelector('#groupFilesOutputsList')?.innerText.includes('ยังไม่มีไฟล์ที่สร้างใน Group')"),
      'the second Group should show its own empty Archive and Output lists');

    console.log(JSON.stringify({
      success:true,
      checks:[
        'empty archive state',
        'retained attachment after Session deletion',
        'archive card and original filename',
        'browser preview content',
        'browser attachment download click and byte verification',
        'live Session Output listing',
        'Group Output listing after Session deletion',
        'browser generated Output download click and byte verification',
        'Group Files opens another Group-owned isolated Archive and Output lists',
        'second Group empty archive and Output isolation'
      ],
      downloadedBytes:fs.statSync(downloaded).size
    },null,2));
  }finally{
    try{ws?.close();}catch{}
    if(chrome?.pid){
      if(process.platform==='win32'){
        const command="$profile='"+profile.replace(/'/g,"''")+"'; $roots=Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -like ('*'+$profile+'*') -and $_.CommandLine -notmatch '--type=' }; foreach($item in $roots){ taskkill /PID $item.ProcessId /T /F | Out-Null }";
        spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{stdio:'ignore',windowsHide:true});
        await delay(500);
      }else{
        try{chrome.kill('SIGTERM');}catch{}
      }
    }
    if(app){
      app.server.closeAllConnections();
      await new Promise(resolve=>app.server.close(()=>resolve()));
      await app.autoRollover.close();
      await app.groupContinuity.close();
      await app.memory.close();
    }
    try{fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:150});}
    catch(error){console.error('Temporary browser profile cleanup deferred:',error.message);}
  }
}

function createCdp(socket){
  let nextId=0;
  const pending=new Map();
  socket.addEventListener('message',event=>{
    let message;
    try{message=JSON.parse(event.data);}catch{return;}
    if(!message.id)return;
    const entry=pending.get(message.id);
    if(!entry)return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if(message.error)entry.reject(new Error(message.error.message||'CDP command failed'));
    else entry.resolve(message.result||{});
  });
  return {
    send(method,params={}){
      const id=++nextId;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method));},15000);
        pending.set(id,{resolve,reject,timer});
        socket.send(JSON.stringify({id,method,params}));
      });
    }
  };
}
async function evaluate(cdp,expression){
  const result=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||
    result.exceptionDetails.text||'Browser evaluation failed');
  return result.result?.value;
}
async function waitFor(predicate,message){
  for(let i=0;i<100;i++){
    if(await predicate())return;
    await delay(100);
  }
  throw new Error('Timed out: '+message);
}
async function freePort(){
  const server=net.createServer();
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}
function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
