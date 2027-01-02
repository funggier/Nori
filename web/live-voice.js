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
 const supported=()=>window.isSecureContext&&!!navigator.mediaDevices?.getUserMedia&&!!window.AudioContext&&!!window.AudioWorkletNode;
 function render(){
  mode.options[1].disabled=!scope.eligible||!settings.enabled;
  if(mode.options[2])mode.options[2].disabled=!scope.agentEligible||!settings.agentEnabled;
  if(mode.value!=='normal'&&mode.selectedOptions[0]?.disabled){mode.value='normal';if(run)void stop();}
  const agent=mode.value==='agent',live=mode.value!=='normal';
  button.hidden=!live;button.disabled=!live||(!run&&(!(agent?scope.agentReady:settings.mode==='sts'?scope.transportReady:scope.ready)||!(agent||settings.mode==='sts'?settings.stsModel:scope.model)||!supported()));
  button.textContent=run?'■':'🎙';button.title=!supported()?'LiveTalk requires trusted HTTPS or localhost':run?'Stop '+(agent?'LiveAgent':'LiveTalk'):'Start '+(agent?'LiveAgent':'LiveTalk');
  button.setAttribute('aria-label',button.title);
  status.hidden=!live;status.title=agent?'LiveAgent • '+String(settings.stsModel||'').split(/[\\/]/).at(-1):settings.mode==='sts'?'Native STS: '+String(settings.stsModel||'No model selected').split(/[\\/]/).at(-1):'STT + TTS';status.textContent=run?(run.speaking?'Speaking':agent&&scope.thinking?'Working (mic waiting)':run.phase==='Listening'&&scope.thinking?'Thinking':run.phase):'Stopped';
  caption.hidden=!live||!run?.partial;caption.textContent=run?.partial||'';
  onMode?.(live);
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
  const agent=mode.value==='agent';if(run||mode.value==='normal'||!(agent?scope.agentReady:settings.mode==='sts'?scope.transportReady:scope.ready)||!(agent?scope.agentEligible:scope.eligible)||!supported())return;
  const r={...scope,agent,phase:'Opening microphone',seq:0,queue:[],partial:'',abort:new AbortController(),sources:new Set(),nextTime:0,job:null,speaking:false};run=r;render();
  try{
   r.output=new AudioContext();r.input=new AudioContext();await Promise.all([r.output.resume(),r.input.resume(),r.input.audioWorklet.addModule('/voice-input-worklet.js')]);
   if(run!==r){release(r);return;}
   const lease=await api('/api/live-voice/start','POST',{gid:r.gid,sid:r.sid,...(r.agent?{kind:'agent'}:{})});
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
    r.queue.push(r.speaking&&!settings.bargeIn?new ArrayBuffer(buffer.byteLength):buffer);void drain(r);
   });
   r.source=r.input.createMediaStreamSource(r.stream);r.node=new AudioWorkletNode(r.input,'nori-voice-capture');r.zero=r.input.createGain();r.zero.gain.value=0;
   r.node.port.onmessage=({data})=>{if(run===r)framer.push(data);};
   r.source.connect(r.node).connect(r.zero).connect(r.input.destination);await r.input.resume();
   if(run===r){r.phase='Listening';render();}
  }catch(e){fail(r,e);}
 }
 mode.addEventListener('change',()=>{if(run)void stop();render();});
 button.addEventListener('click',()=>run?void stop():void start());window.addEventListener('pagehide',()=>{void stop();});
 return {setScope(value){const changed=value.gid!==scope.gid||value.sid!==scope.sid||(mode.value!=='agent'&&settings.mode!=='sts'&&value.model!==scope.model);if(changed&&run)void stop();if(value.gid!==scope.gid||value.sid!==scope.sid)mode.value='normal';scope=value;render();},setSettings(value){const changed=JSON.stringify(settings)!==JSON.stringify(value);settings={...value};if(changed&&run)void stop();render();},isLive:()=>mode.value!=='normal',agentMode:()=>mode.value==='agent',nativeMode:()=>mode.value==='live'&&settings.mode==='sts',nativeModel:()=>settings.stsModel,active:()=>!!run,stop,render};
}
export function mountLiveVoiceSettings(content,settings,catalog,mountTTS,refreshSTS){
 const field=(title,node)=>{const label=document.createElement('label');label.textContent=title;label.append(node);content.append(label);return node;};
 const toggle=(id,value)=>Object.assign(document.createElement('input'),{id,type:'checkbox',checked:!!value});
 const select=(id)=>Object.assign(document.createElement('select'),{id});
 const option=(value,text)=>Object.assign(document.createElement('option'),{value,textContent:text});
 const enabled=field('Enable LiveTalk',toggle('liveVoiceEnabled',settings.enabled));
 const agentEnabled=field('Enable LiveAgent',toggle('liveAgentEnabled',settings.agentEnabled));
 const mode=field('LiveTalk mode',select('liveVoiceEngineMode'));mode.append(option('cascade','STT + TTS'),option('sts','STS (native speech-to-speech)'));mode.value=settings.mode||'cascade';
 const nativeSection=document.createElement('div');content.append(nativeSection);
 const stsf=(title,node)=>{const label=document.createElement('label');label.textContent=title;label.append(node);nativeSection.append(label);return node;};
 const stsProvider=stsf('STS Provider',select('liveVoiceStsProvider'));stsProvider.append(option('llamacpp','llama.cpp (local)'));
 const stsEndpoint=stsf('STS server endpoint',Object.assign(document.createElement('input'),{id:'liveVoiceStsEndpoint',type:'text',value:settings.stsEndpoint||'http://127.0.0.1:8080'}));
 const stsModel=stsf('STS Model',select('liveVoiceStsModel')),stsLanguage=stsf('Speech language',select('liveVoiceStsLanguage'));
 stsLanguage.append(option('auto','Auto'),option('en','English'),option('th','Thai'));stsLanguage.value=settings.language||'auto';
 let nativeCatalog=catalog.sts||{models:[]};
 function nativeModels(preferred=settings.stsModel){stsModel.replaceChildren();for(const m of nativeCatalog.models||[])if(m.available)stsModel.append(option(m.id,m.label||m.id));if(!stsModel.options.length)stsModel.append(option('','No native speech-to-speech model'));stsModel.disabled=!stsModel.value;if([...stsModel.options].some(o=>o.value===preferred))stsModel.value=preferred;}
 nativeModels();
 const nativeRefresh=Object.assign(document.createElement('button'),{id:'liveVoiceStsRefresh',type:'button',textContent:'Refresh native models',className:'secondary'});nativeSection.append(nativeRefresh);
 nativeRefresh.onclick=async()=>{nativeRefresh.disabled=true;try{nativeCatalog=await refreshSTS(stsEndpoint.value);nativeModels(stsModel.value);render();}catch(e){nativeCatalog={models:[],reason:e.message};nativeModels();render();}finally{nativeRefresh.disabled=false;}};
 stsEndpoint.addEventListener('input',()=>{nativeCatalog={models:[],reason:'Refresh the model catalog after changing the endpoint.'};nativeModels();render();});
 const nativeNote=document.createElement('p');nativeNote.className='hint';nativeNote.textContent='Native audio model handles Conversation. The same model may make a separate transcription pass to preserve the user transcript for Supervisor; no separate STT or TTS model is used. Language support depends on the model.';nativeSection.append(nativeNote);
 const availability=document.createElement('p');availability.id='liveVoiceAvailability';availability.className='hint';availability.hidden=true;availability.setAttribute('role','status');content.append(availability);
 const sttKeep=field('Keep recognition model loaded',toggle('liveVoiceSttKeepLoaded',settings.sttKeepLoaded));
 const barge=field('Allow interrupting spoken replies',toggle('liveVoiceBargeIn',settings.bargeIn!==false));
 const silence=field('End-of-turn silence (seconds)',Object.assign(document.createElement('input'),{id:'liveVoiceSilence',type:'range',min:'.5',max:'2',step:'.1',value:settings.silenceSeconds??1}));const delay=document.createElement('output');silence.parentNode.append(delay);silence.oninput=()=>delay.textContent=Number(silence.value).toFixed(1)+' s';silence.oninput();
 const provider=field('Streaming STT Provider',select('liveVoiceSttProvider')),model=field('Streaming STT Model',select('liveVoiceSttModel')),language=field('Recognition language',select('liveVoiceLanguage'));
 const providers=(catalog.stt||[]).filter(p=>p.models.some(m=>m.available&&m.streaming));
 for(const p of providers)provider.append(option(p.id,p.label));if(!providers.length){provider.append(option('','No streaming models installed'));provider.disabled=true;}
 if(providers.some(p=>p.id===settings.sttProvider))provider.value=settings.sttProvider;
 function models(){
  model.replaceChildren();const p=providers.find(x=>x.id===provider.value);for(const m of p?.models.filter(x=>x.available&&x.streaming)||[])model.append(option(m.id,m.label||m.id));
  if(!model.options.length){model.append(option('','No ready model'));model.disabled=true;}else model.disabled=false;
  if([...model.options].some(o=>o.value===settings.sttModel))model.value=settings.sttModel;languages();
 }
 function languages(){language.replaceChildren(option('auto','Auto'));const m=providers.find(p=>p.id===provider.value)?.models.find(x=>x.id===model.value);for(const l of m?.package?.languages||['th','en'])language.append(option(l,l==='th'?'Thai':l==='en'?'English':l));language.value=[...language.options].some(o=>o.value===settings.language)?settings.language:'auto';}
 provider.onchange=models;model.onchange=languages;models();
 const heading=document.createElement('h3');heading.textContent='LiveTalk speech output';content.append(heading);
 const section=document.createElement('div');content.append(section);
 const readTTS=mountTTS(section,{...settings,enabled:true,autoRead:false,keepLoaded:settings.ttsKeepLoaded,provider:settings.ttsProvider,model:settings.ttsModel,voice:settings.ttsVoice},catalog.tts||{models:[]});
 for(const id of ['readAloudEnabled','readAloudAuto'])section.querySelector('#'+id)?.parentElement.remove();
 const note=document.createElement('p');note.className='hint';note.textContent='LiveTalk works only in native two- or three-model Main Chat. It uses genuine installed streaming speech recognition; recordings are never saved. Local TTS shares the same runtime with Read Aloud.';content.append(note);
 let previousReason=null;
 const render=()=>{
  const native=mode.value==='sts';const visible=(node,show)=>{node.hidden=!show;node.style.display=show?'':'none';};visible(nativeSection,native||agentEnabled.checked);for(const node of [sttKeep,provider,model,language])visible(node.parentElement,!native);visible(heading,!native);visible(section,!native);
  const agentReady=(nativeCatalog.models||[]).some(m=>m.id===stsModel.value&&m.agentQualified===true);agentEnabled.disabled=!agentReady;agentEnabled.title=agentReady?'':'Select a verified native audio model with Agent tool support';if(!agentReady)agentEnabled.checked=false;
  const reasons=[];
  if(native){if(!stsModel.value)reasons.push(nativeCatalog.reason||'No ready native speech-to-speech model. Start a compatible local server and refresh.');}else{
  if(!provider.value||!model.value)reasons.push('No ready streaming STT model. Install a streaming-capable model such as VISAI OpenSpeech Streaming INT8. Whole-utterance dictation models cannot be used for LiveTalk.');
  if(!section.querySelector('#readAloudModel')?.value)reasons.push('No ready TTS model. Install a compatible TTS package.');
  else if(!section.querySelector('#readAloudVoice')?.value)reasons.push('No ready TTS voice. Select an available voice for the chosen model.');
  }
  const reason=reasons.join(' '),ready=!reason;enabled.disabled=!ready;
  if(!ready){enabled.checked=false;enabled.setAttribute('aria-describedby',availability.id);}else enabled.removeAttribute('aria-describedby');
  if(reason!==previousReason){
   availability.hidden=ready;availability.replaceChildren();
   if(!ready){const link=document.createElement('a');link.href='https://github.com/funggier/ModelLists';link.textContent='ModelLists';link.target='_blank';link.rel='noopener noreferrer';availability.append(document.createTextNode('Cannot enable LiveTalk. '+reason+' See '),link,document.createTextNode(' for model packages.'));}
   previousReason=reason;
  }
 };content.addEventListener('change',render);render();
 return ()=>{const t=readTTS();return {enabled:enabled.checked,agentEnabled:agentEnabled.checked,mode:mode.value,stsProvider:stsProvider.value,stsEndpoint:stsEndpoint.value,stsModel:stsModel.value||settings.stsModel||'',sttKeepLoaded:sttKeep.checked,bargeIn:barge.checked,silenceSeconds:Number(silence.value),sttProvider:provider.value||settings.sttProvider,sttModel:model.value,language:mode.value==='sts'?stsLanguage.value:language.value,ttsProvider:t.provider,ttsModel:t.model,ttsVoice:t.voice,ttsKeepLoaded:t.keepLoaded,speed:t.speed,gainDb:t.gainDb,pitchSemitones:t.pitchSemitones,bassDb:t.bassDb,trebleDb:t.trebleDb,formantPreserve:t.formantPreserve,seed:t.seed};};
}
