import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createApp} from '../src/server.js';import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const exercise=['# Nori playback exercise','','\x60\x60\x60notescript','tempo: 120','time: 4/4','key: C major','','track Piano','sound: piano','bar 1: C4 q | E4 q | R q | G4 q','\x60\x60\x60',''].join('\n');
test('NoteScript Play mode imports original .md, renders native audition and non-silent WAV without a model, rejects overwrite and external references', {timeout:120000},async()=>{
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-notescript-'));const app=createApp({dataDir:dir,modelBackend:{base:'mock://music',models:async()=>[]},enableAutomaticMemory:false});try{
await listenFetchSafe(app.server);const base='http://127.0.0.1:'+app.server.address().port;const get=u=>fetch(base+u),post=(u,b)=>fetch(base+u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});
const modes=await get('/notescript/status');assert.equal(modes.status,200);assert.equal((await modes.json()).state,'unloaded');assert.equal(fs.existsSync(path.join(dir,'NoteScript')),false);
const page=await get('/notescript/');assert.equal(page.status,200);const html=await page.text();assert.match(html,/NoteScript/);assert.match(html,/id="keyboard"/);assert.match(html,/id="noriNoteImport"/);
const ok=await post('/notescript/v1/projects',{name:'Exercise.md',markdown:exercise});assert.equal(ok.status,200);assert.equal((await ok.json()).name,'Exercise.md');
const second=await post('/notescript/v1/projects',{name:'Exercise.md',markdown:exercise.replace('tempo: 120','tempo: 96')});assert.equal(second.status,409);
const bad=await post('/notescript/v1/projects',{name:'Escape.md',markdown:exercise.replace('sound: piano','sound: pack:../private')});assert.equal(bad.status,400);
const list=await get('/notescript/v1/projects');assert.equal((await list.json()).projects.length,1);
const audio=await get('/notescript/v1/transport/audio?project=Exercise.md');assert.equal(audio.status,200);assert.match(audio.headers.get('content-type'),/audio\/wav/);const wav=Buffer.from(await audio.arrayBuffer());assert.equal(wav.toString('ascii',0,4),'RIFF');assert.ok(wav.length>10000);assert.ok(wav.subarray(44).some(x=>x!==0));
const audition=await get('/notescript/v1/audition/audio?pack=piano&note=60');assert.equal(audition.status,200);assert.equal(Buffer.from(await audition.arrayBuffer()).toString('ascii',0,4),'RIFF');
assert.equal((await post('/notescript/v1/projects/delete',{project:'Exercise.md'})).status,404);assert.equal(fs.readFileSync(path.join(dir,'NoteScript','projects','Exercise.md'),'utf8'),exercise);
const raw=await get('/notescript/v1/project-file?project=Exercise.md');assert.equal(raw.status,200);const record=await raw.json();assert.equal(record.markdown,exercise);assert.match(record.sha256,/^[a-f0-9]{64}$/);
assert.equal((await get('/notescript/v1/project-file?project=..%2Foutside.md')).status,400);
assert.equal((await post('/notescript/v1/project-file/delete',{name:'Exercise.md',sha256:'0'.repeat(64),confirm:true})).status,409);
assert.equal((await post('/notescript/v1/project-file/delete',{name:'Exercise.md',sha256:record.sha256})).status,400);
assert.equal((await post('/notescript/v1/project-file/delete',{name:'Exercise.md',sha256:record.sha256,confirm:true})).status,200);
assert.equal(fs.existsSync(path.join(dir,'NoteScript','projects','Exercise.md')),false);
assert.equal((await(await get('/notescript/v1/projects')).json()).projects.length,0);
}finally{await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}});
