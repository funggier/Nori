import fs from 'node:fs';import {createHash,randomUUID} from 'node:crypto';import path from 'node:path';import {parentPort,workerData} from 'node:worker_threads';
import {createControlService} from './vendor/src/control/service.js';
import {parseSong} from './vendor/src/parser.js';import {compileTimeline} from './vendor/src/timeline.js';
const root=workerData.root, vendor=new URL('./vendor/',import.meta.url);
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const safeName=(value)=>{if(typeof value!=='string'||!value.trim()||value.length>180||!value.toLowerCase().endsWith('.md')||/[<>:"/\\|?*\u0000-\u001f]/u.test(value)||/[. ]$/.test(value)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:[.]|$)/i.test(value))fail('Choose a valid .md filename');return value;};
const pack=/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,119}$/u, instrument=/^(?:SFZ|SF2|SF3)\/[\p{L}\p{N}][\p{L}\p{N} _-]{0,119}$/iu;
const projectFile=name=>path.join(root,'projects',safeName(name));
function checked(markdown){if(typeof markdown!=='string'||!markdown.trim()||Buffer.byteLength(markdown)>2*1024*1024)fail('NoteScript file must be 1 byte–2 MiB');const song=parseSong(markdown);for(const t of song.tracks){if(t.sound&&!pack.test(t.sound)||t.instrument&&!instrument.test(t.instrument))fail('Use an installed sound or instrument ID, not a file path');}
 const timeline=compileTimeline(song);const seconds=timeline.endQuarter*60/song.config.tempo;if(!Number.isFinite(seconds)||seconds>20*60||timeline.tracks.reduce((n,t)=>n+t.events.length,0)>100000)fail('Preview exceeds the 20 minute or 100,000 event limit',413);return {song,timeline,seconds};}
function readProjectFile(name){const f=projectFile(name),dir=path.dirname(f),real=fs.realpathSync(dir);if(path.resolve(real).toLowerCase()!==path.resolve(dir).toLowerCase())fail('Linked project folders are not supported',403);const st=fs.lstatSync(f,{throwIfNoEntry:false});if(!st||!st.isFile()||st.isSymbolicLink())fail('NoteScript project file is not available',404);if(st.size>2*1024*1024)fail('Project file exceeds 2 MiB',413);const data=fs.readFileSync(f);return {name,markdown:data.toString('utf8'),bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};}
function existing(name){const f=projectFile(name);const st=fs.lstatSync(f,{throwIfNoEntry:false});if(!st||!st.isFile()||st.isSymbolicLink())fail('NoteScript project is not available',404);checked(fs.readFileSync(f,'utf8'));return name;}
function json(data,status=200){return {status,data};}function wav(data){return{status:200,bytes:data.buffer,type:'audio/wav'};}
async function setup(){fs.mkdirSync(root,{recursive:true});const marker=path.join(root,'core-sounds-v0.4.3.ready');if(!fs.existsSync(marker)){
 const stage=fs.mkdtempSync(path.join(root,'.core-sounds-'));try{fs.cpSync(new URL('examples/sounds/',vendor),path.join(stage,'examples','sounds'),{recursive:true});process.env.NOTESCRIPT_GENERATE_ROOT=stage;await import('./vendor/scripts/generate-core-sounds.js');delete process.env.NOTESCRIPT_GENERATE_ROOT;
 for(const category of fs.readdirSync(path.join(stage,'examples','sounds'),{withFileTypes:true})){if(!category.isDirectory())continue;const dest=path.join(root,'sounds',category.name);fs.mkdirSync(dest,{recursive:true});for(const p of fs.readdirSync(path.join(stage,'examples','sounds',category.name),{withFileTypes:true})){if(!p.isDirectory())continue;const from=path.join(stage,'examples','sounds',category.name,p.name),to=path.join(dest,p.name);if(!fs.existsSync(to))fs.renameSync(from,to);}}
 fs.writeFileSync(marker,'NoteScript 0.4.3: deterministic generated core sounds\n',{flag:'wx'});
 }finally{delete process.env.NOTESCRIPT_GENERATE_ROOT;fs.rmSync(stage,{recursive:true,force:true});}}
 if(!fs.existsSync(path.join(root,'package.json')))fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'nori-notescript',version:'0.4.3',license:'MIT'}),{flag:'wx'});
 return createControlService(root);}
