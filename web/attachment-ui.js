const endpoint=(gid,sid)=>'/api/groups/'+encodeURIComponent(gid)+'/sessions/'+encodeURIComponent(sid)+'/attachments';
const sameScope=(a,b)=>a.groupId===b.groupId&&a.sessionId===b.sessionId;
const validOwner=value=>typeof value==='string'&&/^[0-9a-f-]+$/i.test(value);

function node(tag,className,value){
  const element=document.createElement(tag);
  if(className)element.className=className;
  if(value!==undefined)element.textContent=value;
  return element;
}
function button(label,className,onClick){
  const element=node('button',className,label);
  element.type='button';
  element.addEventListener('click',onClick);
  return element;
}
function fileSize(bytes){
  if(!Number.isFinite(bytes))return '';
  if(bytes<1024)return bytes+' B';
  if(bytes<1024**2)return (bytes/1024).toFixed(1)+' KB';
  return (bytes/1024**2).toFixed(1)+' MB';
}

export async function uploadAttachment(groupId,sessionId,file){
  let safeName;
  try{safeName=encodeURIComponent(file.name);}catch{safeName=encodeURIComponent(file.name.toWellFormed());}
  const response=await fetch(endpoint(groupId,sessionId),{
    method:'POST',
    headers:{'Content-Type':file.type||'application/octet-stream','X-Nori-Filename':safeName},
    body:file
  });
  let data;
  try{data=await response.json();}catch{throw new Error('อัปโหลดไม่สำเร็จ ('+response.status+')');}
  if(!response.ok||!data.attachment?.id)throw new Error(data.error||'อัปโหลดไม่สำเร็จ');
  return {...data.attachment,sessionId:data.attachment.sessionId||sessionId};
}

