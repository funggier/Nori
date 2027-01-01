export function mountModelPackagePage({content,provider,initial,api,notify}){
 const python=provider.startsWith('localpython'),tts=provider==='localpython-tts',label=python?(tts?'LocalPython TTS':'LocalPython'):'LocalONNX',ext=python?'.lpmodel':'.onnxmodel',route='/api/model-packages/'+provider;
 let state=initial,token=null,preview=null,disposed=false,operation=false,controller=null,confirmRemove=null;
 const heading=document.createElement('h3');heading.textContent=label+' model packages';
 const note=document.createElement('p');note.className='hint';note.textContent='Install individual '+ext+' packages from a trusted model repository. Review rights and provenance before installation. Models stay separate from Nori itself.';
 const status=document.createElement('p');status.setAttribute('role','status');status.className='hint';
 const runtime=document.createElement('section'),source=document.createElement('section'),details=document.createElement('section'),installed=document.createElement('section');content.append(heading,note,status,runtime,source,details,installed);
 const button=(text,fn,id)=>{const b=document.createElement('button');b.type='button';b.className='secondary compact';b.textContent=text;if(id)b.id=id;b.onclick=()=>{void fn();};return b;};
 const field=(name,el,container)=>{const l=document.createElement('label');l.textContent=name;l.append(el);container.append(l);return el;};
 const line=(container,key,value)=>{const p=document.createElement('p');p.className='hint';p.textContent=key+': '+(typeof value==='string'?value:JSON.stringify(value??''));container.append(p);};
 function disabled(){source.querySelectorAll('button,input').forEach(e=>e.disabled=operation||state.runtimeReady===false);runtime.querySelectorAll('button,input').forEach(e=>e.disabled=operation);details.querySelectorAll('button,input').forEach(e=>e.disabled=operation);installed.querySelectorAll('button').forEach(e=>e.disabled=operation);}
 async function task(message,fn){if(operation||disposed)return;operation=true;status.textContent=message;disabled();try{await fn();}catch(e){if(!disposed){status.textContent=e.message;notify(e.message);}}finally{operation=false;if(!disposed)disabled();}}
 async function reload(){state=await api(route);if(!disposed)render();}
 async function discard(){const old=token;token=null;preview=null;if(old)try{await api(route+'/cancel','POST',{token:old});}catch{}if(!disposed)renderPreview();}
 function renderRuntime(){
  runtime.replaceChildren();if(!python)return;
  line(runtime,'Runtime',state.runtimeReady?'Ready: portable CPython and offline dependencies':state.reason||'Not provisioned');
  if(state.runtimeReady)return;
  const terms=state.runtimeTerms;let accepted=null;
  if(terms?.version){
   const section=document.createElement('section');section.className='panelLine';
   const title=document.createElement('h4');title.textContent='Bundled Microsoft runtime terms';section.append(title);
   const text=document.createElement('p');text.className='hint';text.textContent=terms.text;section.append(text);
   for(const item of terms.links||[]){const p=document.createElement('p'),a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=item.label;p.append(a);section.append(p);}
   accepted=document.createElement('input');accepted.type='checkbox';accepted.id='acceptLocalPythonRuntimeTerms';field('I accept the Microsoft runtime terms above',accepted,section);runtime.append(section);
  }
  const consent=()=>accepted?.checked?terms.version:undefined;
  if(state.bundledRuntimeAvailable)runtime.append(button('Prepare bundled LocalPython runtime',()=>task('Preparing portable Python runtime…',async()=>{if(terms?.version&&!consent())throw Error('Accept the Microsoft runtime terms first');await api(route+'/provision','POST',{bundled:true,acceptedRuntimeTerms:consent()});await reload();status.textContent='LocalPython runtime ready.';}),'prepareBundledPython'));
  const location=document.createElement('input');location.type='text';location.id='pythonRuntimePath';location.placeholder='Absolute folder on Nori host containing python/ and tools/';field('Or select trusted portable runtime on Nori host',location,runtime);
  runtime.append(button('Prepare selected runtime',()=>task('Preparing selected runtime…',async()=>{if(!location.value.trim())throw Error('Enter a runtime folder on Nori host');await api(route+'/provision','POST',{path:location.value.trim(),acceptedRuntimeTerms:consent()});await reload();status.textContent='LocalPython runtime ready.';}),'prepareSelectedPython'));
 }
 function showPreview(result){token=result.token;preview=result.preview;if(disposed){void api(route+'/cancel','POST',{token}).catch(()=>{});return;}renderPreview();status.textContent='Package inspected. Review before installing.';}
 function renderSource(){
  source.replaceChildren();const h=document.createElement('h4');h.textContent='Import a '+ext+' package';source.append(h);
  const picker=document.createElement('input');picker.type='file';picker.accept=ext;picker.id='modelPackagePicker';field('Upload from this device',picker,source);
  source.append(button('Inspect selected file',()=>task('Uploading and checking package…',async()=>{if(!picker.files?.length)throw Error('Choose a '+ext+' file');await discard();const file=picker.files[0];if(!file.name.toLowerCase().endsWith(ext))throw Error('Choose a '+ext+' package');controller=new AbortController();try{const res=await fetch(route+'/upload',{method:'POST',headers:{'content-type':'application/octet-stream','x-nori-filename':'selected'+ext},body:file,signal:controller.signal});const result=await res.json();if(!res.ok)throw Error(result.error||'Upload failed');showPreview(result);}finally{controller=null;}}),'inspectModelUpload'));
  const local=document.createElement('input');local.type='text';local.id='modelPackagePath';local.placeholder='Absolute model package path on Nori host';field('Or enter a package path on the Nori host',local,source);source.append(button('Inspect local path',()=>task('Checking local package…',async()=>{if(!local.value.trim())throw Error('Enter a local package path');await discard();showPreview(await api(route+'/inspect','POST',{path:local.value.trim()}));}),'inspectModelLocal'));
 }
 function renderPreview(){
  details.replaceChildren();if(!preview)return;
  const h=document.createElement('h4');h.textContent='Package preview';details.append(h);
  const p=preview.package||{},r=preview.rights||{};line(details,'Model',p.title||preview.label||p.id);line(details,'ID / version',p.id+' / '+p.version);line(details,'Languages',(p.languages||[]).join(', '));line(details,'License',r.spdx);line(details,'Usage',r.usage||r.review_status||'review required');line(details,'License review',r.review_status||'review required');line(details,'Source',r.source);line(details,'License URL',r.url);line(details,'Attribution',r.attribution);line(details,'SHA-256',preview.sha256);
  if(Array.isArray(preview.licenseFiles))line(details,'License files',preview.licenseFiles.join(', '));
  let trusted=null;if(preview.requiresTrust){const warn=document.createElement('p');warn.textContent='This package includes external Python code. A worker will run with your operating-system permissions. Install only from sources you trust.';details.append(warn);trusted=document.createElement('input');trusted.type='checkbox';trusted.id='trustModelWorker';field('I trust this exact package and permit its Worker code to run',trusted,details);}
  const install=button('Install model',()=>task('Installing model offline…',async()=>{if(preview.requiresTrust&&!trusted?.checked)throw Error('Confirm trust for this exact Worker package');const result=await api(route+'/install','POST',{token,trustExternalCode:!!trusted?.checked});token=null;preview=null;await reload();status.textContent='Installed '+(result.package?.title||result.id||'model')+'.';}),'installModelPackage');
  details.append(install,button('Cancel preview',()=>task('Cancelling…',async()=>{await discard();status.textContent='Preview cancelled.';}),'cancelModelPackage'));
 }
 function renderInstalled(){
  installed.replaceChildren();const h=document.createElement('h4');h.textContent='Installed models';installed.append(h);
  if(!state.models?.length){line(installed,'Status','No installed packages');return;}
  for(const m of state.models){const box=document.createElement('section');box.className='panelLine';line(box,'Model',m.label||m.id);line(box,'ID',m.id);line(box,'Status',m.available===false?m.reason||'Unavailable':'Available');if(m.rights){line(box,'License',m.rights.spdx);line(box,'Usage',m.rights.usage||m.rights.review_status||'review required');}
   const remove=button(confirmRemove===m.id?'Confirm remove':'Remove',()=>{if(confirmRemove!==m.id){confirmRemove=m.id;renderInstalled();return;}return task('Removing selected package…',async()=>{await api(route+'/uninstall','POST',{model:m.id});confirmRemove=null;await reload();status.textContent='Model package removed.';});},'removeModel_'+m.id);box.append(remove);installed.append(box);}
 }
 function render(){renderRuntime();renderSource();renderPreview();renderInstalled();disabled();}
 render();
 return ()=>{disposed=true;controller?.abort();if(token&&!operation)void api(route+'/cancel','POST',{token}).catch(()=>{});};
}
