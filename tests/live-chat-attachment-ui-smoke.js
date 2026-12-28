import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=path.resolve(import.meta.dirname,'..');
const browserRuntime=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');
if(!fs.existsSync(browserRuntime)){console.log('CHAT_ATTACHMENTS_UI_SKIPPED browser runtime not installed');process.exit(0);}
process.env.PLAYWRIGHT_BROWSERS_PATH=browserRuntime;
const attachmentRuntimeDir=process.env.NORI_TEST_ATTACHMENTS_RUNTIME||path.join(root,'Runtime','Attachments');
const hasViewers=fs.existsSync(path.join(attachmentRuntimeDir,'web','monaco','editor.js'))&&
  fs.existsSync(path.join(attachmentRuntimeDir,'web','pdfjs','build','pdf.mjs'));
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-attachments-ui-'));
const code='function answer() {\n  return 42;\n}\n';
const reply=['Generated document','',String.fromCharCode(96).repeat(3)+'javascript',code+String.fromCharCode(96).repeat(3)].join('\n');
const modelId='mock-attachments';
const largeCode='// source\nexport const beta = "ภาษาไทย";\n// '+'z'.repeat(1_005_020)+'\n// final line\n';
let generating=false,releaseBoundary,liveSignal,liveReview=false,liveAttachmentSeen=false;
const interrupted=Promise.withResolvers();
const app=createApp({dataDir:path.join(temp,'Data'),attachmentRuntimeDir,enableAutomaticMemory:false,modelBackend:{
  base:'mock://attachments-ui',
  models:async()=>[{id:modelId}],
  async chat(options){
    const system=options.messages[0]?.content??'';
    if(system.includes('pre-action Understanding Analysis module')){
      // Attachment preparation may append file text to the structured context.
      const context=typeof options.messages[1].content==='string'?options.messages[1].content:JSON.stringify(options.messages[1].content);
      const live=context.includes('"liveInputs"');
      if(live&&context.includes('"attachmentNames":["add-later.txt"]'))liveReview=true;
      return JSON.stringify({interpretation:'Review the current attachment request',goal:'Handle files in Chat',
        approach:'Read the attachments and publish the requested output',continuation:false,...(live?{liveInputAction:'revise'}:{})});
    }
    if(system.includes('Maintain the CURRENT understanding'))
      return JSON.stringify({summary:'The user is testing Chat attachments.',nextSteps:[],userQuotes:[]});
    const lastUser=options.messages.findLast(message=>message.role==='user');
    if(JSON.stringify(options.messages).includes('steer with the file'))liveAttachmentSeen=true;
    if(String(lastUser?.content).startsWith('Start work')&&!generating){
      generating=true;options.onThinking?.('Waiting for a live attachment');
      return new Promise(resolve=>{
        const finish=()=>resolve({content:'Previous work reached a safe round boundary',tool_calls:[]});releaseBoundary=finish;liveSignal=options.signal;
        if(options.signal.aborted)finish();
        else options.signal.addEventListener('abort',()=>{interrupted.resolve(true);finish();},{once:true});
      });
    }
    const toolResult=options.messages.at(-1)?.role==='tool';
    if(!toolResult)return {tool_calls:[{function:{name:'nori_create_text_attachment',
      arguments:{name:'fixture.md',content:'# Content generated in the session\n'}}}]};
    return {content:reply,tool_calls:[]};
  }
}});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVvQAAAAASUVORK5CYII=','base64');
const sound=Buffer.alloc(48);
sound.write('RIFF',0);sound.writeUInt32LE(40,4);sound.write('WAVEfmt ',8);sound.writeUInt32LE(16,16);
sound.writeUInt16LE(1,20);sound.writeUInt16LE(1,22);sound.writeUInt32LE(8000,24);sound.writeUInt32LE(16000,28);
sound.writeUInt16LE(2,32);sound.writeUInt16LE(16,34);sound.write('data',36);sound.writeUInt32LE(4,40);

function samplePdf(){
  const stream='BT /F1 18 Tf 27 51 Td (Portable PDF) Tj ET';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 184 90] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf='%PDF-1.4\n';
  const offsets=objects.map((object,index)=>{
    const offset=pdf.length;
    pdf+=(index+1)+' 0 obj\n'+object+'\nendobj\n';
    return String(offset).padStart(10,'0')+' 00000 n \n';
  });
  const start=pdf.length;
  pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.join('')+
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+start+'\n%%EOF\n';
  return Buffer.from(pdf);
}