export function createAttachmentComposer({picker,trigger,composer,input,list,canChange,onChange,onError}){
  let scope={groupId:null,sessionId:null},entries=[],hoverDepth=0;
  const labels={uploading:'กำลังอัปโหลด…',ready:'อัปโหลดแล้ว',failed:'อัปโหลดไม่สำเร็จ'};
  function discard(entry){
    if(!entry.upload)return;
    const {groupId,sessionId,attachment}=entry.upload;
    entry.upload=null;
    void fetch(endpoint(groupId,sessionId)+'/'+encodeURIComponent(attachment.id),{method:'DELETE'}).catch(()=>{});
  }
  function render(){
    const changeable=canChange();
    trigger.disabled=!changeable;
    picker.disabled=!changeable;
    for(const entry of entries)entry.remove.disabled=!changeable;
    list.classList.toggle('hidden',entries.length===0);
  }
  function remove(entry,abandon){
    if(abandon)discard(entry);
    const index=entries.indexOf(entry);
    if(index!==-1)entries.splice(index,1);
    entry.pill.remove();
  }
  function add(files,{pasted=false}={}){
    if(!canChange())return;
    const selected=Array.from(files??[]),available=16-entries.length;
    if(selected.length>available)onError('แนบได้สูงสุด 16 ไฟล์ต่อข้อความ');
    for(const original of selected.slice(0,available)){
      let file=original;
      if(pasted&&(!file.name||/^image[.](png|jpe?g|webp|gif|bmp)$/i.test(file.name))){
        const ext=({ 'image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/bmp':'bmp' })[file.type]||'png';
        const stamp=new Date().toISOString().replace(/[:.]/g,'-');
        file=new File([file],'Screenshot-'+stamp+'.'+ext,{type:file.type});
      }
      const pill=node('div','composerAttachment');
      const info=node('span','composerAttachmentInfo');
      const filename=node('strong','',file.name);
      filename.title=file.name;
      const status=node('span','composerAttachmentStatus',fileSize(file.size));
      info.append(filename,status);
      const entry={file,name:file.name,size:file.size,pill,status,upload:null};
      entry.remove=button('×','icon small attachmentRemove',()=>{
        if(!canChange())return;
        remove(entry,true);render();onChange();
      });
      entry.remove.setAttribute('aria-label','เอา '+file.name+' ออก');
      pill.append(info,entry.remove);list.append(pill);entries.push(entry);
      void stage(entry);
    }
    render();onChange();
  }
  function stage(entry){
    if(entry.upload)return Promise.resolve(entry.upload.attachment);
    if(entry.staging)return entry.staging;
    if(!entry.file||!scope.groupId||!scope.sessionId)return Promise.resolve(null);
    const owner={groupId:scope.groupId,sessionId:scope.sessionId};
    entry.status.textContent=labels.uploading;
    entry.staging=(async()=>{
      try{
        const attachment=await uploadAttachment(owner.groupId,owner.sessionId,entry.file);
        entry.upload={...owner,attachment};
        if(!entries.includes(entry)||!sameScope(scope,owner))discard(entry);
        else entry.status.textContent=labels.ready;
        return entries.includes(entry)?attachment:null;
      }catch(error){
        if(entries.includes(entry)){entry.status.textContent=labels.failed;onError(entry.name+' · '+error.message);}
        return null;
      }finally{entry.staging=null;}
    })();
    return entry.staging;
  }
  function restore(items){
    if(!scope.groupId||!scope.sessionId)return;
    const known=new Set(entries.map(entry=>entry.upload?.attachment?.id).filter(Boolean));
    for(const attachment of items||[]){
      if(!attachment?.id||known.has(attachment.id)||attachment.groupId!==scope.groupId||attachment.sessionId!==scope.sessionId)continue;
      const pill=node('div','composerAttachment');
      const info=node('span','composerAttachmentInfo');
      const filename=node('strong','',attachment.name||'ไฟล์');filename.title=attachment.name||'';
      const status=node('span','composerAttachmentStatus',labels.ready+' · '+fileSize(attachment.size));
      info.append(filename,status);
      const entry={file:null,name:attachment.name||'ไฟล์',size:attachment.size,pill,status,
        upload:{groupId:scope.groupId,sessionId:scope.sessionId,attachment}};
      entry.remove=button('×','icon small attachmentRemove',()=>{
        if(!canChange())return;
        remove(entry,true);render();onChange();
      });
      entry.remove.setAttribute('aria-label','เอา '+entry.name+' ออก');
      pill.append(info,entry.remove);list.append(pill);entries.push(entry);known.add(attachment.id);
    }
    render();onChange();
  }
  function hasFiles(event){
    return Array.from(event.dataTransfer?.types??[]).includes('Files');
  }
  trigger.addEventListener('click',()=>picker.click());
  picker.addEventListener('change',()=>{add(picker.files);picker.value='';});
  composer.addEventListener('dragenter',event=>{
    if(!hasFiles(event))return;
    event.preventDefault();hoverDepth++;
    composer.classList.toggle('attachmentDropTarget',canChange());
  });
  composer.addEventListener('dragover',event=>{
    if(!hasFiles(event))return;
    event.preventDefault();
    event.dataTransfer.dropEffect=canChange()?'copy':'none';
  });
  composer.addEventListener('dragleave',event=>{
    if(!hasFiles(event))return;
    if(--hoverDepth<=0){hoverDepth=0;composer.classList.remove('attachmentDropTarget');}
  });
  composer.addEventListener('drop',event=>{
    if(!hasFiles(event))return;
    event.preventDefault();hoverDepth=0;composer.classList.remove('attachmentDropTarget');
    if(canChange()){add(event.dataTransfer.files);input.focus();}
  });
  input.addEventListener('paste',event=>{
    if(!canChange())return;
    const clipboard=event.clipboardData;
    const items=Array.from(clipboard?.items??[])
      .filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
    const pasted=items.length?items:Array.from(clipboard?.files??[]);
    if(!pasted.length)return;
    // Preserve any text offered with the files through the browser's native paste.
    if(!event.clipboardData.types.includes('text/plain'))event.preventDefault();
    add(pasted,{pasted:true});
  });
  return {
    setScope(groupId,sessionId,{carry=false}={}){
      const next={groupId,sessionId};
      if(sameScope(scope,next))return;
      if(!carry)for(const entry of [...entries])remove(entry,true);
      scope=next;
      render();
    },
    get hasFiles(){return entries.length>0;},
    snapshot:()=>entries.slice(),
    restore,
    render,
    async upload(groupId,sessionId,selected){
      const result=[];
      for(const entry of selected){
        if(entry.upload&&!sameScope(entry.upload,{groupId,sessionId}))discard(entry);
        if(!entry.upload&&entry.file){
          await stage(entry);
          if(!entry.upload)throw new Error(entry.name+' · '+labels.failed);
        }
        if(!entry.upload)throw new Error(entry.name+' · Attachment is not staged');
        entry.status.textContent=labels.ready;
        result.push(entry.upload.attachment);
      }
      return result;
    },
    consume(selected){
      for(const entry of selected)remove(entry,false);
      render();onChange();
    }
  };
}

