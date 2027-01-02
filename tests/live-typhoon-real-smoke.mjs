// Explicit opt-in actual native Typhoon integration. No credentials or model assets stored in source.
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const endpoint=process.env.NORI_TYPHOON_ENDPOINT,tokenPath=process.env.NORI_TYPHOON_TOKEN_FILE,fixture=process.env.NORI_TYPHOON_FIXTURE;
if(!endpoint||!tokenPath||!fixture)throw Error('Explicit authorized Typhoon endpoint, token file and 16k mono PCM WAV fixture required');
const apiKey=(await fs.readFile(tokenPath,'utf8')).trim(),id='typhoon2-audio-8b-q4-cpu',model='typhoon://'+id,dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-typhoon-real-'));
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=600000)=>{const end=Date.now()+ms;while(Date.now()<end){const d=await fn();if(d)return d;await nap(1000);}throw Error('Timed out waiting for verified runtime result');};
const wav=await fs.readFile(fixture);assert.equal(wav.toString('ascii',0,4),'RIFF');let pcm=null;for(let p=12;p+8<wav.length;){const name=wav.toString('ascii',p,p+4),len=wav.readUInt32LE(p+4);if(name==='fmt '){assert.equal(wav.readUInt16LE(p+8),1);assert.equal(wav.readUInt16LE(p+10),1);assert.equal(wav.readUInt32LE(p+12),16000);assert.equal(wav.readUInt16LE(p+22),16);}if(name==='data')pcm=wav.subarray(p+8,p+8+len);p+=8+len+(len%2);}assert.ok(pcm?.length);
let supervisorCalls=0;
const backend={base:'mock://supervisor-fixture-only',models:async()=>[{id:'supervisor',name:'Fixture supervisor'}],async chat(o){if(o.messages[0]?.content.includes('Nori Role Understanding')){supervisorCalls++;return JSON.stringify({summary:'Native dialogue verified',work:[]});}throw Error('Unexpected nonnative generation');}};
const app=createApp({dataDir:dir,enableScopedSessions:true,enableAutomaticMemory:false,modelBackend:backend});
let api;
try{
 await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;
 api=async(url,method='GET',body)=>{const r=await fetch(base+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error('Nori route '+url+' HTTP '+r.status+' '+String(d.error||'').slice(0,200));return d;};
 const v='/api/live-voice';await api(v+'/settings','PUT',{stsProvider:'typhoon',typhoonEndpoint:endpoint,typhoonApiKey:apiKey,typhoonModel:id,stsEnabled:true,agentEnabled:true,stsLanguage:'th',stsSilenceSeconds:.6});
 const catalog=await api('/api/models');const selected=catalog.models.find(m=>m.id===model);assert.ok(selected);assert.equal(selected.toolsAvailable,false);
 await api(v+'/typhoon/control','POST',{action:'load',model:id});
 const ready=await wait(async()=>{const s=await api(v+'/typhoon/status');if(s.resident?.state==='failed')throw Error('Actual Typhoon resident preload failed');return s.resident?.state==='loaded'?s:null;},480000);
 console.log('ACTUAL_NORI_PROVIDER_LOADED',JSON.stringify({model,worker:ready.resident.pid,resources:ready.resources}));
 for(const kind of ['talk','agent']){
  const {group}=await api('/api/groups','POST',{name:'Native '+kind});const gid=group.id,sid=group.rootSessionId;app.store.updateSession(gid,sid,{model});
  if(kind==='talk')app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,roleConfiguration:{mode:'split_conversation',understanding:'supervisor'}});
  const lease=await api(v+'/start','POST',{gid,sid,kind,mode:'sts',model});const ctl=new AbortController(),audio=[],events=[];
  const response=await fetch(base+v+'/'+lease.id+'/events',{signal:ctl.signal});assert.equal(response.status,200);
  const listen=(async()=>{const reader=response.body.getReader(),decoder=new TextDecoder();let buf='';try{for(;;){const x=await reader.read();if(x.done)break;buf+=decoder.decode(x.value,{stream:true});let i;while((i=buf.indexOf('\n'))!==-1){const l=buf.slice(0,i);buf=buf.slice(i+1);if(!l.startsWith('data: '))continue;const e=JSON.parse(l.slice(6));events.push(e.type);if(e.type==='chunk')audio.push(Buffer.from(e.pcm,'base64'));}}}catch(e){if(!ctl.signal.aborted)throw e;}})();
  const start=Date.now();try{let seq=0;for(let p=0;p<pcm.length;p+=6400)await api(v+'/'+lease.id+'/frame','POST',{seq:seq++,pcm:pcm.subarray(p,p+6400).toString('base64')});for(let j=0;j<5;j++)await api(v+'/'+lease.id+'/frame','POST',{seq:seq++,pcm:Buffer.alloc(6400).toString('base64')});
   const result=await wait(()=>{const rows=app.store.messages(gid,sid,50);const user=rows.find(m=>m.role==='user'),assistant=rows.find(m=>m.role==='assistant');return user&&assistant&&events.includes('native-committed')?{user,assistant}:null;},900000);
   const bytes=Buffer.concat(audio);assert.ok(bytes.length>0&&bytes.some(x=>x!==0));assert.equal(result.assistant.provider,'typhoon');assert.equal(result.assistant.model,model);assert.ok(result.user.content.trim());assert.ok(result.assistant.content.trim());
   console.log('ACTUAL_NORI_TYPHOON_TURN',JSON.stringify({kind,text:result.assistant.content,transcript:result.user.content,bytes:bytes.length,seconds:bytes.length/32000,wallMs:Date.now()-start,supervisorCalls}));
   await fs.writeFile(path.join(dir,'actual-'+kind+'.pcm'),bytes);
  }finally{await api(v+'/'+lease.id+'/stop','POST',{}).catch(()=>{});ctl.abort();await listen.catch(()=>{});}
 }
 assert.ok(supervisorCalls>=1,'Split LiveTalk Supervisor received actual transcript');
 const unload=await api(v+'/typhoon/control','POST',{action:'unload',model:id});assert.equal(unload.state,'unloaded');console.log('ACTUAL_NORI_TYPHOON_BOTH_MODES_PASS');
}finally{
 if(api)await api('/api/live-voice/typhoon/control','POST',{action:'unload',model:id}).catch(()=>{});
 if(app.server.listening)await new Promise(r=>app.server.close(r));
 await fs.rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
