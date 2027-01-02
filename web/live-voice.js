// Continuous capture and PCM transport. No recording is stored or sent to a
// model except through the authenticated, explicitly opened LiveTalk lease.
export function createPCMFramer(rate,emit){
 if(!Number.isFinite(rate)||rate<8000||rate>192000)throw Error('Unsupported microphone sample rate');
 const size=2560,step=rate/16000;let offset=0,next=0,previous=0,frame=new Int16Array(size),used=0;
 return {push(samples){
  for(let i=0;i<samples.length;i++){
   const x=samples[i],idx=offset+i;
   while(next<=idx){const frac=next-(idx-1),value=idx===0?x:previous+(x-previous)*frac;const bounded=Math.max(-1,Math.min(1,value));frame[used++]=Math.round(bounded*(bounded<0?32768:32767));next+=step;
    if(used===size){emit(frame.buffer);frame=new Int16Array(size);used=0;}}
   previous=x;
  }
  offset+=samples.length;
 }};
}
export function createLiveVoiceClient({mode,button,status,caption,api,notify,onFinal,onNativeCommitted,onMode}){
 let settings={enabled:false},scope={gid:null,sid:null,eligible:false,ready:false,model:''},run=null;
 const isAgent=()=>mode.value==='agent',isSTS=()=>mode.value==='live_sts',isLive=()=>['live','live_sts','agent'].includes(mode.value),nativeProvider=()=>scope.model?.startsWith('typhoon://')?'typhoon':scope.model?.startsWith('llamacpp://')?'llamacpp':settings.stsProvider||'llamacpp';
 const nativeModel=()=>scope.model?.startsWith(nativeProvider()+'://')?scope.model.slice(nativeProvider().length+3):nativeProvider()==='typhoon'?settings.typhoonModel:settings.stsModel;
 const cascadeReady=()=>!!(settings.sttModel&&settings.ttsModel&&settings.ttsVoice);
 const supported=()=>window.isSecureContext&&!!navigator.mediaDevices?.getUserMedia&&!!window.AudioContext&&!!window.AudioWorkletNode;
 function render(){
  const by=value=>Array.from(mode.options).find(o=>o.value===value);
  if(by('live'))by('live').disabled=!scope.eligible||!(settings.sttEnabled??(settings.enabled&&settings.mode!=='sts'));
  if(by('live_sts'))by('live_sts').disabled=!scope.eligible||!(settings.stsEnabled??(settings.enabled&&settings.mode==='sts'));
  if(by('agent'))by('agent').disabled=!scope.agentEligible||!settings.agentEnabled;
  if(by('mcp'))by('mcp').disabled=!scope.mcpEligible&&!scope.external;
  if(isLive()&&mode.selectedOptions[0]?.disabled){mode.value='normal';if(run)void stop();}
  const agent=isAgent(),native=isSTS(),live=isLive();
  button.hidden=!live;button.disabled=!live||(!run&&(!(agent?scope.agentReady:native?scope.transportReady:scope.ready&&cascadeReady())||!(agent||native?nativeModel():scope.model)||!supported()));
  button.textContent=run?'■':'🎙';button.title=!supported()?'LiveTalk requires trusted HTTPS or localhost':run?'Stop '+(agent?'LiveAgent':'LiveTalk'):'Start '+(agent?'LiveAgent':'LiveTalk');
  button.setAttribute('aria-label',button.title);
  status.hidden=!live;status.title=agent?'LiveAgent • '+String(nativeModel()||''):native?'Native STS: '+String(nativeModel()||'No model selected'):'STT + TTS';status.textContent=run?(run.speaking?'Speaking':agent&&scope.thinking?'Working (mic waiting)':run.phase==='Listening'&&scope.thinking?'Thinking':run.phase):'Stopped';
  caption.hidden=!live||!run?.partial;caption.textContent=run?.partial||'';
  onMode?.(live||mode.value==='mcp');
 }
 function cancelPlayback(r){for(const source of r.sources)try{source.stop();}catch{}r.sources.clear();r.nextTime=r.output?.currentTime||0;r.speaking=false;r.job=null;}
 function release(r){r.events?.close();r.stream?.getTracks().forEach(t=>t.stop());r.node?.disconnect();r.source?.disconnect();r.zero?.disconnect();if(r.input?.state!=='closed')void r.input?.close().catch(()=>{});cancelPlayback(r);if(r.output?.state!=='closed')void r.output?.close().catch(()=>{});r.queue=[];r.abort.abort();}
 async function stop(){const r=run;if(!r)return;run=null;release(r);render();if(r.id)try{await fetch('/api/live-voice/'+r.id+'/stop',{method:'POST',headers:{'content-type':'application/json'},body:'{}',keepalive:true});}catch{}}
 function fail(r,e){if(run!==r)return;notify(e.message||String(e));void stop();}
 function audio(r,event){
  if(run!==r)return;
  if(event.type==='native-committed'){void Promise.resolve(onNativeCommitted?.(event)).catch(e=>notify(e.message));return;}
  if(event.type==='start'){r.job=event.jobId;r.speaking=true;r.ended=false;render();}
  else if(event.type==='chunk'&&r.job===event.jobId){
   if(r.output.state!=='running')return;
   const bytes=Uint8Array.from(atob(event.pcm),c=>c.charCodeAt(0)),view=new DataView(bytes.buffer),buffer=r.output.createBuffer(1,bytes.length/2,event.sampleRate),out=buffer.getChannelData(0);
   for(let i=0;i<out.length;i++)out[i]=view.getInt16(i*2,true)/32768;
   const source=r.output.createBufferSource();source.buffer=buffer;source.connect(r.output.destination);r.sources.add(source);
   const start=Math.max(r.output.currentTime+.025,r.nextTime);r.nextTime=start+buffer.duration;source.start(start);
   source.onended=()=>{r.sources.delete(source);if(!r.sources.size&&r.ended){r.speaking=false;render();}};
  }else if(event.type==='end'&&r.job===event.jobId){if(event.cancelled)cancelPlayback(r);r.ended=true;if(!r.sources.size)r.speaking=false;render();}
  else if(event.type==='error'){cancelPlayback(r);notify(event.message||'LiveTalk speech failed');render();}
 }
 const base64=buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer)));
 async function drain(r){
  if(r.draining||run!==r)return;r.draining=true;
  try{while(run===r&&r.queue.length){
   const buf=r.queue.shift(),seq=r.seq++;
   const url='/api/live-voice/'+r.id+'/frame',data={seq,pcm:base64(buf)};let ack;try{ack=await api(url,'POST',data);}catch(e){if(e.status||run!==r)throw e;ack=await api(url,'POST',data);}
   if(run!==r)return;
   if(ack.seq!==seq)throw Error('Invalid voice frame acknowledgement');
   if(ack.barge&&r.speaking)cancelPlayback(r);
   r.partial=ack.partial||'';r.phase=ack.phase==='recognizing'?'Recognizing':ack.phase==='thinking'?'Thinking':'Listening';
   if(ack.final){r.phase='Thinking';r.partial='';void Promise.resolve(onFinal(ack.final)).catch(e=>notify(e.message));}
   render();
  }}catch(e){fail(r,e);}finally{r.draining=false;}
 }
 async function start(){
  const agent=isAgent(),native=isSTS();if(run||!isLive()||!(agent?scope.agentReady:native?scope.transportReady:scope.ready)||!(agent?scope.agentEligible:scope.eligible)||!supported())return;
  const r={...scope,agent,transport:native?'sts':'cascade',phase:'Opening microphone',seq:0,queue:[],partial:'',abort:new AbortController(),sources:new Set(),nextTime:0,job:null,speaking:false};run=r;render();
  try{
   r.output=new AudioContext();r.input=new AudioContext();await Promise.all([r.output.resume(),r.input.resume(),r.input.audioWorklet.addModule('/voice-input-worklet.js')]);
   if(run!==r){release(r);return;}
   const lease=await api('/api/live-voice/start','POST',{gid:r.gid,sid:r.sid,mode:r.transport,model:r.model,...(r.agent?{kind:'agent'}:{})});
   if(run!==r){void api('/api/live-voice/'+lease.id+'/stop','POST',{}).catch(()=>{});release(r);return;}
   r.id=lease.id;
   await new Promise((resolve,reject)=>{
    r.events=new EventSource('/api/live-voice/'+r.id+'/events');
    const timer=setTimeout(()=>reject(Error('Voice receiver timed out')),10000);
    r.events.onopen=()=>{clearTimeout(timer);resolve();};
    r.events.onerror=()=>{clearTimeout(timer);reject(Error('Voice stream disconnected'));fail(r,Error('Voice stream disconnected'));};
    r.events.onmessage=e=>{try{audio(r,JSON.parse(e.data));}catch(error){fail(r,error);}};
    r.abort.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('LiveTalk stopped'));},{once:true});
   });
   if(run!==r)return;
   // Do not open the microphone until the model and receiver are ready: browsers may begin consuming audio as soon as getUserMedia resolves.
   r.stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});if(run!==r){release(r);return;}
   const framer=createPCMFramer(r.input.sampleRate,buffer=>{
    if(run!==r)return;
    if(r.agent&&scope.thinking&&!r.speaking)buffer=new ArrayBuffer(buffer.byteLength); // Keep lease alive while Unified model owns generation; visible waiting state.
    if(r.queue.length>=24){fail(r,Error('Voice recognition cannot keep up; audio capture stopped instead of dropping words'));return;}
    r.queue.push(r.speaking&&!(r.transport==='sts'||r.agent?settings.stsBargeIn??settings.bargeIn:settings.bargeIn)?new ArrayBuffer(buffer.byteLength):buffer);void drain(r);
   });
   r.source=r.input.createMediaStreamSource(r.stream);r.node=new AudioWorkletNode(r.input,'nori-voice-capture');r.zero=r.input.createGain();r.zero.gain.value=0;
   r.node.port.onmessage=({data})=>{if(run===r)framer.push(data);};
   r.source.connect(r.node).connect(r.zero).connect(r.input.destination);await r.input.resume();
   if(run===r){r.phase='Listening';render();}
  }catch(e){fail(r,e);}
 }
 mode.addEventListener('change',()=>{if(run)void stop();render();});
 button.addEventListener('click',()=>run?void stop():void start());window.addEventListener('pagehide',()=>{void stop();});
 return {setScope(value){const groupChanged=value.gid!==scope.gid||value.sid!==scope.sid;const changed=groupChanged||value.model!==scope.model;if(changed&&run)void stop();if(groupChanged)mode.value=value.external?'mcp':'normal';else if(value.external!==scope.external)mode.value=value.external?'mcp':(mode.value==='mcp'?'normal':mode.value);scope=value;render();},setSettings(value){const changed=JSON.stringify(settings)!==JSON.stringify(value);settings={...value};if(changed&&run)void stop();render();},isLive,agentMode:isAgent,nativeMode:isSTS,nativeModel,nativeProvider,defaultNativeModel:()=>{const p=settings.stsProvider||'llamacpp',m=p==='typhoon'?settings.typhoonModel:settings.stsModel;return m?p+'://'+m:'';},active:()=>!!run,stop,render};
}
function controls(content){
 const field=(title,node)=>{const label=document.createElement('label');label.textContent=title;label.append(node);content.append(label);return node;};
 const toggle=(id,value)=>Object.assign(document.createElement('input'),{id,type:'checkbox',checked:!!value});
 const select=id=>Object.assign(document.createElement('select'),{id});
 const option=(value,text)=>Object.assign(document.createElement('option'),{value,textContent:text});
 const range=(title,id,value)=>{const input=field(title,Object.assign(document.createElement('input'),{id,type:'range',min:'.5',max:'2',step:'.1',value:value??1}));const output=document.createElement('output');input.parentNode.append(output);input.oninput=()=>output.textContent=Number(input.value).toFixed(1)+' s';input.oninput();return input;};
 return {field,toggle,select,option,range};
}
export function mountLiveVoiceSTTSettings(content,settings,catalog){
 const {field,toggle,select,option,range}=controls(content);
 const enabled=field('Enable LiveTalk STT + TTS',toggle('liveVoiceEnabled',settings.sttEnabled));
 const keep=field('Keep recognition model loaded',toggle('liveVoiceSttKeepLoaded',settings.sttKeepLoaded));
 const barge=field('Allow interrupting spoken replies',toggle('liveVoiceBargeIn',settings.bargeIn!==false));
 const silence=range('End-of-turn silence (seconds)','liveVoiceSilence',settings.silenceSeconds);
 const provider=field('Streaming STT Provider',select('liveVoiceSttProvider')),model=field('Streaming STT Model',select('liveVoiceSttModel')),language=field('Recognition language',select('liveVoiceLanguage'));
 const providers=(catalog.stt||[]).filter(p=>p.models.some(m=>m.available&&m.streaming));for(const p of providers)provider.append(option(p.id,p.label));
 if(!providers.length){provider.append(option('','No streaming models installed'));provider.disabled=true;}
 if(providers.some(p=>p.id===settings.sttProvider))provider.value=settings.sttProvider;
 const note=document.createElement('p');note.className='hint';note.id='liveVoiceAvailability';content.append(note);
 function languages(){language.replaceChildren(option('auto','Auto'));const m=providers.find(p=>p.id===provider.value)?.models.find(x=>x.id===model.value);for(const l of m?.package?.languages||['th','en'])language.append(option(l,l==='th'?'Thai':l==='en'?'English':l));language.value=[...language.options].some(o=>o.value===settings.language)?settings.language:'auto';}
 function models(){model.replaceChildren();const p=providers.find(x=>x.id===provider.value);for(const m of p?.models.filter(x=>x.available&&x.streaming)||[])model.append(option(m.id,m.label||m.id));if(!model.options.length)model.append(option('','No ready model'));model.disabled=!model.value;if([...model.options].some(o=>o.value===settings.sttModel))model.value=settings.sttModel;languages();enabled.disabled=!model.value;if(!model.value)enabled.checked=false;note.textContent=model.value?'Speech output is selected in LiveTalk TTS + ReadAloud.':'Install a streaming-capable STT model before enabling LiveTalk.';}
 provider.onchange=models;model.onchange=languages;models();
 return ()=>({sttEnabled:enabled.checked,sttKeepLoaded:keep.checked,bargeIn:barge.checked,silenceSeconds:Number(silence.value),sttProvider:provider.value||settings.sttProvider,sttModel:model.value,language:language.value});
}
export function mountLiveVoiceSTSSettings(content,settings,catalog,refreshSTS,runtimeStatus,runtimeControl){
 const {field,toggle,select,option,range}=controls(content);
 const enabled=field('Enable LiveTalk STS',toggle('liveVoiceStsEnabled',settings.stsEnabled));
 const agentEnabled=field('Enable LiveAgent',toggle('liveAgentEnabled',settings.agentEnabled));
 const keep=field('Keep model loaded',toggle('liveVoiceStsKeepLoaded',settings.stsKeepLoaded));
 const provider=field('STS Provider',select('liveVoiceStsProvider'));provider.append(option('llamacpp','llama.cpp (local)'),option('typhoon','Typhoon Runtime'));provider.value=settings.stsProvider||'llamacpp';
 const endpoint=field('Server Base URL',Object.assign(document.createElement('input'),{id:'liveVoiceStsEndpoint',type:'text'}));
 const key=field('API Key',Object.assign(document.createElement('input'),{id:'liveVoiceStsApiKey',type:'password',autocomplete:'off'}));
 const model=field('STS Model',select('liveVoiceStsModel'));
 const language=field('Speech language',select('liveVoiceStsLanguage'));language.append(option('auto','Auto'),option('en','English'),option('th','Thai'));language.value=settings.stsLanguage||settings.language||'auto';
 const barge=field('Allow interrupting spoken replies',toggle('liveVoiceStsBargeIn',settings.stsBargeIn!==false));
 const silence=range('End-of-turn silence (seconds)','liveVoiceStsSilence',settings.stsSilenceSeconds??settings.silenceSeconds);
 const drafts={llamacpp:{endpoint:settings.stsEndpoint||'http://127.0.0.1:8080',model:settings.stsModel||''},typhoon:{endpoint:settings.typhoonEndpoint||'http://127.0.0.1:11445',model:settings.typhoonModel||'',key:settings.typhoonApiKey||''}};
 let selected=provider.value,nativeCatalog=catalog.sts||{models:[]};
 const status=document.createElement('p');status.className='hint';status.id='liveVoiceAvailability';content.append(status);
 const controlsRow=document.createElement('div');controlsRow.className='settingsActions';content.append(controlsRow);
 const btn=(id,title)=>Object.assign(document.createElement('button'),{id,type:'button',textContent:title,className:'secondary'});
 const refresh=btn('liveVoiceStsRefresh','Refresh native models'),load=btn('liveVoiceStsLoad','Load into RAM'),unload=btn('liveVoiceStsUnload','Unload from RAM'),check=btn('liveVoiceStsStatus','Refresh runtime status');controlsRow.append(refresh,check,load,unload);
 const metrics=document.createElement('p');metrics.className='hint';metrics.id='typhoonRuntimeStatus';content.append(metrics);
 const persist=()=>{drafts[selected]={...drafts[selected],endpoint:endpoint.value,model:model.value||drafts[selected].model,...(selected==='typhoon'?{key:key.value}:{})}};
 const request=()=>({stsProvider:selected,...(selected==='typhoon'?{typhoonEndpoint:endpoint.value,typhoonApiKey:key.value,typhoonModel:model.value||drafts.typhoon.model}:{stsEndpoint:endpoint.value,stsModel:model.value||drafts.llamacpp.model})});
 function fill(){const preferred=drafts[selected].model;model.replaceChildren();for(const m of nativeCatalog.models||[])if(m.available)model.append(option(m.id,m.label||m.id));if(!model.options.length)model.append(option('','No native model installed'));model.disabled=!model.value;if([...model.options].some(o=>o.value===preferred))model.value=preferred;render();}
 function render(){const ty=selected==='typhoon';const savedConnection=endpoint.value===(settings.typhoonEndpoint||'http://127.0.0.1:11445')&&key.value===(settings.typhoonApiKey||'');key.parentElement.hidden=!ty;key.parentElement.style.display=ty?'':'none';keep.disabled=!ty;keep.title=ty?'Keep the selected Typhoon model resident in RAM':'Managed by the llama.cpp server';for(const b of [load,unload,check]){b.hidden=!ty;b.disabled=!ty||!model.value||!savedConnection;}
 const ready=(nativeCatalog.models||[]).find(m=>m.id===model.value&&m.available);enabled.disabled=!ready;agentEnabled.disabled=!ready?.agentQualified;
 status.textContent=ready?(ready.conversationOnly?'Native voice conversation available; tool calling is not verified. Save the connection before using runtime controls.':'Native STS available; model decides its actual capabilities.'):(nativeCatalog.reason||'Refresh to find installed native models.');}
 async function refreshModels(){refresh.disabled=true;persist();try{nativeCatalog=await refreshSTS(request());fill();}catch(e){nativeCatalog={models:[],reason:e.message};fill();}finally{refresh.disabled=false;}}
 async function showStatus(){try{const d=await runtimeStatus();metrics.textContent='Runtime: '+d.status+' · RAM residency: '+d.resident?.state+' · Queue: '+(d.queue?.queued??0)+' · '+(d.active?.phase||'Idle')+(d.resources?.worker_working_set_bytes?' · '+(d.resources.worker_working_set_bytes/1073741824).toFixed(2)+' GiB worker RAM':'')+(d.noriError?' · '+d.noriError:'');}catch(e){metrics.textContent=e.message;}}
 refresh.onclick=refreshModels;check.onclick=showStatus;
 load.onclick=async()=>{try{await runtimeControl('load',model.value);await showStatus();}catch(e){metrics.textContent=e.message;}};
 unload.onclick=async()=>{try{await runtimeControl('unload',model.value);await showStatus();}catch(e){metrics.textContent=e.message;}};
 provider.onchange=()=>{persist();selected=provider.value;endpoint.value=drafts[selected].endpoint;key.value=drafts[selected].key||'';nativeCatalog={models:[],reason:'Refresh native models for the selected provider.'};fill();void refreshModels();};
 endpoint.oninput=key.oninput=()=>{nativeCatalog={models:[],reason:'Refresh after changing connection settings.'};fill();};model.onchange=()=>{persist();render();};
 endpoint.value=drafts[selected].endpoint;key.value=drafts[selected].key||'';fill();if(selected==='typhoon')void showStatus();
 return ()=>{persist();return {stsEnabled:enabled.checked,agentEnabled:agentEnabled.checked,stsProvider:selected,stsEndpoint:drafts.llamacpp.endpoint,stsModel:drafts.llamacpp.model,typhoonEndpoint:drafts.typhoon.endpoint,typhoonApiKey:drafts.typhoon.key,typhoonModel:drafts.typhoon.model,stsKeepLoaded:keep.checked,stsLanguage:language.value,stsSilenceSeconds:Number(silence.value),stsBargeIn:barge.checked};};
}