let monacoReady,pdfReady;
const viewers=new WeakMap();
function loadMonaco(){
  monacoReady??=Promise.all([
    import('/vendor/attachments/monaco/editor.js'),
    new Promise((resolve,reject)=>{
      const css=document.createElement('link');
      css.rel='stylesheet';css.href='/vendor/attachments/monaco/editor.css';
      css.onload=resolve;css.onerror=()=>{css.remove();reject(new Error('เปิดรูปแบบ Monaco Editor ไม่สำเร็จ'));};
      document.head.append(css);
    })
  ]).then(([module])=>module.monaco).catch(error=>{monacoReady=null;throw error;});
  return monacoReady;
}
function loadPdf(){
  pdfReady??=import('/vendor/attachments/pdfjs/build/pdf.mjs').then(pdf=>{
    pdf.GlobalWorkerOptions.workerSrc='/vendor/attachments/pdfjs/build/pdf.worker.mjs';
    return pdf;
  }).catch(error=>{pdfReady=null;throw error;});
  return pdfReady;
}
export function disposeAttachmentViews(container){
  container.querySelectorAll('.attachmentCard,.codePanel').forEach(element=>viewers.get(element)?.());
  container.querySelectorAll('audio').forEach(audio=>audio.pause());
}
function selectCopyText(content,container){
  let textarea=container.querySelector('.copyCodeFallback');
  if(!textarea){
    textarea=node('textarea','copyCodeFallback');
    textarea.readOnly=true;
    textarea.setAttribute('aria-label','ข้อความโค้ดสำหรับคัดลอก');
    container.append(textarea);
  }
  textarea.value=content;
  textarea.focus({preventScroll:true});textarea.select();
  return textarea;
}
async function copyEntire(content,container){
  if(globalThis.isSecureContext&&navigator.clipboard?.writeText){
    try{await navigator.clipboard.writeText(content);return true;}catch{}
  }
  const textarea=selectCopyText(content,container);
  const exactCopy=event=>{
    if(!event.clipboardData)return;
    event.clipboardData.setData('text/plain',content);event.preventDefault();
  };
  textarea.addEventListener('copy',exactCopy,{once:true});
  try{
    if(document.execCommand('copy')){
      textarea.remove();return true;
    }
  }catch{}finally{textarea.removeEventListener('copy',exactCopy);}
  return false;
}

const languagesByExtension={
  js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'javascript',ts:'typescript',tsx:'typescript',
  py:'python',cs:'csharp',cpp:'cpp',cxx:'cpp',c:'c',h:'cpp',hpp:'cpp',
  json:'json',jsonc:'json',md:'markdown',ps1:'powershell',psm1:'powershell',
  sh:'shell',bash:'shell',bat:'bat',cmd:'bat',htm:'html',html:'html',css:'css',
  scss:'scss',less:'less',xml:'xml',svg:'xml',yml:'yaml',yaml:'yaml',toml:'toml',
  rs:'rust',go:'go',java:'java',kt:'kotlin',swift:'swift',php:'php',rb:'ruby',
  lua:'lua',r:'r',sql:'sql',ini:'ini',conf:'ini',dockerfile:'dockerfile',vue:'html',svelte:'html',
  makefile:'makefile',graphql:'graphql',gql:'graphql',dart:'dart',tf:'hcl'
};
function editorLanguage(label){
  const name=String(label||'').toLowerCase();
  const ext=name.split('.').at(-1);
  return languagesByExtension[name]||languagesByExtension[ext]||({cs:'csharp','c#':'csharp','c++':'cpp',pwsh:'powershell'})[name]||name||'plaintext';
}
async function readEntireCode(url,signal){
  const response=await fetch(url+'/download',{signal});
  if(!response.ok)throw new Error('ดาวน์โหลดโค้ดเพื่อคัดลอกไม่สำเร็จ');
  const bytes=new Uint8Array(await response.arrayBuffer());
  const encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':
    bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}
