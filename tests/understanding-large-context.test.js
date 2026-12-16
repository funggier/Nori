import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {runAgentTurn} from '../src/core/agent.js';
import {createPluginRegistry} from '../src/core/plugins.js';

async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-understanding-large-')),store=createStore(dir);
 const gid=store.createGroup('Large understanding').id,other=store.createGroup('Other').id;
 const memory=createUnderstandingManager({store});
 t.after(async()=>{await memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 const before=await memory.read(gid);
 const evidence=Array.from({length:26},(_,i)=>({claim:'Evidence '+i+' '+String(i).padEnd(1150,'x'),source:'fixture:'+i,status:'reported'}));
 const snapshot={...before.understanding,current_state:'Summary '+ 'S'.repeat(15500),requirements:['Keep all original constraints'],decisions:['Never write production files'],next_steps:['Inspect only'],evidence};
 await memory.save(gid,{expectedRevision:0,understanding:snapshot,changeReason:'Large synthetic fixture'});
 return {memory,gid,other,snapshot,store};
}

test('Understanding bootstrap preserves whole explicit requirements and decisions even past the former character cutoff',async t=>{
 const f=await fixture(t),prompt=await f.memory.bootstrap(f.gid);
 assert.match(prompt,/Keep all original constraints/);
 assert.match(prompt,/Never write production files/);
 assert.match(prompt,/omitted|not included/i);
 assert.match(prompt,/nori_read_understanding/);
 assert.deepEqual((await f.memory.read(f.gid)).understanding,f.snapshot);
 assert.doesNotMatch(await f.memory.bootstrap(f.other),/Never write production files/);
});

test('Large snapshot pages reconstruct exact data and reject stale or changed query cursors',async t=>{
 const f=await fixture(t),record=await f.memory.read(f.gid);
 const {understandingReadView}=await import('../src/core/understanding/projection.js');
 const chunks=new Map();let cursor=null,pageCount=0;
 do{
  const page=understandingReadView(record,{cursor});
  assert.equal(page.revision,1);assert.equal(page.partial,true);
  assert.ok(JSON.stringify(page).length<=12000);
  for(const e of page.entries){
   const key=e.field+':'+e.index,old=chunks.get(key)||'';
   assert.equal(e.offset,Array.from(old).length);
   chunks.set(key,old+e.text);
  }
  cursor=page.nextCursor;pageCount++;
  assert.ok(pageCount<40);
 }while(cursor);
 assert.ok(pageCount>1);
 assert.equal(chunks.get('current_state:0'),f.snapshot.current_state);
 assert.equal(chunks.get('decisions:0'),f.snapshot.decisions[0]);
 for(let i=0;i<f.snapshot.evidence.length;i++)assert.deepEqual(JSON.parse(chunks.get('evidence:'+i)),f.snapshot.evidence[i]);
 const first=understandingReadView(record);
 assert.throws(()=>understandingReadView(record,{cursor:first.nextCursor,query:'different'}),/stale or query changed/);
 assert.throws(()=>understandingReadView({...record,revision:2},{cursor:first.nextCursor}),/stale or query changed/);
 const query=understandingReadView(record,{query:'fixture:25'});
 assert.equal(query.entries.every(e=>e.field==='evidence'&&e.index===25),true);
 assert.deepEqual(JSON.parse(query.entries.map(e=>e.text).join('')),f.snapshot.evidence[25]);
 assert.equal(understandingReadView(record,{query:'unmatched phrase'}).totalChunks,0);
 const small=await f.memory.read(f.other);
 assert.deepEqual(understandingReadView(small),{revision:small.revision,understanding:small.understanding});
});

test('Agent reads large Understanding as valid bounded JSON and can retrieve a late evidence item',async t=>{
 const f=await fixture(t);
 const registry=createPluginRegistry(path.resolve('Plugins'));
 const tool=(name,args)=>({function:{name,arguments:args}});
 let step=0,cursor,firstPage,found;
 const modelBackend={async chat({messages}){
  const last=messages.filter(m=>m.role==='tool').at(-1);
  if(step===0){step++;return {content:'',tool_calls:[tool('nori_find_plugins',{query:'OngoingUnderstanding'})]};}
  if(step===1){step++;return {content:'',tool_calls:[tool('nori_read_skill',{pluginId:'OngoingUnderstanding'})]};}
  if(step===2){step++;return {content:'',tool_calls:[tool('nori_read_understanding',{})]};}
  if(step===3){step++;firstPage=JSON.parse(last.content);cursor=firstPage.nextCursor;return {content:'',tool_calls:[tool('nori_read_understanding',{cursor})]};}
  if(step===4){step++;const page=JSON.parse(last.content);assert.ok(page.entries.length);return {content:'',tool_calls:[tool('nori_read_understanding',{query:'fixture:25'})]};}
  found=JSON.parse(last.content);return {content:'Read fixture evidence',tool_calls:[]};
 }};
 const result=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Inspect the saved Understanding'}],
  registry,broker:{},groupId:f.gid,memory:f.memory,isPluginEnabled:()=>true,maxRounds:8});
 assert.equal(firstPage.partial,true);assert.ok(cursor);
 assert.deepEqual(JSON.parse(found.entries.map(e=>e.text).join('')),f.snapshot.evidence[25]);
 assert.equal(result.content,'Read fixture evidence');
 assert.equal((await f.memory.read(f.gid)).revision,1);
});
