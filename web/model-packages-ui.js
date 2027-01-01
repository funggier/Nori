// Local runtime model library. Python and ONNX are management categories,
// not speech task categories. The server owns validation and installation.
export function mountModelPackagePage({content,provider,initial,api,notify,openProvider}){
 const python=provider==='localpython-models',label=python?'LocalPython':'LocalONNX',ext=python?'.lpmodel':'.onnxmodel',route='/api/model-packages/'+provider;
 let state=initial,disposed=false,operation=false,controller=null,confirmRemove=null,tokens=[],installing=false;
 const element=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
 const button=(text,fn,id)=>{const b=element('button',text,'secondary compact');b.type='button';if(id)b.id=id;b.onclick=()=>{void fn();};return b;};
 const line=(parent,key,value)=>{if(value!==undefined&&value!==null&&value!=='')parent.append(element('p',key+': '+(typeof value==='string'?value:JSON.stringify(value)),'hint'));};
 const tabs=element('div',null,'runtimeModelTabs');
 for(const [id,name] of [['localpython-models','LocalPython Models'],['localonnx','LocalONNX Models']]){const b=button(name,()=>openProvider(id));b.disabled=id===provider;b.setAttribute('aria-current',id===provider?'page':'false');tabs.append(b);}
 const heading=element('h3',label+' model packages'),status=element('p',null,'hint');status.setAttribute('role','status');
 const runtime=element('section'),grid=element('div',null,'runtimeModelGrid'),installed=element('section',null,'panelLine runtimeModelColumn'),source=element('section',null,'panelLine runtimeModelColumn');
 content.append(tabs,heading,element('p','Install model packages offline. Runtime and models stay inside Nori.','hint'),status,runtime,grid);grid.append(installed,source);
 const setStatus=text=>{if(!disposed)status.textContent=text;};
 let picker,trust,install,results;
 function disabled(){
  source.querySelectorAll('button,input').forEach(e=>e.disabled=operation||state.runtimeReady===false);
  runtime.querySelectorAll('button,input').forEach(e=>e.disabled=operation);
  installed.querySelectorAll('button').forEach(e=>e.disabled=operation);
  if(install)install.disabled=operation||state.runtimeReady===false||!picker?.files?.length||(python&&!trust?.checked);
 }
 async function task(message,fn){if(operation||disposed)return;operation=true;setStatus(message);disabled();try{await fn();}catch(e){if(!disposed){setStatus(e.message);notify(e.message);}}finally{operation=false;if(!disposed)disabled();}}
 async function reload(){state=await api(route);if(!disposed){renderRuntime();renderInstalled();disabled();}}
 async function cancelTokens(){const pending=tokens;tokens=[];await Promise.allSettled(pending.map(({token})=>api(route+'/cancel','POST',{token})));}
 function renderRuntime(){
  runtime.replaceChildren();if(!python)return;
  if(state.runtimeReady){line(runtime,'Runtime','Ready · bundled portable LocalPython');return;}
  if(!state.bundledRuntimeAvailable){line(runtime,'Runtime','Bundled runtime is missing. Use the complete portable Nori release.');return;}
  const terms=state.runtimeTerms;if(!terms?.version){line(runtime,'Runtime','Terms unavailable.');return;}
  const title=element('h4','Microsoft runtime terms');runtime.append(title,element('p',terms.text,'hint'));
  const links=element('div',null,'runtimeModelTabs');
  for(const item of terms.links||[]){const a=element('a',item.label);a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';links.append(a);}runtime.append(links);
  const check=element('input');check.type='checkbox';check.id='acceptLocalPythonRuntimeTerms';check.checked=false;
  const l=element('label','I accept these terms and enable the bundled LocalPython runtime');l.append(check);runtime.append(l);
  check.onchange=()=>{if(!check.checked)return;void task('Verifying bundled runtime…',async()=>{try{await api(route+'/provision','POST',{bundled:true,acceptedRuntimeTerms:terms.version});await reload();setStatus('LocalPython runtime ready.');}catch(e){check.checked=false;throw e;}});};
 }
 function renderInstalled(){
  installed.replaceChildren(element('h4','Installed models'));
  if(!state.models?.length){line(installed,'Status','No installed packages');return;}
  for(const m of state.models){
   const card=element('section',null,'panelLine runtimeModelCard');
   card.append(element('strong',m.label||m.id));
   line(card,'Type',m.capability||m.package?.kind?.toUpperCase()||'STT');line(card,'ID',m.modelId||m.id);line(card,'Languages',(m.languages||m.package?.languages||[]).join(', '));line(card,'Status',m.available===false?m.reason||'Unavailable':'Ready');
   if(m.rights){line(card,'License',m.rights.spdx);line(card,'Usage',m.rights.usage||m.rights.review_status);}
   card.append(button(confirmRemove===m.id?'Confirm remove':'Remove',()=>{if(confirmRemove!==m.id){confirmRemove=m.id;renderInstalled();return;}return task('Removing model…',async()=>{await api(route+'/uninstall','POST',{model:m.id});confirmRemove=null;await reload();setStatus('Model removed.');});},'removeModel_'+m.id));installed.append(card);
  }
 }
 function row(name,text){const e=element('p',name+' · '+text,'hint');results.append(e);return e;}
 async function installSelected(){
  const files=Array.from(picker.files||[]);if(!files.length)return;
  if(files.length>32){notify('Select up to 32 packages');return;}
  if(python&&!trust.checked){notify('Confirm trust of the selected external Worker packages');return;}
  const consent=python&&trust.checked;
  await task('Checking selected packages…',async()=>{
   results.replaceChildren();tokens=[];const rows=new Map();let failed=0;
   try{
    for(let i=0;i<files.length;i++){
     if(disposed)break;
     const file=files[i],r=row(file.name,'Checking and uploading…');rows.set(i,r);setStatus('Checking '+(i+1)+' / '+files.length);
     try{
      if(!file.name.toLowerCase().endsWith(ext)||!file.size)throw Error('Invalid '+ext+' package');
      controller=new AbortController();
      const response=await fetch(route+'/upload',{method:'POST',headers:{'content-type':'application/octet-stream','x-nori-filename':'selected'+ext,'x-nori-retain-preview':'1'},body:file,signal:controller.signal});
      const data=await response.json();if(!response.ok)throw Error(data.error||'Upload failed');tokens.push({token:data.token,name:file.name,index:i});
      const p=data.preview||{};r.textContent=file.name+' · Verified · '+(p.capability||p.package?.kind?.toUpperCase()||'STT')+(p.rights?.spdx?' · '+p.rights.spdx:'');
     }catch(error){failed++;r.textContent=file.name+' · Failed: '+error.message;}finally{controller=null;}
    }
    if(disposed)return;
    const pending=tokens.slice();
    if(pending.length){
     installing=true;setStatus('Installing '+pending.length+' verified packages in sequence…');
     const result=await api(route+'/install-batch','POST',{items:pending.map(({token,name})=>({token,name})),trustExternalCode:consent});
     for(const [i,out] of (result.results||[]).entries()){
      const item=pending[i],r=rows.get(item?.index);if(!r)continue;
      if(out.status!=='installed')failed++;
      r.textContent=out.name+' · '+(out.status==='installed'?'Installed':out.status+': '+(out.error||''));
     }
     tokens=[];
    }
    if(!disposed){picker.value='';if(trust)trust.checked=false;await reload();setStatus('Installed '+(files.length-failed)+' / '+files.length+' · '+failed+' failed');}
   }finally{installing=false;await cancelTokens();}
  });
 }
 function renderSource(){
  source.replaceChildren(element('h4','Add offline model packages'));
  const drop=element('label','Choose '+ext+' files (up to 32)','runtimeModelDrop');
  picker=element('input');picker.type='file';picker.accept=ext;picker.multiple=true;picker.id='modelPackagePicker';drop.append(picker);source.append(drop);
  const count=element('p','No packages selected','hint');source.append(count);
  picker.onchange=()=>{count.textContent=Array.from(picker.files||[]).map(f=>f.name).join(', ')||'No packages selected';disabled();};
  if(python){trust=element('input');trust.type='checkbox';trust.id='trustModelWorker';trust.checked=false;const l=element('label','I trust the selected packages and allow their Python Worker code to run on this computer');l.append(trust);source.append(l);trust.onchange=disabled;}
  install=button('Install selected files',installSelected,'installModelPackage');source.append(install);
  results=element('div');results.setAttribute('aria-live','polite');source.append(results);
 }
 renderRuntime();renderInstalled();renderSource();disabled();
 return ()=>{disposed=true;controller?.abort();if(!installing)void cancelTokens();};
}