function codePanel(code,label,fullCodeUrl){
  const panel=node('div','codePanel');
  const toolbar=node('div','codePanelBar');
  const status=node('span','codeCopyStatus');status.setAttribute('role','status');
  let request=null;
  const copy=button('คัดลอกทั้งหมด','secondary codeCopy',async()=>{
    copy.disabled=true;
    let copied=false;
    try{
      let content=code;
      if(fullCodeUrl){
        request=new AbortController();
        status.textContent='กำลังอ่านไฟล์ทั้งหมด…';
        content=await readEntireCode(fullCodeUrl,request.signal);
      }
      if(cancelled)return;
      copied=await copyEntire(content,panel);
      status.textContent=copied?'คัดลอกแล้ว':'กด Ctrl+C เพื่อคัดลอกข้อความที่เลือก';
    }catch(error){
      if(!cancelled)status.textContent=error.message||'คัดลอกโค้ดไม่สำเร็จ';
    }finally{
      request=null;copy.disabled=false;
      if(copied&&!cancelled)copy.focus({preventScroll:true});
    }
  });
  toolbar.append(node('strong','',label||'โค้ด'),status,copy);
  let preview=node('pre','codePlain',code),cancelled=false,editor=null,model=null;
  panel.append(toolbar);
  if(fullCodeUrl)panel.append(node('p','attachmentNotice codePreviewNote','พรีวิวแสดงบางส่วน กดคัดลอกทั้งหมดเพื่อคัดลอกจากไฟล์เต็ม'));
  panel.append(preview);
  const enhance=()=>{
    void loadMonaco().then(monaco=>{
      if(cancelled||!panel.isConnected)return;
      const host=node('div','codeMonaco');
      const lines=code.split(/\r\n|\n|\r/).length;
      host.style.height=Math.min(420,Math.max(90,lines*20+14))+'px';
      preview.replaceWith(host);
      try{
        const lang=editorLanguage(label);
        const language=monaco.languages.getLanguages().some(item=>item.id===lang)?lang:'plaintext';
        model=monaco.editor.createModel(code,language);
        editor=monaco.editor.create(host,{model,theme:'vs-dark',readOnly:true,domReadOnly:true,
          automaticLayout:true,minimap:{enabled:false},scrollBeyondLastLine:false,wordWrap:'off',
          ariaLabel:label||'โค้ด'});
        preview=host;
      }catch{
        model?.dispose();model=null;host.replaceWith(preview);
      }
    }).catch(()=>{});
  };
  let observer;
  if(globalThis.IntersectionObserver){
    observer=new IntersectionObserver(items=>{
      if(items.some(item=>item.isIntersecting)){observer.disconnect();enhance();}
    },{rootMargin:'120px'});
    observer.observe(panel);
  }else queueMicrotask(enhance);
  viewers.set(panel,()=>{cancelled=true;request?.abort();observer?.disconnect();editor?.dispose();model?.dispose();});
  return panel;
}

