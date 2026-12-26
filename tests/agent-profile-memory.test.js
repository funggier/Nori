import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const tool=(name,args)=>({id:'call-memory',function:{name,arguments:args}});
const response=(calls,content='')=>({role:'assistant',content,tool_calls:calls});
const parseToolResult=value=>JSON.parse(value.content);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

test('Agent retrieves profile Memory on demand with Group isolation, explicit Global scope and redacted usage telemetry',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-profile-memory-'));
 const callCounts=new Map(),systemPrompts=[];
 const model={
  base:'mock://profile-memory',
  async models(){return[{id:'mock',name:'mock'}]},
  async chat({messages,returnMessage,tools}){
   systemPrompts.push(messages[0]?.content||'');
   assert.equal(returnMessage,true);
   assert.ok(tools.some(item=>item.function.name==='nori_search_profile_memory'));
   const user=messages.filter(item=>item.role==='user').at(-1).content;
   const results=messages.filter(item=>item.role==='tool').map(parseToolResult);
   const key=user.split(':')[0];
   callCounts.set(key,(callCounts.get(key)||0)+1);
   if(!results.length){
    if(key==='group')return response([tool('nori_search_profile_memory',{query:'detailed technical logs',scope:'group'})]);
    if(key==='global')return response([tool('nori_search_profile_memory',{query:'concise Thai responses',scope:'global'})]);
    if(key==='other')return response([tool('nori_search_profile_memory',{query:'detailed technical logs',scope:'group'})]);
   }
   const data=results.at(-1);
   return response([],data.results.map(item=>item.text).join('; ')||'No matching profile evidence');
  }
 };
 const app=createApp({enableUnderstandingLifecycle:false,enableAutomaticMemory:false,
  dataDir:path.join(directory,'Data'),pluginDir:path.join(root,'Plugins'),modelBackend:model});
 await listenFetchSafe(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const chat=async(gid,sid,content)=>{
  const res=await fetch(base+'/api/groups/'+gid+'/sessions/'+sid+'/chat',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({content,model:'mock',useTools:true,thinkMode:'off'})});
  assert.equal(res.status,200);
  const events=await res.text();
  assert.match(events,/event: done/);
  return app.store.messages(gid,sid).filter(item=>item.role==='assistant').at(-1).content;
 };
 try{
  const a=app.store.createGroup('A'),b=app.store.createGroup('B');
  const sa=app.store.createSession(a.id,'A','mock'),sb=app.store.createSession(b.id,'B','mock');
  app.store.updateGlobal({expectedRevision:0,preferences:'G'.repeat(10000)});
  app.store.updateGroupMemory(a.id,{expectedRevision:0,preferences:'L'.repeat(10000)});
  const global=app.store.addGlobalMemoryEvidence({expectedRevision:1,kind:'explicit',
   text:'User prefers concise Thai responses across all projects',sourceRef:'operator:global'});
  app.store.reviewGlobalMemoryEvidence({expectedRevision:global.revision,id:global.entries[0].id,status:'active'});
  const local=app.store.addGroupMemoryEvidence(a.id,{expectedRevision:1,kind:'explicit',
   text:'User prefers detailed technical logs in the Nori group',sourceRef:'operator:group'});
  app.store.reviewGroupMemoryEvidence(a.id,{expectedRevision:local.revision,id:local.entries[0].id,status:'active'});

  assert.match(await chat(a.id,sa.id,'group: find my local preference'),/detailed technical logs/);
  assert.match(await chat(a.id,sa.id,'global: find my cross-project preference'),/concise Thai responses/);
  assert.equal(await chat(b.id,sb.id,'other: check whether Group A details are visible'),'No matching profile evidence',
   'Group B cannot retrieve Group A private profile evidence');
  assert.equal(callCounts.get('group'),2);
  assert.equal(callCounts.get('global'),2);
  assert.equal(callCounts.get('other'),2);
  assert.ok(systemPrompts[0].includes('G'.repeat(700))&&!systemPrompts[0].includes('G'.repeat(701)),
   'Global profile fields are bounded before entering model context');
  assert.ok(systemPrompts[0].includes('L'.repeat(700))&&!systemPrompts[0].includes('L'.repeat(701)),
   'Group profile fields are bounded before entering model context');
  assert.ok(systemPrompts.some(p=>p.includes('G'.repeat(700))&&!p.includes('L'.repeat(700))),
   'Global context is shared, while another Group does not receive private Group Memory');

  const activityFile=path.join(directory,'Data','SessionGroups',a.id,'Sessions',sa.id,'agent-events.jsonl');
  const activity=fs.readFileSync(activityFile,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const accesses=activity.filter(item=>item.event==='memory_access');
  assert.ok(accesses.some(item=>item.summary==='search_profile_memory scope=group results=1'));
  assert.ok(accesses.some(item=>item.summary==='search_profile_memory scope=global results=1'));
  assert.ok(accesses.every(item=>!Object.hasOwn(item,'query')&&!JSON.stringify(item).includes('detailed technical logs')),
   'Persistent telemetry records source, scope and result count only, never query or memory content');
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.autoMemory.close();await app.epiweaveBroker.close();await app.groupContinuity.close();
  await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
  fs.rmSync(directory,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 }
});