const service=await setup();parentPort.postMessage({ready:true});
function sourceOverride(q){if(!q.sourceType&&!q.sourceId)return null;if(q.sourceType==='sound'&&pack.test(q.sourceId)||q.sourceType==='instrument'&&instrument.test(q.sourceId))return{type:q.sourceType,id:q.sourceId};fail('Invalid preview source ID');}
async function dispatch(method,route,q={},b={}){
 const key=method+' '+route;switch(key){
 case 'GET /v1/health':return json(service.health());
 case 'GET /v1/capabilities':return json(service.capabilities());
 case 'GET /v1/projects':return json({projects:service.listProjects()});
 case 'GET /v1/project':return json(service.getProject(existing(q.project)));
 case 'GET /v1/project-file':return json(readProjectFile(q.project));
 case 'POST /v1/project-file/delete':{if(b.confirm!==true||typeof b.sha256!=='string'||!(/^[a-f0-9]{64}$/).test(b.sha256))fail('Confirm this exact project file before deleting');const record=readProjectFile(b.name);if(record.sha256!==b.sha256)fail('Project changed; read it again before deleting',409);fs.unlinkSync(projectFile(b.name));return json({name:b.name,deleted:true});}
 case 'GET /v1/studio/settings':return json(service.getStudioSettings());
 case 'GET /v1/sounds':return json({sounds:service.listPortableSoundsDetailed(),issues:service.listPortableSoundIssues()});
 case 'GET /v1/instruments':return json({instruments:service.listInstruments()});
 case 'GET /v1/live/status':return json(service.liveStatus());
 case 'GET /v1/transport/audio':return wav(service.getTransportPreview(existing(q.project),sourceOverride(q)));
 case 'GET /v1/audition/audio':if(!pack.test(q.pack||''))fail('Invalid sound ID');return wav(service.getAuditionAudio(q.pack,{note:q.note??null,trigger:q.trigger??null}));
 case 'GET /v1/audition/instrument':if(!instrument.test(q.instrument||''))fail('Invalid instrument ID');return wav(service.getInstrumentAuditionAudio(q.instrument,q.note,q.velocity||'96'));
 case 'POST /v1/projects':{const name=safeName(b.name);const parsed=checked(b.markdown);const file=projectFile(name);try{fs.writeFileSync(file,b.markdown,{encoding:'utf8',flag:'wx'});}catch(e){if(e.code==='EEXIST')fail('A project already exists with this filename',409);throw e;}return json({name,file,title:parsed.song.title,tracks:parsed.song.tracks.length,seconds:parsed.seconds,sha256:createHash('sha256').update(b.markdown).digest('hex')});}
 case 'TOOL /v1/render':{const project=existing(b.project);if(typeof b.name!=='string'||!b.name.toLowerCase().endsWith('.wav'))fail('Choose a new .wav filename');const name=safeName(b.name.slice(0,-4)+'.md').slice(0,-3)+'.wav',file=path.join(root,'exports',name);if(fs.existsSync(file))fail('An export already exists with this filename',409);const rendered=service.getProjectRenderAudio(project);const bytes=rendered.buffer;const temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.linkSync(temp,file);}catch(e){if(e.code==='EEXIST')fail('An export already exists with this filename',409);throw e;}finally{fs.rmSync(temp,{force:true});}const checkedBytes=fs.readFileSync(file);return json({project,name,file,bytes:checkedBytes.length,sha256:createHash('sha256').update(checkedBytes).digest('hex'),format:'wav'});}
 case 'POST /v1/analyze':{const a=checked(b.markdown);return json({valid:true,title:a.song.title,tracks:a.song.tracks.length,seconds:a.seconds,events:a.timeline.tracks.reduce((n,t)=>n+t.events.length,0)});}
 case 'POST /v1/studio/settings':return json(service.saveStudioSettings(b));
 case 'POST /v1/live/select':if(!instrument.test(b.instrument||''))fail('Invalid instrument ID');return json(await service.liveSelectInstrument(b.instrument));
 case 'POST /v1/live/note-on':return json(service.liveNoteOn(b.note,b.velocity));
 case 'POST /v1/live/note-off':return json(service.liveNoteOff(b.note));
 case 'POST /v1/live/sustain':return json(service.liveSustain(b.value??b.enabled));
 case 'POST /v1/live/all-notes-off':return json(service.liveAllNotesOff());
 case 'POST /v1/live/stop':return json(await service.liveStop());
 case 'POST /v1/transport/cache/clear':return json(service.clearTransportCache(b.project?existing(b.project):null));
 default:return json({error:'Unknown NoteScript Play operation'},404);
 }}
let chain=Promise.resolve();parentPort.on('message',m=>{chain=chain.then(async()=>{try{if(m.shutdown){await service.shutdown();parentPort.postMessage({id:m.id,status:200});parentPort.close();return;}const result=await dispatch(m.method,m.route,m.query,m.body);parentPort.postMessage({id:m.id,...result});}catch(e){parentPort.postMessage({id:m.id,status:e.status||400,data:{error:String(e.message||e)}});}})});