export function renderCodeBlocks(bubble,text){
  const value=String(text??'');
  // Keep each block's original bytes as text, including indentation and line breaks.
  const fence=/^([ ]{0,3})(\x60{3,}|~{3,})[ \t]*([^\r\n]*)\r?\n([\s\S]*?)^[ ]{0,3}\2[ \t]*(?:\r?\n|$)/gm;
  let start=0;const parts=[];
  for(const match of value.matchAll(fence)){
    if(match.index>start)parts.push(document.createTextNode(value.slice(start,match.index)));
    parts.push(codePanel(match[4],match[3].trim().split(/\s+/)[0]));
    start=match.index+match[0].length;
  }
  if(start<value.length)parts.push(document.createTextNode(value.slice(start)));
  disposeAttachmentViews(bubble);
  bubble.replaceChildren(...parts);
}

async function showPdf(url,area,life){
  const pdf=await loadPdf();
  if(!life.open)return;
  const loading=pdf.getDocument({url,isEvalSupported:false,enableXfa:false,
    cMapUrl:'/vendor/attachments/pdfjs/cmaps/',cMapPacked:true,
    standardFontDataUrl:'/vendor/attachments/pdfjs/standard_fonts/',iccUrl:'/vendor/attachments/pdfjs/iccs/',
    wasmUrl:'/vendor/attachments/pdfjs/wasm/'});
  life.cancel=()=>void loading.destroy().catch(()=>{});
  const doc=await loading.promise;
  if(!life.open)return;
  const layout=node('div','pdfControls'),canvas=node('canvas','pdfCanvas');
  const label=node('span','');
  let number=1,active=false;
  async function draw(pageNumber){
    if(active||!life.open)return;
    active=true;previous.disabled=next.disabled=true;
    try{
      const page=await doc.getPage(pageNumber);
      if(!life.open)return;
      const natural=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(1.35,800/natural.width)});
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await page.render({canvas,viewport,annotationMode:0}).promise;
      if(!life.open)return;
      number=pageNumber;
      label.textContent='หน้า '+number+' / '+doc.numPages;
      canvas.setAttribute('aria-label',label.textContent);
    }catch(error){if(life.open)label.textContent='แสดงหน้านี้ไม่สำเร็จ'}
    finally{active=false;previous.disabled=number<=1;next.disabled=number>=doc.numPages;}
  }
  const previous=button('←','secondary',()=>draw(number-1));
  const next=button('→','secondary',()=>draw(number+1));
  previous.setAttribute('aria-label','หน้าก่อนหน้า');next.setAttribute('aria-label','หน้าถัดไป');
  layout.append(previous,label,next);
  area.replaceChildren(layout,canvas);
  await draw(1);
}
function fileKind(item){
  if(item.kind)return item.kind;
  if(item.mime?.startsWith('image/'))return 'image';
  if(item.mime?.startsWith('audio/'))return 'audio';
  if(item.mime==='application/pdf')return 'pdf';
  return 'file';
}
function attachmentCard(groupId,sessionId,item){
  const owner=item.sessionId||sessionId;
  if(!validOwner(groupId)||!validOwner(owner)||!validOwner(item.id))return null;
  const name=String(item.name||'ไฟล์'),kind=fileKind(item);
  const url=endpoint(groupId,owner)+'/'+encodeURIComponent(item.id);
  const card=node('article','attachmentCard');
  const info=node('div','attachmentCardHead');
  const label=node('div','attachmentCardLabel');
  const filename=node('strong','',name);filename.title=name;
  const size=node('small','',fileSize(item.size));
  label.append(filename,size);
  const download=node('a','attachmentDownload','ดาวน์โหลด');
  download.href=url+'/download';download.setAttribute('download','');
  download.setAttribute('aria-label','ดาวน์โหลด '+name);
  info.append(label,download);card.append(info);
  const life={open:true,cancel:null};
  viewers.set(card,()=>{life.open=false;life.cancel?.();});
  if(kind==='image'){
    const link=node('a','attachmentImage');
    link.href=url+'/preview';link.target='_blank';link.rel='noopener';
    const img=node('img','');img.loading='lazy';img.decoding='async';img.alt=name;img.src=url+'/preview';
    img.addEventListener('error',()=>link.replaceChildren(node('span','attachmentNotice','เปิดตัวอย่างภาพไม่ได้')));
    link.append(img);card.append(link);
  }else if(kind==='audio'){
    const audio=node('audio','attachmentAudio');audio.controls=true;audio.preload='none';
    audio.src=url+'/preview';audio.setAttribute('aria-label','เล่น '+name);
    audio.addEventListener('error',()=>audio.replaceWith(node('p','attachmentNotice','เล่นไฟล์นี้ไม่ได้')));
    card.append(audio);
  }else if(['pdf','document','text','code','spreadsheet','presentation','doc'].includes(kind)){
    const details=node('details','attachmentDetail');
    const summary=node('summary','',kind==='code'?'ดูโค้ด':'เปิดตัวอย่าง');
    const area=node('div','attachmentPreview');
    details.append(summary,area);card.append(details);
    const isPdf=kind==='pdf'||item.mime==='application/pdf';
    details.addEventListener('toggle',async()=>{
      if(!details.open||area.dataset.loaded)return;
      area.dataset.loaded='true';
      area.textContent='กำลังเปิดไฟล์…';
      try{
        if(isPdf){await showPdf(url+'/raw',area,life);return;}
        const response=await fetch(url+'/view');
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||'เปิดไฟล์ไม่ได้');
        if(!life.open)return;
        if(typeof data.text!=='string')throw new Error('ไฟล์นี้เปิดเป็นตัวอย่างไม่ได้');
        area.replaceChildren(kind==='code'?codePanel(data.text,name,data.truncated?url:undefined):node('pre','attachmentDocument',data.text));
      }catch(error){
        if(life.open){
          area.replaceChildren(node('p','attachmentNotice',error.message||'เปิดตัวอย่างไม่ได้'));
          delete area.dataset.loaded;
        }
      }
    });
  }
  return card;
}
export function renderGroupArchive(container,items,groupId){
  disposeAttachmentViews(container);
  container.replaceChildren();
  if(!Array.isArray(items)||!items.length){
    container.append(node('p','attachmentNotice','ยังไม่มีไฟล์ที่เก็บไว้ใน Group Archive'));
    return;
  }
  for(const item of items){
    const card=attachmentCard(groupId,item.sessionId,item);
    if(card)container.append(card);
  }
}

