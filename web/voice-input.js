export function encodeVoiceWav(chunks,rate){
 const total=chunks.reduce((n,c)=>n+c.length,0), input=new Float32Array(total);let p=0;
 for(const c of chunks){input.set(c,p);p+=c.length;}
 const count=Math.min(16000*120,Math.floor(total*16000/rate));
 const buffer=new ArrayBuffer(44+count*2),view=new DataView(buffer);
 const four=(offset,text)=>{for(let i=0;i<4;i++)view.setUint8(offset+i,text.charCodeAt(i));};
 four(0,'RIFF');view.setUint32(4,36+count*2,true);four(8,'WAVE');four(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);four(36,'data');view.setUint32(40,count*2,true);
 for(let i=0;i<count;i++){const index=i*rate/16000,base=Math.floor(index),alpha=index-base;let x=input[base]*(1-alpha)+(input[Math.min(base+1,total-1)]||0)*alpha;x=Math.max(-1,Math.min(1,x));view.setInt16(44+i*2,x<0?Math.round(x*32768):Math.round(x*32767),true);}
 return buffer;
}
export function observeVoiceFrame(run,samples,settings){
 run.samples+=samples.length;let energy=0;for(const x of samples)energy+=x*x;
 const active=Math.sqrt(energy/samples.length)>=0.012;
 if(active){run.quiet=0;run.speechFrames+=samples.length;if(run.speechFrames>=run.rate*.06)run.heard=true;}
 else{run.quiet+=samples.length;if(!run.heard)run.speechFrames=0;}
 return run.samples>=run.rate*120||(settings.autoStop&&run.heard&&run.quiet>=run.rate*settings.silenceSeconds);
}
export function createVoiceComposer({button,status,input,canRecord,notify}){
 let settings={enabled:false,autoStop:true,silenceSeconds:1.5},scope='',run=null,modeAllowed=true;
 const supported=()=>window.isSecureContext&&!!navigator.mediaDevices?.getUserMedia&&!!window.AudioContext&&!!window.AudioWorkletNode;
 function render(){
   button.hidden=!settings.enabled||!modeAllowed;
   button.disabled=!settings.enabled||!modeAllowed||!supported()||!canRecord();
   button.textContent=run?.phase==='recording'?'■':run?'×':'🎙';
   const label=!supported()?'Voice Input requires HTTPS or localhost and microphone support':run?.phase==='recording'?'Stop recording':run?'Cancel voice input':'Voice Input';
   button.title=label;button.setAttribute('aria-label',label);
   status.textContent=run?.phase==='recording'?'Listening…':run?.phase==='transcribing'?'Transcribing…':run?'Opening microphone…':'';
   status.hidden=!run;
 }
 function release(r){r.stream?.getTracks().forEach(track=>track.stop());r.node?.disconnect();r.source?.disconnect();r.gain?.disconnect();if(r.ctx&&r.ctx.state!=='closed')void r.ctx.close().catch(()=>{});}
 function cancel(){const r=run;run=null;if(r){r.abort.abort();release(r);r.chunks=[];}render();}
 async function finish(r){
   if(run!==r||r.phase!=='recording')return;
   r.phase='transcribing';release(r);render();
   try{
     if(!r.samples)throw Error('No audio was recorded.');
     const wav=encodeVoiceWav(r.chunks,r.rate);r.chunks=[];
     const response=await fetch('/api/voice-input/transcribe',{method:'POST',headers:{'content-type':'audio/wav'},body:wav,signal:r.abort.signal});
     const result=await response.json();if(!response.ok)throw Error(result.error||'Voice transcription failed');
     if(run!==r||r.scope!==scope)return;
     const text=String(result.text||'').trim();
     if(text){input.value+=(input.value&&!/\s$/.test(input.value)?' ':'')+text;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}
     else notify('No speech detected.');
   }catch(e){if(run===r&&!r.abort.signal.aborted)notify(e.message);}
   finally{if(run===r){run=null;render();}}
 }
 async function start(){
   if(run||!settings.enabled||!modeAllowed||!supported()||!canRecord())return;
   const r={scope,phase:'opening',abort:new AbortController(),chunks:[],samples:0,speechFrames:0,quiet:0,heard:false};run=r;render();
   try{
     r.stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
     if(run!==r){release(r);return;}
     r.ctx=new AudioContext();r.rate=r.ctx.sampleRate;
     await r.ctx.audioWorklet.addModule('/voice-input-worklet.js');if(run!==r){release(r);return;}
     r.source=r.ctx.createMediaStreamSource(r.stream);r.node=new AudioWorkletNode(r.ctx,'nori-voice-capture');r.gain=r.ctx.createGain();r.gain.gain.value=0;
     r.node.port.onmessage=({data})=>{
       if(run!==r||r.phase!=='recording')return;
       const c=new Float32Array(data);r.chunks.push(c);
       if(observeVoiceFrame(r,c,settings))void finish(r);
     };
     r.source.connect(r.node).connect(r.gain).connect(r.ctx.destination);await r.ctx.resume();if(run!==r){release(r);return;}
     r.phase='recording';render();
   }catch(e){if(run===r){cancel();notify(e.message);}else release(r);}
 }
 button.addEventListener('click',()=>{if(run?.phase==='recording')void finish(run);else if(run)cancel();else void start();});
 window.addEventListener('pagehide',cancel);
 return {setModeAllowed(value){if(modeAllowed===!!value)return;modeAllowed=!!value;if(!modeAllowed)cancel();else render();},setScope(gid,sid){const next=JSON.stringify([gid,sid]);if(next!==scope){scope=next;cancel();}else if(run&&!canRecord())cancel();render();},setSettings(value){settings={...settings,...value};if(!settings.enabled)cancel();render();},render,cancel};
}
export function availableSpeechModels(provider){return (provider?.models||[]).filter(m=>m.available===true);}
export function mountVoiceSettings(content,settings,catalog){
 const label=(name,control)=>{const wrapper=document.createElement('label');wrapper.textContent=name;wrapper.append(control);content.append(wrapper);return control;};
 const checkbox=(id,value)=>Object.assign(document.createElement('input'),{type:'checkbox',id,checked:value});
 const enabled=label('Enable Voice Input',checkbox('voiceInputEnabled',settings.enabled));
 const autoStop=label('Stop after silence',checkbox('voiceInputAutoStop',settings.autoStop));
 const timeout=label('Silence delay (seconds)',Object.assign(document.createElement('input'),{id:'voiceInputSilence',type:'range',min:'.5',max:'5',step:'.1',value:settings.silenceSeconds}));
 const value=document.createElement('output');value.htmlFor='voiceInputSilence';timeout.parentNode.append(value);
 const renderDelay=()=>{value.textContent=Number(timeout.value).toFixed(1)+' s';timeout.disabled=!autoStop.checked;};autoStop.onchange=renderDelay;timeout.oninput=renderDelay;renderDelay();
 const keep=label('Keep model loaded',checkbox('voiceInputKeepLoaded',settings.keepLoaded));const residency=document.createElement('p');residency.id='voiceResidency';residency.className='hint';content.append(residency);
 const provider=label('Voice Input Provider',Object.assign(document.createElement('select'),{id:'voiceInputProvider'}));
 const model=label('Voice Input Model',Object.assign(document.createElement('select'),{id:'voiceInputModel'}));
 const reason=document.createElement('p');reason.className='muted';content.append(reason);
 const note=document.createElement('p');note.textContent='Dictation inserts editable text into the current Chat draft. Send manually. No recordings are saved. LAN microphone access requires trusted HTTPS.';note.className='muted';content.append(note);
 const option=(id,text)=>Object.assign(document.createElement('option'),{value:id,textContent:text});
 const providers=catalog.providers||[];
 for(const p of providers){const o=option(p.id,p.label);o.disabled=!availableSpeechModels(p).length;provider.append(o);}
 const available=providers.filter(p=>availableSpeechModels(p).length);
 if(!available.length){provider.append(option('','No provider with ready models'));provider.value='';provider.disabled=true;}
 else provider.value=available.some(p=>p.id===settings.provider)?settings.provider:available[0].id;
 const renderReason=()=>{const p=providers.find(p=>p.id===provider.value),m=availableSpeechModels(p).find(m=>m.id===model.value);reason.textContent=m?.reason||p?.error||(!model.value?'Install a compatible speech recognition model first.':'');keep.disabled=p?.keepLoadedSupported===false||!model.value;keep.title=p?.keepLoadedSupported===false?'External Ollama server manages model residency.':'Load selected local model and keep it ready while enabled.';enabled.disabled=!model.value;if(!model.value)enabled.checked=false;};
 const renderModels=selected=>{const p=providers.find(p=>p.id===provider.value);model.replaceChildren();for(const m of availableSpeechModels(p)){const o=option(m.id,m.label);o.title=m.reason||'';model.append(o);}if(!model.options.length){const o=option('','No ready model');o.disabled=true;model.append(o);model.value='';model.disabled=true;}else{model.disabled=false;if(selected&&Array.from(model.options).some(o=>o.value===selected))model.value=selected;}renderReason();};
 provider.onchange=()=>renderModels('');model.onchange=renderReason;renderModels(settings.model);
 return ()=>({enabled:enabled.checked,provider:provider.value||settings.provider,model:model.value,autoStop:autoStop.checked,keepLoaded:keep.checked,silenceSeconds:Number(timeout.value)});
}
