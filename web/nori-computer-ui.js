// Live operator view: no browser lifecycle or ownership is stored in the DOM.
// Only the operator's ephemeral lease is kept in this tab's sessionStorage.
export function mountNoriComputer({container,gid,api,notify}){
  let disposed=false,timer=null,refreshing=false,transition=false,state=null,lease=null,currentUrl='',addressDirty=false;
  let inputTail=Promise.resolve(),queued=0,inputGeneration=0,frameEpoch=null,frameRevision=null;
  const prefix='/api/groups/'+encodeURIComponent(gid)+'/computer/';
  const key='nori.computer.lease.'+gid;
  try{lease=JSON.parse(sessionStorage.getItem(key)||'null')}catch{}
  function saveLease(value){lease=value;try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}}
  const el=(tag,cls,id,text)=>{
    const n=document.createElement(tag);if(cls)n.className=cls;if(id)n.id=id;if(text!==undefined)n.textContent=text;return n;
  };
  const makeButton=(id,label,action)=>{const n=el('button','secondary compact',id,label);n.type='button';n.addEventListener('click',action);return n};
  const panel=el('section','noriComputerPanel');
  const heading=el('div','noriComputerHeading');
  const status=el('strong','noriComputerState','noriComputerState','Loading…');
  const hint=el('div','hint','noriComputerHint','Live Group browser. Frames are not saved; closing this view does not stop Nori.');
  const lan=el('p','hint noriComputerLan',null,'LAN HTTP is not encrypted. Use a trusted LAN and avoid typing passwords here.');lan.hidden=true;
  const controls=el('div','noriComputerToolbar');
  const take=makeButton('noriComputerTake','Take control',()=>transitionTo('takeover'));
  const give=makeButton('noriComputerReturn','Return control',()=>transitionTo('return'));
  const close=makeButton('noriComputerClose','Close browser',()=>transitionTo('close'));
  controls.append(take,give,close);heading.append(status,controls);
  const nav=el('div','noriComputerNav');
  const back=makeButton('noriComputerBack','‹',()=>sendInput({kind:'back'}));back.title='Back';
  const forward=makeButton('noriComputerForward','›',()=>sendInput({kind:'forward'}));forward.title='Forward';
  const reload=makeButton('noriComputerReload','↻',()=>sendInput({kind:'reload'}));reload.title='Reload';
  const address=el('input','noriComputerAddress','noriComputerAddress');address.type='url';address.placeholder='https://example.com/';address.autocomplete='off';address.spellcheck=false;address.setAttribute('aria-label','Browser address');
  address.addEventListener('input',()=>{addressDirty=true});
  function navigate(){const url=address.value.trim();if(!url){notify('Enter a public HTTP(S) URL');return}addressDirty=false;sendInput({kind:'navigate',url})}
  address.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();navigate()}});
  const go=makeButton('noriComputerNavigate','Go',navigate);
  nav.append(back,forward,reload,address,go);
  const url=el('div','noriComputerUrl','noriComputerCurrentUrl','No open page');
  const frameBox=el('div','noriComputerFrameBox');
  const frame=el('img','noriComputerFrame','noriComputerFrame');frame.alt='Live Group browser viewport';frame.tabIndex=0;frame.draggable=false;frame.hidden=true;frame.setAttribute('aria-label','Live browser viewport');
  const empty=el('div','noriComputerEmpty','noriComputerEmpty','Browser closed. Take control to open it, or let Nori use WebAccess.');
  frameBox.append(frame,empty);
  const inputBar=el('div','noriComputerTextBar');
  const text=el('input','noriComputerText','noriComputerText');text.type='text';text.autocomplete='off';text.spellcheck=false;text.maxLength=4000;text.placeholder='Text to focused browser field';text.setAttribute('aria-label','Text to focused browser field');
  const mask=el('label','noriComputerMask');const maskToggle=el('input');maskToggle.type='checkbox';maskToggle.addEventListener('change',()=>{text.type=maskToggle.checked?'password':'text'});mask.append(maskToggle,document.createTextNode(' Hide text'));
  const send=makeButton('noriComputerSendText','Type',()=>typeField());
  function typeField(){const value=text.value;if(!value)return;text.value='';sendInput({kind:'type',text:value})}
  text.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();typeField()}});
  inputBar.append(text,send,mask);
  const keybar=el('div','noriComputerKeys');
  const keyButtons=[['Tab','Tab'],['Enter','Enter'],['Esc','Escape'],['Backspace','Backspace'],['Select all','Control+a']].map(([label,key])=>makeButton(null,label,()=>sendInput({kind:'key',key})));
  keybar.append(...keyButtons);
  panel.append(heading,hint,lan,nav,url,frameBox,inputBar,keybar);container.append(panel);
  const actionControls=[back,forward,reload,address,go,text,send,maskToggle,...keyButtons];
  function owns(){return state?.owner==='human'&&lease?.epoch===state.epoch&&typeof lease?.token==='string'}
  function canInput(){return !!(owns()&&state.enabled&&state.open&&!transition&&!disposed)}
  function canPointer(){return canInput()&&queued===0&&frameEpoch===state.epoch&&frameRevision===state.revision&&!frame.hidden}
  function clearFrame(){
    frameEpoch=null;frameRevision=null;frame.removeAttribute('src');frame.hidden=true;empty.hidden=false;currentUrl='';url.textContent='No open page';
    if(!addressDirty)address.value='';
  }
  function render(){
    if(disposed)return;
    if(state&&lease&&lease.epoch!==state.epoch)saveLease(null);
    const local=owns();
    const labels={'agent':'Agent','human':local?'Human — you control':'Human — another view controls','taking-over':'Taking over…','returning':'Returning…','closing':'Closing…'};
    status.textContent=state?(state.open?'Open':'Closed')+' · '+(labels[state.owner]||state.owner)+(state.enabled?'':' · WebAccess disabled'):'Loading…';
    status.dataset.owner=state?.owner||'loading';
    take.textContent=state?.owner==='human'&&!local?'Take control here':'Take control';
    take.disabled=transition||!state?.enabled||!['agent','human'].includes(state.owner)||local;
    give.disabled=transition||!local;close.disabled=transition||!local;
    const ready=canInput();
    for(const n of actionControls)n.disabled=!ready;
    frame.dataset.control=canPointer()?'human':'observe';
    if(state&&!state.open){clearFrame();empty.textContent=state.enabled?'Browser closed. Take control to open it, or let Nori use WebAccess.':'Enable WebAccess for this Group in Plugins & Permissions.'}
    else if(state&&!state.enabled){clearFrame();empty.textContent='WebAccess disabled. Return or close control to release the lease.'}
  }
  async function poll(){
    if(disposed||refreshing)return;
    refreshing=true;const generation=inputGeneration;
    try{
      if(document.hidden)return;
      const resp=await api(prefix+'status');if(disposed||generation!==inputGeneration)return;
      state=resp.state;lan.hidden=resp.localClient!==false;render();
      if(state?.open&&state.enabled&&!transition){
        const {frame:shot}=await api(prefix+'frame');if(disposed||generation!==inputGeneration)return;
        if(shot?.mimeType==='image/jpeg'&&typeof shot.image==='string'&&shot.image.length<=2_100_000){
          if(shot.epoch!==state.epoch)return;
          frameEpoch=shot.epoch;frameRevision=shot.revision;state.revision=shot.revision;
          frame.src='data:image/jpeg;base64,'+shot.image;frame.hidden=false;empty.hidden=true;render();
          if(currentUrl!==shot.url){currentUrl=String(shot.url||'');url.textContent=currentUrl||'No open page';if(!addressDirty&&document.activeElement!==address)address.value=currentUrl;}
        }
      }
    }catch(e){if(!disposed){hint.textContent=e.message; if(e.status===403||e.status===404)clearFrame()}}
    finally{refreshing=false;if(!disposed)timer=setTimeout(poll,750)}
  }
  async function transitionTo(action){
    if(transition||disposed)return;
    transition=true;inputGeneration++;render();
    const local=lease;
    try{
      const response=await api(prefix+action,'POST',action==='takeover'?{}:{lease:local?.token});
      if(action==='takeover')saveLease({token:response.lease,epoch:response.state.epoch});else saveLease(null);
      if(disposed)return;state=response.state;hint.textContent=action==='takeover'?'You control this Group browser. Model browser actions are paused until Return control.':action==='return'?'Control returned to Nori; the same browser remains open.':'Browser closed.';
      if(action==='close')clearFrame();
    }catch(e){if(e.status===409)saveLease(null);if(!disposed)notify(e.message)}
    finally{transition=false;if(!disposed){render();if(!refreshing){clearTimeout(timer);void poll()}}}
  }
  function sendInput(action){
    if(!canInput()||queued>=16)return;
    const pointer=['click','scroll'].includes(action.kind);
    if(pointer&&!canPointer())return;
    const token=lease.token,generation=inputGeneration,observed=frameRevision;
    frameRevision=null;queued++;render();
    const job=inputTail.then(async()=>{
      if(disposed||generation!==inputGeneration||!canInput()||lease?.token!==token)return;
      await api(prefix+'input','POST',{lease:token,action,...(pointer?{frameRevision:observed}:{})});
    });
    inputTail=job.catch(e=>{if(e.status===409)saveLease(null);if(!disposed){notify(e.message);render()}}).finally(()=>{queued--;if(!disposed)render()});
    return inputTail;
  }
  function point(event){
    const rect=frame.getBoundingClientRect();if(!rect.width||!rect.height)return null;
    return{x:Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))};
  }
  frame.addEventListener('click',event=>{if(!canPointer())return;event.preventDefault();frame.focus({preventScroll:true});const pt=point(event);if(pt)sendInput({kind:'click',...pt})});
  frame.addEventListener('wheel',event=>{
    if(!canPointer())return;event.preventDefault();
    const pt=point(event),scale=event.deltaMode===1?40:event.deltaMode===2?600:1,clamp=n=>Math.round(Math.max(-1200,Math.min(1200,n*scale)));
    if(pt)sendInput({kind:'scroll',...pt,dx:clamp(event.deltaX),dy:clamp(event.deltaY)});
  },{passive:false});
  const keys=new Set(['Enter','Tab','Backspace','Delete','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown']);
  frame.addEventListener('keydown',event=>{
    if(!canInput()||event.isComposing)return;
    let action=null;
    if(event.ctrlKey&&!event.altKey&&!event.metaKey&&['a','z','y'].includes(event.key.toLowerCase()))action={kind:'key',key:'Control+'+event.key.toLowerCase()};
    else if(event.shiftKey&&event.key==='Tab')action={kind:'key',key:'Shift+Tab'};
    else if(!event.ctrlKey&&!event.altKey&&!event.metaKey&&keys.has(event.key))action={kind:'key',key:event.key};
    else if(!event.ctrlKey&&!event.altKey&&!event.metaKey&&event.key.length===1)action={kind:'type',text:event.key};
    if(action){event.preventDefault();event.stopPropagation();sendInput(action)}
  });
  frame.addEventListener('paste',event=>{if(!canInput())return;const value=event.clipboardData?.getData('text');if(value){event.preventDefault();sendInput({kind:'type',text:value.slice(0,4000)})}});
  render();void poll();
  return{dispose(){if(disposed)return;disposed=true;inputGeneration++;clearTimeout(timer);text.value='';clearFrame()}};
}