export function renderGroupOutputs(container,items){
  container.replaceChildren();
  if(!Array.isArray(items)||!items.length){
    container.append(node('p','attachmentNotice','ยังไม่มีไฟล์ที่สร้างใน Group'));
    return;
  }
  for(const item of items){
    if(!item||typeof item.downloadUrl!=='string'||typeof item.name!=='string')continue;
    const card=node('article','attachmentCard');
    const head=node('div','attachmentCardHead');
    const label=node('div','attachmentCardLabel');
    const name=node('strong','',item.name);name.title=item.path||item.name;
    const status=[fileSize(item.size),item.archived?'เก็บจาก Session ที่ลบแล้ว':'Session ที่ยังอยู่']
      .filter(Boolean).join(' · ');
    label.append(name,node('small','',status));
    const download=node('a','attachmentDownload','ดาวน์โหลด');
    download.href=item.downloadUrl;download.setAttribute('download','');
    download.setAttribute('aria-label','ดาวน์โหลด '+item.name);
    head.append(label,download);card.append(head);
    container.append(card);
  }
}

export function renderMessageAttachments(bubble,items,groupId,sessionId,{append=false}={}){
  const message=bubble.parentElement;
  if(!message||!Array.isArray(items))return;
  let list=message.querySelector(':scope > .chatAttachments');
  if(!list){
    if(!items.length)return;
    list=node('div','chatAttachments');bubble.after(list);
  }
  if(!append){disposeAttachmentViews(list);list.replaceChildren();}
  const existing=new Set([...list.children].map(element=>element.dataset.attachmentId));
  for(const item of items){
    if(!item?.id||existing.has(item.id))continue;
    const card=attachmentCard(groupId,sessionId,item);
    if(card){card.dataset.attachmentId=item.id;list.append(card);existing.add(item.id);}
  }
  if(!list.children.length)list.remove();
}