let browser;
try{
  const group=app.store.createGroup('Attachments fixture');
  const session=app.store.createSession(group.id,'Attachment session',modelId);
  app.store.createSession(group.id,'Isolated session',modelId);
  assert.equal(app.store.autoRolloverSettings(group.id,session.id).enabled,true,'Core continuation always on');
  await listenFetchSafe(app.server);
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();const errors=[];
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+app.server.address().port);
  const selectFixture=async()=>{
    const disclosure=page.locator('.groupSection').filter({hasText:'Attachments fixture'}).locator('.sessionDisclosure');
    await disclosure.waitFor();
    if(await disclosure.getAttribute('aria-expanded')==='false')await disclosure.click();
    await page.locator('.sessionItem').filter({hasText:'Attachment session'}).click();
  };
  await selectFixture();
  const input=page.locator('#messageInput'),send=page.locator('#sendBtn');
  const picker=page.locator('#attachmentPicker'),drafts=page.locator('#composerAttachments');
  await page.waitForFunction(()=>!document.querySelector('#attachFiles')?.disabled);
  await picker.setInputFiles([
    {name:'sample.ts',mimeType:'text/plain',buffer:Buffer.from('export const answer:number = 42;\n')},
    {name:'remove-me.txt',mimeType:'text/plain',buffer:Buffer.from('discarded')},
    {name:'large.ts',mimeType:'text/plain',buffer:Buffer.from('\uFEFF'+largeCode,'utf16le').swap16()},
    ...(hasViewers?[{name:'sample.pdf',mimeType:'application/pdf',buffer:samplePdf()}]:[])
  ]);
  await drafts.getByRole('button',{name:'เอา remove-me.txt ออก'}).click();
  await input.evaluate((element,bytes)=>{
    const data=new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)],'image.png',{type:'image/png'}));
    element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },[...png]);
  await page.locator('#composer').evaluate((element,bytes)=>{
    const data=new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)],'clip.wav',{type:'audio/wav'}));
    element.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));
  },[...sound]);
  assert.equal(await drafts.locator('.composerAttachment').count(),hasViewers?5:4);
  assert.equal(await input.inputValue(),'');
  await send.click();
  const assistant=page.locator('.message.assistant').last();
  await assistant.getByText('fixture.md',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#sendBtn')?.getAttribute('aria-label')==='ส่งข้อความ');
  await assistant.getByRole('button',{name:'คัดลอกทั้งหมด'}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),code);
  const codeCard=page.locator('.message.user .attachmentCard').filter({hasText:'sample.ts'});
  await codeCard.getByText('ดูโค้ด').click();
  if(hasViewers){
    await assistant.locator('.monaco-editor').waitFor();
    await codeCard.locator('.monaco-editor').waitFor();
  }
  await page.evaluate(()=>Object.defineProperty(window,'isSecureContext',{configurable:true,value:false}));
  await codeCard.getByRole('button',{name:'คัดลอกทั้งหมด'}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),'export const answer:number = 42;\n');
  await page.evaluate(()=>Object.defineProperty(window,'isSecureContext',{configurable:true,value:true}));
  const largeCard=page.locator('.message.user .attachmentCard').filter({hasText:'large.ts'});
  await largeCard.getByText('ดูโค้ด').click();
  await largeCard.getByText('พรีวิวแสดงบางส่วน',{exact:false}).waitFor();
  await largeCard.getByRole('button',{name:'คัดลอกทั้งหมด'}).click();
  await largeCard.getByText('คัดลอกแล้ว',{exact:true}).waitFor();
  const digest=await page.evaluate(async()=>{
    const text=(await navigator.clipboard.readText()).replace(/\r\n/g,'\n');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))))
      .map(byte=>byte.toString(16).padStart(2,'0')).join('');
  });
  assert.equal(digest,createHash('sha256').update(largeCode).digest('hex'));
  const image=page.locator('.message.user img');
  await image.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.message.user img')?.naturalWidth===1);
  const audio=page.locator('.message.user audio');
  await audio.evaluate(element=>element.load());
  await page.waitForFunction(()=>Boolean(document.querySelector('.message.user audio')?.duration));
  const outputLink=await assistant.locator('.attachmentCard').filter({hasText:'fixture.md'}).locator('a').getAttribute('href');
  const output=await context.request.get(new URL(outputLink,page.url()).href);
  assert.equal(await output.text(),'# Content generated in the session\n');
  if(hasViewers){
    const pdfCard=page.locator('.message.user .attachmentCard').filter({hasText:'sample.pdf'});
    await pdfCard.getByText('เปิดตัวอย่าง').click();
    await pdfCard.getByText('หน้า 1 / 1',{exact:true}).waitFor();
    assert.equal(await pdfCard.locator('canvas').evaluate(canvas=>{
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      return pixels.some((value,index)=>index%4===0&&value<100);
    }),true);
  }
  await page.reload();
  await selectFixture();
  await page.getByText('fixture.md',{exact:true}).waitFor();
  assert.equal(await page.getByText('clip.wav',{exact:true}).count(),1);
  await input.fill('Start work');
  await send.click();
  await page.getByText('Waiting for a live attachment',{exact:true}).waitFor();
  await picker.setInputFiles({name:'add-later.txt',mimeType:'text/plain',buffer:Buffer.from('steer with the file')});
  assert.equal(await send.getAttribute('aria-label'),'ส่งข้อความระหว่างทำงาน');
  await send.click();
  await page.locator('.message.user').getByText('add-later.txt',{exact:true}).waitFor();
  assert.equal(await Promise.race([interrupted.promise,new Promise(resolve=>setTimeout(()=>resolve(false),5000))]),true,'New attachment must interrupt the outdated model generation');
  assert.equal(liveSignal.aborted,true);
  assert.equal(typeof releaseBoundary,'function','The prior model had been awaiting a round boundary');
  await page.waitForFunction(()=>document.querySelector('#sendBtn')?.getAttribute('aria-label')==='ส่งข้อความ');
  assert.equal(liveReview,true,'New attachment name is present in revised Understanding Analysis');
  assert.equal(liveAttachmentSeen,true,'Revised action generation receives exact new file text');
  assert.equal(await page.locator('.message.user').getByText('add-later.txt',{exact:true}).count(),1,'Live attachment is persisted once');
  await picker.setInputFiles({name:'unsent.txt',mimeType:'text/plain',buffer:Buffer.from('never upload')});
  await page.locator('.sessionItem').filter({hasText:'Isolated session'}).click();
  await page.waitForFunction(()=>document.querySelector('#crumbSession')?.textContent==='Isolated session');
  assert.equal(await page.getByText('unsent.txt',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('CHAT_ATTACHMENTS_UI_PASS picker=true clipboardScreenshot=true dropAudio=true fileOnly=true copyAll=true assistantOutput=true reload=true liveInput=true semanticInterrupt=true scopedDraft=true fallbackCopy=true fullLargeFileCopy=true localViewers='+hasViewers);
}finally{
  if(browser)await browser.close();
  if(app.server.listening){app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));}
  await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
