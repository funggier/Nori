// Group-owned browser. Native mode consumes a single binary video-frame stream,
// never periodic viewport screenshots. Explicit headless mode retains a labeled preview.
export function formatProfilePathStatus(ps){
  const length=Number.isInteger(ps.pathLength)?String(ps.pathLength):'–',limit=Number.isInteger(ps.budget)?' / '+ps.budget:'';
  const label=ps.mode==='alias-available'?'Path too long · Short alias available':ps.mode==='alias-in-use'?'Path too long · Short alias in use':ps.mode==='path-too-long'||(!ps.ready&&Number.isInteger(ps.pathLength)&&Number.isInteger(ps.budget)&&ps.pathLength>ps.budget)?'Path too long':ps.mode==='conflict'?'Profile conflict':ps.ready?'Ready':'Unavailable';
  return 'Profile path: '+label+' · '+length+limit+' characters'+(ps.mode?.startsWith('alias-')?' · Effective path: '+ps.effectivePathLength+' characters':'')+(ps.reason?' · '+ps.reason:'');
}
export function mountNoriComputer({container,gid,api,notify}){
  let disposed=false,timer=null,refreshing=false,transition=false,state=null,lease=null,currentUrl='',addressDirty=false;
  let inputTail=Promise.resolve(),queued=0,inputGeneration=0,frameEpoch=null,frameRevision=null,frameActionable=false,stream=null,streamSerial=0,lastMove=0;
  const prefix='/api/groups/'+encodeURIComponent(gid)+'/computer/',key='nori.computer.lease.'+gid;
  try{lease=JSON.parse(sessionStorage.getItem(key)||'null')}catch{}
  function saveLease(value){lease=value;try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}}
  const el=(tag,cls,id,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(id)n.id=id;if(text!==undefined)n.textContent=text;return n};
  const makeButton=(id,label,action)=>{const n=el('button','secondary compact',id,label);n.type='button';n.addEventListener('click',action);return n};
  const panel=el('section','noriComputerPanel'),heading=el('div','noriComputerHeading'),status=el('strong','noriComputerState','noriComputerState','Loading…');
  const hint=el('div','hint','noriComputerHint','Group browser. Frames are not stored; closing the viewer does not stop Nori.');
  const profileInfo=el('div','noriComputerProfileStatus','noriComputerProfileStatus','Profile path: checking…');
  const lan=el('p','hint noriComputerLan',null,'LAN HTTP is not encrypted. Use a trusted LAN and avoid typing passwords here.');lan.hidden=true;
  const controls=el('div','noriComputerToolbar');
  const take=makeButton('noriComputerTake','Take control',()=>transitionTo('takeover'));
  const give=makeButton('noriComputerReturn','Return control',()=>transitionTo('return'));
  const close=makeButton('noriComputerClose','Close browser',()=>transitionTo('close'));
  const restore=makeButton('noriComputerRestore','Restore window',()=>{sendInput({kind:'restore'}).then(()=>{stopStream();void poll()})});restore.hidden=true;
  controls.append(take,give,restore,close);heading.append(status,controls);
  const nav=el('div','noriComputerNav');
  const back=makeButton('noriComputerBack','←',()=>sendInput({kind:'back'}));back.title='Back';
  const forward=makeButton('noriComputerForward','→',()=>sendInput({kind:'forward'}));forward.title='Forward';
  const reload=makeButton('noriComputerReload','↻',()=>sendInput({kind:'reload'}));reload.title='Reload';
  const address=el('input','noriComputerAddress','noriComputerAddress');address.type='url';address.placeholder='https://example.com/';address.autocomplete='off';address.spellcheck=false;address.setAttribute('aria-label','Browser address');
  address.addEventListener('input',()=>{addressDirty=true});
  function navigate(){const u=address.value.trim();if(!u){notify('Enter a public HTTP(S) URL');return}addressDirty=false;sendInput({kind:'navigate',url:u})}
  address.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();navigate()}});
  const go=makeButton('noriComputerNavigate','Go',navigate);nav.append(back,forward,reload,address,go);
  const url=el('div','noriComputerUrl','noriComputerCurrentUrl','No open page'),frameBox=el('div','noriComputerFrameBox');
  const frame=el('img','noriComputerFrame','noriComputerFrame');frame.alt='Headless viewport preview';frame.tabIndex=0;frame.draggable=false;frame.hidden=true;
  const surface=el('div','noriComputerNativeSurface','noriComputerNativeSurface');surface.hidden=true;
  const canvas=el('canvas','noriComputerFrame','noriComputerNativeCanvas');canvas.tabIndex=0;canvas.setAttribute('aria-label','Live Chromium window');
  const cursor=el('div','noriComputerVirtualCursor','noriComputerVirtualCursor');cursor.hidden=true;cursor.setAttribute('aria-label','Nori virtual cursor');
  const tip=el('span','noriComputerCursorTip'),label=el('span','noriComputerCursorLabel',null,'Nori');cursor.append(tip,label);surface.append(canvas,cursor);
  const empty=el('div','noriComputerEmpty','noriComputerEmpty','Browser closed. Take control to open it, or let Nori use WebAccess.');
  frameBox.append(frame,surface,empty);
  const inputBar=el('div','noriComputerTextBar'),text=el('input','noriComputerText','noriComputerText');text.type='text';text.autocomplete='off';text.spellcheck=false;text.maxLength=4000;text.placeholder='Text to focused browser field (IME / paste)';text.setAttribute('aria-label','Text to focused browser field');
  const mask=el('label','noriComputerMask'),maskToggle=el('input');maskToggle.type='checkbox';maskToggle.addEventListener('change',()=>{text.type=maskToggle.checked?'password':'text'});mask.append(maskToggle,document.createTextNode(' Hide text'));
  const send=makeButton('noriComputerSendText','Type',()=>typeField());
  function typeField(){const value=text.value;if(!value)return;text.value='';sendInput({kind:'type',text:value})}
  text.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();typeField()}});
  inputBar.append(text,send,mask);
  const keybar=el('div','noriComputerKeys'),keyButtons=[['Tab','Tab'],['Enter','Enter'],['Esc','Escape'],['Backspace','Backspace'],['Select all','Control+a']].map(([name,k])=>makeButton(null,name,()=>sendInput({kind:'key',key:k})));keybar.append(...keyButtons);
  panel.append(heading,hint,profileInfo,lan,nav,url,frameBox,inputBar,keybar);container.append(panel);
  const actionControls=[back,forward,reload,address,go,text,send,maskToggle,...keyButtons];
  const native=()=>state?.displayMode==='native-window';
  function owns(){return state?.owner==='human'&&lease?.epoch===state.epoch&&typeof lease?.token==='string'}
  function canInput(){return !!(owns()&&state.enabled&&state.open&&!transition&&!disposed)}
  function canPointer(){return canInput()&&(native()?frameActionable&&!surface.hidden:queued===0&&!frame.hidden)&&frameEpoch===state.epoch&&frameRevision===state.revision}
  function stopStream(){streamSerial++;if(stream){stream.abort();stream=null}}
  function clearFrame(){
    frameEpoch=null;frameRevision=null;frameActionable=false;frame.removeAttribute('src');frame.hidden=true;surface.hidden=true;cursor.hidden=true;empty.hidden=false;currentUrl='';url.textContent='No open page';if(!addressDirty)address.value='';
  }
  function render(){
    if(disposed)return;if(state&&lease&&lease.epoch!==state.epoch)saveLease(null);
    const local=owns(),labels={'agent':'Agent','human':local?'Human · you control':'Human · another view controls','taking-over':'Taking over…','returning':'Returning…','closing':'Closing…'};
    status.textContent=state?(state.open?'Open':'Closed')+' · '+(native()?'Live Browser Window':'Headless viewport preview')+' · '+(labels[state.owner]||state.owner)+(state.enabled?'':' · WebAccess disabled'):'Loading…';
    status.dataset.owner=state?.owner||'loading';
    take.textContent=state?.owner==='human'&&!local?'Take control here':'Take control';
    const ps=state?.profileStatus;profileInfo.hidden=!ps;profileInfo.dataset.ready=ps?.ready?'true':'false';if(ps)profileInfo.textContent=formatProfilePathStatus(ps);
    take.disabled=transition||!state?.enabled||!['agent','human'].includes(state.owner)||local||(!state.open&&ps?.ready===false);give.disabled=transition||!local;close.disabled=transition||!local;
    restore.hidden=!native();restore.disabled=!canInput();
    for(const n of actionControls)n.disabled=!canInput();
    nav.hidden=native();frame.dataset.control=canPointer()?'human':'observe';canvas.dataset.control=canPointer()?'human':'observe';
    if(state&&!state.open){stopStream();clearFrame();empty.textContent=state.enabled?'Browser closed. Take control to open it, or let Nori use WebAccess.':'Enable WebAccess for this Group in Plugins & Permissions.'}
    else if(state&&!state.enabled){stopStream();clearFrame();empty.textContent='WebAccess disabled. Return or close control to release the lease.'}
    if(state?.owner!=='agent')cursor.hidden=true;
  }
  function updateUrl(value){if(typeof value!=='string'||currentUrl===value)return;currentUrl=value;url.textContent=currentUrl||'No open page';if(!addressDirty&&document.activeElement!==address)address.value=currentUrl}
  async function paintNative(meta,bytes,serial){
    if(disposed||serial!==streamSerial||!native()||!state?.enabled||(state.epoch>meta.epoch||state.epoch===meta.epoch&&state.revision>meta.revision))return;
    if(!Number.isSafeInteger(meta.epoch)||!Number.isSafeInteger(meta.revision)||!Number.isSafeInteger(meta.width)||!Number.isSafeInteger(meta.height)||meta.width<1||meta.width>4096||meta.height<1||meta.height>2160)return;
    const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));try{
      if(disposed||serial!==streamSerial||!native()||state.epoch>meta.epoch)return;
      if(bitmap.width!==meta.width||bitmap.height!==meta.height)return;
      if(canvas.width!==bitmap.width||canvas.height!==bitmap.height){canvas.width=bitmap.width;canvas.height=bitmap.height}
      canvas.getContext('2d').drawImage(bitmap,0,0);frame.hidden=true;surface.hidden=false;empty.hidden=true;
      state={...state,epoch:meta.epoch,revision:meta.revision,owner:meta.owner};frameEpoch=meta.epoch;frameRevision=meta.revision;frameActionable=meta.actionable===true;
      const c=meta.cursor;
      if(meta.owner==='agent'&&c?.owner==='agent'&&Number.isFinite(c.x)&&Number.isFinite(c.y)){cursor.style.left=Math.max(0,Math.min(1,c.x))*100+'%';cursor.style.top=Math.max(0,Math.min(1,c.y))*100+'%';cursor.dataset.phase=c.phase||'move';cursor.hidden=false}
      else cursor.hidden=true;
      updateUrl(meta.url);render();
    }finally{bitmap.close()}
  }
  async function startStream(){
    if(stream||disposed||!native()||document.hidden||!state?.open||!state.enabled)return;
    const c=new AbortController(),serial=++streamSerial;stream=c;
    try{
      const res=await fetch(prefix+'stream',{signal:c.signal,credentials:'same-origin',cache:'no-store'});
      if(!res.ok){let detail='Native browser stream unavailable';try{detail=(await res.json()).error||detail}catch{}throw new Error(detail)}
      const reader=res.body.getReader();let buffer=new Uint8Array();
      try{while(!disposed&&serial===streamSerial){
        const {value,done}=await reader.read();if(done)break;
        if(!value?.length)continue;if(buffer.length+value.length>8_100_000)throw new Error('Native stream buffer exceeded');
        const merged=new Uint8Array(buffer.length+value.length);merged.set(buffer);merged.set(value,buffer.length);buffer=merged;
        let last=null;while(buffer.length>=8){const h=new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength),m=h.getUint32(0,true),n=h.getUint32(4,true);
          if(m<2||m>16384||n<4||n>4000000)throw new Error('Invalid native browser frame');if(buffer.length<8+m+n)break;
          const meta=JSON.parse(new TextDecoder().decode(buffer.subarray(8,8+m)));last={meta,bytes:buffer.slice(8+m,8+m+n)};buffer=buffer.slice(8+m+n);
        }
        if(last)await paintNative(last.meta,last.bytes,serial);
      }}finally{try{await reader.cancel()}catch{}}
      if(!c.signal.aborted&&serial===streamSerial)throw new Error('Native window stream ended. Restore the browser window if minimized.');
    }catch(e){if(!c.signal.aborted&&!disposed&&serial===streamSerial){frameActionable=false;cursor.hidden=true;surface.hidden=true;empty.hidden=false;empty.textContent=e.message;render()}}
    finally{if(stream===c)stream=null}
  }
  async function poll(){
    if(disposed||refreshing)return;refreshing=true;const generation=inputGeneration;
    try{
      if(document.hidden){stopStream();return}
      const resp=await api(prefix+'status');if(disposed||generation!==inputGeneration)return;
      if(!state||resp.state.epoch>state.epoch||resp.state.epoch===state.epoch&&resp.state.revision>=state.revision){state=resp.state}lan.hidden=resp.localClient!==false;render();
      if(state?.open&&state.enabled&&!transition){
        if(native()){void startStream();return}
        stopStream();const {frame:shot}=await api(prefix+'frame');if(disposed||generation!==inputGeneration)return;
        if(shot?.mimeType==='image/jpeg'&&typeof shot.image==='string'&&shot.image.length<=2_100_000&&shot.epoch===state.epoch){frameEpoch=shot.epoch;frameRevision=shot.revision;state.revision=shot.revision;frame.src='data:image/jpeg;base64,'+shot.image;frame.hidden=false;surface.hidden=true;empty.hidden=true;updateUrl(shot.url);render()}
      }
    }catch(e){if(!disposed){hint.textContent=e.message;if(e.status===403||e.status===404){stopStream();clearFrame()}}}
    finally{refreshing=false;if(!disposed)timer=setTimeout(poll,native()?1000:750)}
  }
  async function transitionTo(action){
    if(transition||disposed)return;transition=true;inputGeneration++;frameActionable=false;render();const local=lease;
    try{
      const response=await api(prefix+action,'POST',action==='takeover'?{}:{lease:local?.token});
      if(action==='takeover')saveLease({token:response.lease,epoch:response.state.epoch});else saveLease(null);
      if(disposed)return;state=response.state;hint.textContent=action==='takeover'?'You control this Group browser. Nori browser actions are paused.':action==='return'?'Control returned to Nori; the same browser remains open.':'Browser closed.';
      if(action==='close'){stopStream();clearFrame()}
      else if(native()){stopStream();void startStream()}
    }catch(e){if(e.status===409)saveLease(null);if(!disposed)notify(e.message)}
    finally{transition=false;if(!disposed){render();if(!refreshing){clearTimeout(timer);void poll()}}}
  }
  function sendInput(action){
    if(!canInput()||queued>=16)return Promise.resolve();
    const pointer=['click','scroll','move','down','up','rightclick'].includes(action.kind);
    if(pointer&&!canPointer())return Promise.resolve();
    const token=lease.token,generation=inputGeneration,observed=frameRevision;
    if(!native())frameRevision=null;queued++;render();
    const job=inputTail.then(async()=>{if(disposed||generation!==inputGeneration||!canInput()||lease?.token!==token)return;await api(prefix+'input','POST',{lease:token,action,...(pointer?{frameRevision:observed}:{})})});
    inputTail=job.catch(e=>{if(e.status===409)saveLease(null);if(e.status===412)frameActionable=false;if(!disposed&&action.kind!=='move'){notify(e.message);render()}}).finally(()=>{queued--;if(!disposed)render()});
    return inputTail;
  }
  function point(event,target){const rect=target.getBoundingClientRect();if(!rect.width||!rect.height)return null;return{x:Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))}}
  const keys=new Set(['Enter','Tab','Backspace','Delete','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown']);
  for(const target of [frame,canvas]){
    target.addEventListener('click',event=>{if(!canPointer())return;event.preventDefault();target.focus({preventScroll:true});const pt=point(event,target);if(pt)sendInput({kind:'click',...pt})});
    target.addEventListener('wheel',event=>{if(!canPointer())return;event.preventDefault();const pt=point(event,target),scale=event.deltaMode===1?40:event.deltaMode===2?600:1,clamp=n=>Math.round(Math.max(-1200,Math.min(1200,n*scale)));if(pt)sendInput({kind:'scroll',...pt,dx:clamp(event.deltaX),dy:clamp(event.deltaY)})},{passive:false});
    target.addEventListener('keydown',event=>{if(!canInput()||event.isComposing)return;let action=null;if(event.ctrlKey&&!event.altKey&&!event.metaKey&&['a','z','y','l'].includes(event.key.toLowerCase()))action={kind:'key',key:'Control+'+event.key.toLowerCase()};else if(event.shiftKey&&event.key==='Tab')action={kind:'key',key:'Shift+Tab'};else if(!event.ctrlKey&&!event.altKey&&!event.metaKey&&keys.has(event.key))action={kind:'key',key:event.key};else if(!event.ctrlKey&&!event.altKey&&!event.metaKey&&event.key.length===1)action={kind:'type',text:event.key};if(action){event.preventDefault();event.stopPropagation();sendInput(action)}});
    target.addEventListener('paste',event=>{if(!canInput())return;const value=event.clipboardData?.getData('text');if(value){event.preventDefault();sendInput({kind:'type',text:value.slice(0,4000)})}});
  }
  canvas.addEventListener('mousemove',e=>{if(!canPointer()||queued||Date.now()-lastMove<70)return;lastMove=Date.now();const pt=point(e,canvas);if(pt)sendInput({kind:'move',...pt,drag:false})});
  canvas.addEventListener('contextmenu',e=>{if(!canPointer())return;e.preventDefault();const pt=point(e,canvas);if(pt)sendInput({kind:'rightclick',...pt})});
  const visibility=()=>{if(document.hidden)stopStream();else{clearTimeout(timer);void poll()}};document.addEventListener('visibilitychange',visibility);
  render();void poll();
  return{dispose(){if(disposed)return;disposed=true;inputGeneration++;clearTimeout(timer);stopStream();document.removeEventListener('visibilitychange',visibility);text.value='';clearFrame()}};
}
