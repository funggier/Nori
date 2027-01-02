function speechButtonIcon(playing){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 const path=document.createElementNS(ns,'path');
 if(playing){path.setAttribute('d','M6 6h12v12H6z');path.setAttribute('fill','currentColor');}
 else{path.setAttribute('d','M3 9h4l5-4v14l-5-4H3z M16 9a5 5 0 0 1 0 6 M19 6a9 9 0 0 1 0 12');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');}
 svg.append(path);return svg;
}
export function createReadAloudClient({api,notify}){
 const clientId=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');let settings={enabled:false,autoRead:false,volume:1},events=null,connected=false,ctx=null,gain=null,nextTime=0;
 const buttons=new Map(),jobs=new Map(),sources=new Map(),muteJobs=new Set(),finished=new Set();
 // Assignment to attributes is deliberately done through setAttribute, not DOM text HTML.
 function refresh(){for(const [key,b] of buttons){if(!b.isConnected){buttons.delete(key);continue;}const playing=[...jobs.values()].some(j=>j.messageId===key);b.hidden=!settings.enabled;b.disabled=!settings.enabled;const title=playing?'Stop reading':'Read aloud';if(b.title!==title||!b.firstElementChild)b.replaceChildren(speechButtonIcon(playing));b.title=title;b.setAttribute('aria-label',title);}}
 function stopPlayback(id){const list=sources.get(id)||[];for(const sound of list)try{sound.stop();}catch{}sources.delete(id);muteJobs.add(id);nextTime=Math.max(ctx?.currentTime||0,...[...sources.values()].flat().map(s=>s.noriEndTime||0));}
 function clearPlayback(){for(const id of sources.keys())stopPlayback(id);jobs.clear();muteJobs.clear();nextTime=0;refresh();}
 async function activate(){if(!settings.enabled)return false;try{if(!ctx||ctx.state==='closed'){ctx=new AudioContext();gain=ctx.createGain();gain.gain.value=1;gain.connect(ctx.destination);}if(ctx.state!=='running')await ctx.resume();return ctx.state==='running';}catch{return false;}}
 function play(event){if(!ctx||ctx.state!=='running'||muteJobs.has(event.jobId)||!jobs.has(event.jobId))return;
   const pcm=Uint8Array.from(atob(event.pcm),c=>c.charCodeAt(0)),dv=new DataView(pcm.buffer),audio=ctx.createBuffer(1,pcm.length/2,event.sampleRate),out=audio.getChannelData(0);
   for(let i=0;i<out.length;i++)out[i]=dv.getInt16(i*2,true)/32768;
   const node=ctx.createBufferSource();node.buffer=audio;node.connect(gain);const start=Math.max(ctx.currentTime+.025,nextTime);node.start(start);nextTime=start+audio.duration;node.noriEndTime=nextTime;let list=sources.get(event.jobId);if(!list)sources.set(event.jobId,list=[]);list.push(node);node.onended=()=>{const items=sources.get(event.jobId);if(items){const i=items.indexOf(node);if(i>=0)items.splice(i,1);if(!items.length){sources.delete(event.jobId);const j=jobs.get(event.jobId);if(j?.ended){jobs.delete(event.jobId);muteJobs.delete(event.jobId);refresh();}}}};
 }
 function receive(event){switch(event.type){
  case 'start':jobs.set(event.jobId,{messageId:event.messageId,manual:event.manual,speed:event.speed||1,ended:false});if(!ctx||ctx.state!=='running')muteJobs.add(event.jobId);refresh();break;
  case 'chunk':play(event);break;
  case 'end':finished.add(event.jobId);if(finished.size>512)finished.delete(finished.values().next().value);if(event.cancelled)stopPlayback(event.jobId);{const job=jobs.get(event.jobId);if(job)job.ended=true;if(!sources.get(event.jobId)?.length){jobs.delete(event.jobId);muteJobs.delete(event.jobId);}refresh();}break;
  case 'error':finished.add(event.jobId);if(finished.size>512)finished.delete(finished.values().next().value);jobs.delete(event.jobId);stopPlayback(event.jobId);muteJobs.delete(event.jobId);notify(event.message||'Speech synthesis failed');refresh();break;
 }}
 function connect(){if(!settings.enabled||events)return;events=new EventSource('/api/read-aloud/events?clientId='+encodeURIComponent(clientId));events.onopen=()=>{connected=true;};events.onerror=()=>{connected=false;};events.onmessage=e=>{try{receive(JSON.parse(e.data));}catch{}};}
 async function waitConnected(){connect();for(let i=0;i<80;i++){if(connected)return;await new Promise(r=>setTimeout(r,50));}throw Error('No audio stream connection');}
 function disconnect(){connected=false;events?.close();events=null;clearPlayback();}
 document.addEventListener('pointerdown',()=>{if(settings.enabled&&settings.autoRead)void activate();},{passive:true});
 function addButton(container,{gid,sid,messageId}){
  if(!messageId||!container)return;let b=container.querySelector('.readAloudButton');if(!b){b=document.createElement('button');b.type='button';b.className='icon small readAloudButton';container.append(b);}buttons.set(messageId,b);
  b.onclick=async()=>{try{const existing=[...jobs].find(([,j])=>j.messageId===messageId);if(existing){const[id]=existing;stopPlayback(id);jobs.delete(id);refresh();await api('/api/read-aloud/cancel','POST',{jobId:id,clientId});return;}
    if(!await activate())throw Error('Click to enable browser audio');await waitConnected();const {jobId}=await api('/api/read-aloud/read','POST',{gid,sid,messageId,clientId});if(jobId&&!jobs.has(jobId)&&!finished.has(jobId))jobs.set(jobId,{messageId,manual:true,ended:false});refresh();
   }catch(e){notify(e.message);}};refresh();
 }
 window.addEventListener('pagehide',disconnect);
 return {addButton,setSettings(value){settings={...settings,...value};if(gain)gain.gain.value=1;if(settings.enabled)connect();else disconnect();refresh();},disconnect};
}
export function mountReadAloudSettings(content,settings,catalog){
 const field=(name,control)=>{const l=document.createElement('label');l.textContent=name;l.append(control);content.append(l);return control;};
 const checkbox=(id,value)=>Object.assign(document.createElement('input'),{type:'checkbox',id,checked:value});
 const enabled=field('Enable Read Aloud',checkbox('readAloudEnabled',settings.enabled));
 const auto=field('Auto Read',checkbox('readAloudAuto',settings.autoRead));
 const keep=field('Keep model loaded',checkbox('readAloudKeepLoaded',settings.keepLoaded));const residency=document.createElement('p');residency.id='readAloudResidency';residency.className='hint';content.append(residency);
 const provider=field('TTS Provider',Object.assign(document.createElement('select'),{id:'readAloudProvider'}));provider.append(Object.assign(document.createElement('option'),{value:'localpython',textContent:'LocalPython'}));
 const model=field('Default Engine / Model',Object.assign(document.createElement('select'),{id:'readAloudModel'}));
 const voice=field('Voice',Object.assign(document.createElement('select'),{id:'readAloudVoice'}));
 const option=(value,label)=>Object.assign(document.createElement('option'),{value,textContent:label});
 const ready=(catalog.models||[]).filter(m=>m.available===true);
 for(const m of ready)model.append(option(m.id,m.label));
 if(!model.options.length){model.append(option('','No ready TTS models'));model.disabled=true;}if(settings.model&&[...model.options].some(e=>e.value===settings.model))model.value=settings.model;
 const renderVoices=()=>{voice.replaceChildren();const m=ready.find(m=>m.id===model.value);for(const v of m?.voices||[])voice.append(option(v.id,v.label));if(!voice.options.length){voice.append(option('','No ready voices'));voice.disabled=true;}else voice.disabled=false;if(settings.voice&&[...voice.options].some(e=>e.value===settings.voice))voice.value=settings.voice;};model.onchange=renderVoices;renderVoices();
 const tuning=document.createElement('section');tuning.className='readAloudTuning';content.append(tuning);
 const description=document.createElement('p');description.className='hint';description.textContent='Adjust voice output. Changes apply only to sentences whose synthesis has not started.';tuning.append(description);
 function paired(title,id,min,max,unit,value){
   const row=document.createElement('div');row.className='readAloudControlRow';
   const label=document.createElement('label');label.htmlFor=id;label.textContent=title;
   const range=Object.assign(document.createElement('input'),{type:'range',id:id+'Slider',min:String(min),max:String(max),step:'0.01',value:String(value)});
   range.setAttribute('aria-label',title+' slider');
   const numeric=Object.assign(document.createElement('input'),{type:'number',id,min:String(min),max:String(max),step:'0.01',value:Number(value).toFixed(2)});
   const suffix=document.createElement('span');suffix.textContent=unit;suffix.className='readAloudUnit';
   range.addEventListener('input',()=>{numeric.value=Number(range.value).toFixed(2);});
   numeric.addEventListener('input',()=>{if(numeric.value!==''&&Number.isFinite(Number(numeric.value)))range.value=String(Math.min(max,Math.max(min,Number(numeric.value))));});
   numeric.addEventListener('change',()=>{if(numeric.value!==''&&numeric.checkValidity())numeric.value=Number(numeric.value).toFixed(2);});
   row.append(label,range,numeric,suffix);tuning.append(row);
   return {read:()=>{const n=Number(numeric.value);if(numeric.value===''||!Number.isFinite(n)||n<min||n>max)throw Error(title+' must be between '+min+' and '+max);return Math.round(n*100)/100;}};
 }
 const speed=paired('Reading speed','readAloudSpeed',.6,5,'×',settings.speed??1);
 const gain=paired('Volume','readAloudGainDb',-18,12,'dB',settings.gainDb??0);
 const pitch=paired('Pitch','readAloudPitchSemitones',-4,4,'st',settings.pitchSemitones??0);
 const bass=paired('Bass','readAloudBassDb',-12,12,'dB',settings.bassDb??0);
 const treble=paired('Treble','readAloudTrebleDb',-12,12,'dB',settings.trebleDb??0);
 const formant=field('Preserve formant when adjusting pitch',checkbox('readAloudFormantPreserve',settings.formantPreserve!==false));
 const seed=field('Seed',Object.assign(document.createElement('input'),{id:'readAloudSeed',type:'number',min:'0',max:'2147483647',step:'1',value:settings.seed??100}));
 seed.title='Passed to the speech model. Deterministic models may ignore it.';
 const note=document.createElement('p');note.className='hint';note.textContent='Seed is passed to the speech model; deterministic models may ignore it. Auto Read synthesizes on the Nori server even when the browser is closed. No playback is saved. Browser sound may require a click to activate.';content.append(note);
 return ()=>{const s=Number(seed.value);if(seed.value===''||!Number.isSafeInteger(s)||s<0||s>2147483647)throw Error('Seed must be an integer between 0 and 2147483647');return {enabled:enabled.checked,autoRead:auto.checked,keepLoaded:keep.checked,provider:provider.value,model:model.value,voice:voice.value,speed:speed.read(),gainDb:gain.read(),pitchSemitones:pitch.read(),bassDb:bass.read(),trebleDb:treble.read(),formantPreserve:formant.checked,seed:s};};
}
