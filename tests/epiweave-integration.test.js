import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createApp} from '../src/server.js';
import {runAgentTurn} from '../src/core/agent.js';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const PLUGINS=path.join(ROOT,'Plugins');
const example={subject:{name:'ExampleAudio',kind:'software'},predicate:'uses',object:'RNNoise',verification:'observed',
  source:{kind:'context',ref:'test:run',groupId:'spoofed-group',sessionId:'spoofed-session'},dedupeKey:'nori-epiweave-test:source-1'};
const provider={base:'mock://epiweave',async models(){return []},async chat(){throw new Error('Agent fake provider not selected')}};

async function start(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-epiweave-'));
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(root,'Data'),pluginDir:PLUGINS,modelBackend:provider});
  await listenFetchSafe(app.server);
  t.after(async()=>{
    await new Promise(r=>app.server.close(r));
    await app.tools.close();
    await app.memory.close();
    await app.epiweaveBroker?.close();
    fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  });
  async function req(p,method='GET',data){
    const res=await fetch('http://127.0.0.1:'+app.server.address().port+p,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
    return {status:res.status,data:await res.json()};
  }
  return {root,...app,req};
}

test('EpiWeave broker uses one global DB across groups, survives deletion, enforces Ask/Allow and Reset while Nori is live',async t=>{
  const {root,store,epiweaveBroker:b,req}=await start(t);
  assert.ok(b,'EpiWeave broker must be independently installed in Nori');
  const a=store.createGroup('Audio A'),other=store.createGroup('Audio B');
  const s=store.createSession(a.id,'Origin','mock');
  const found=await req('/api/plugins');
  assert.ok(found.data.plugins.some(p=>p.id==='EpiWeave'&&p.capabilities.tools));
  const list=await req('/api/groups/'+a.id+'/plugins/EpiWeave/tools');
  assert.equal(list.status,200);
  assert.ok(list.data.tools.some(x=>x.name==='epiweave_record'));
  assert.ok(!list.data.tools.some(x=>x.name.includes('reset')),'Global knowledge Reset must never be an agent tool');
  store.setPluginAccess(a.id,'EpiWeave',false,0);
  await assert.rejects(()=>b.prepare(a.id,'epiweave_record',example),e=>e.status===403);
  store.setPluginAccess(a.id,'EpiWeave',true,1);
  store.setPluginPermission(a.id,'EpiWeave','ask',2);
  store.setPluginAccess(other.id,'EpiWeave',true,0);
  let aTicket=await b.prepare(a.id,'epiweave_record',example,{sessionId:s.id});
  assert.equal(aTicket.requiresConfirmation,true);
  await assert.rejects(()=>b.execute(a.id,aTicket.ticketId,false),e=>e.status===403);
  assert.equal((await b.execute(a.id,aTicket.ticketId,true)).success,true);
  await assert.rejects(()=>b.execute(a.id,aTicket.ticketId,true),e=>e.status===404);
  const cross=await b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'});
  assert.equal((await b.execute(other.id,cross.ticketId,true)).result.structuredContent.result.length,1);
  const foundClaim=(await b.execute(other.id,(await b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'})).ticketId,true)).result.structuredContent.result[0];
  assert.equal(foundClaim.sourceGroup,a.id);
  assert.equal(foundClaim.sourceSession,s.id);
  assert.equal(foundClaim.subject,'ExampleAudio');
  assert.notEqual(foundClaim.sourceGroup,'spoofed-group');
  assert.notEqual(foundClaim.sourceSession,'spoofed-session');
  const status=await req('/api/groups/'+other.id+'/plugins/EpiWeave/tools');
  assert.equal(status.status,200);
  // The deleted origin Session and Group are not foreign keys of knowledge.
  assert.equal((await req('/api/groups/'+a.id+'/sessions/'+s.id,'DELETE',{confirmTitle:s.title,permanent:true})).status,200);
  assert.equal((await req('/api/groups/'+a.id,'DELETE',{confirmName:a.name,permanent:true})).status,200);
  const still=await b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'});
  const retained=await b.execute(other.id,still.ticketId,true);
  assert.equal(retained.result.structuredContent.result.length,1);
  assert.ok(fs.existsSync(path.join(root,'Data','Global','EpiWeave','epiweave.sqlite')));
  const rev=store.getPluginAccess(other.id).revision;
  assert.throws(()=>store.setPluginPermission(other.id,'EpiWeave','allow',rev,false),e=>e.status===403);
  store.setPluginPermission(other.id,'EpiWeave','allow',rev,true);
  const allowed=await b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'});
  assert.equal(allowed.requiresConfirmation,false);
  assert.equal((await b.execute(other.id,allowed.ticketId,false)).success,true);
  // Reset independent of Nori service, through real operator script.
  const reset=spawnSync('cmd.exe',['/d','/c',path.join(PLUGINS,'EpiWeave','Reset-Data.cmd'),'--yes'],{
    cwd:root,env:{...process.env,EPIWEAVE_DATA_DIR:path.join(root,'Data','Global','EpiWeave')},
    encoding:'utf8',timeout:10000});
  assert.equal(reset.status,0,reset.stderr);
  const after=await b.execute(other.id,(await b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'})).ticketId,false);
  assert.equal(after.result.structuredContent.result.length,0);
  assert.equal((await req('/api/health')).data.ok,true);
  const log=fs.readFileSync(path.join(root,'Data','SessionGroups',other.id,'Tools','audit.jsonl'),'utf8');
  assert.ok(log.includes('epiweave_search'));
  assert.ok(!log.includes('ExampleAudio'),'audit must not store raw queries');
});

test('EpiWeave stale approval, disabled group and writable provenance are isolated',async t=>{
  const {store,epiweaveBroker:b}=await start(t);
  const a=store.createGroup('Alpha'),other=store.createGroup('Beta');
  store.setPluginAccess(other.id,'EpiWeave',false,0);
  store.setPluginAccess(a.id,'EpiWeave',true,0);
  const pending=await b.prepare(a.id,'epiweave_record',example);
  store.setPluginPermission(a.id,'EpiWeave','allow',1,true);
  await assert.rejects(()=>b.execute(a.id,pending.ticketId,true),e=>e.status===409);
  const current=await b.prepare(a.id,'epiweave_record',example);
  assert.equal(current.requiresConfirmation,false);
  assert.equal((await b.execute(a.id,current.ticketId,false)).success,true);
  await assert.rejects(()=>b.prepare(other.id,'epiweave_search',{query:'ExampleAudio'}),e=>e.status===403);
  store.setPluginAccess(a.id,'EpiWeave',false,2);
  await assert.rejects(()=>b.prepare(a.id,'epiweave_search',{query:'ExampleAudio'}),e=>e.status===403);
  assert.equal((await b.tools(other.id)).length>0,true,'metadata remains discoverable');
});

test('Nori agent can discover and invoke EpiWeave through existing tool protocol',async t=>{
  const {store,epiweaveBroker:b}=await start(t);
  const group=store.createGroup('Chat Agent');
  store.setPluginAccess(group.id,'EpiWeave',true,0);
  store.setPluginPermission(group.id,'EpiWeave','allow',1,true);
  let turn=0;
  const calls=[
    {function:{name:'nori_find_plugins',arguments:{query:'EpiWeave'}}},
    {function:{name:'nori_read_skill',arguments:{pluginId:'EpiWeave'}}},
    {function:{name:'nori_find_tools',arguments:{pluginId:'EpiWeave',query:'epiweave_record'}}},
    {function:{name:'nori_use_tool',arguments:{pluginId:'EpiWeave',name:'epiweave_record',arguments:example}}},
    {function:{name:'nori_find_tools',arguments:{pluginId:'EpiWeave',query:'epiweave_search'}}},
    {function:{name:'nori_use_tool',arguments:{pluginId:'EpiWeave',name:'epiweave_search',arguments:{query:'ExampleAudio'}}}}
  ];
  const fake={async chat({messages}){return turn<calls.length?{content:'',tool_calls:[calls[turn++]]}:{content:'Knowledge retrieved',tool_calls:[]}}};
  const registry={discover:q=>q==='epiweave'?[{id:'EpiWeave',name:'EpiWeave',description:'global knowledge',capabilities:{skill:true,tools:true}}]:[],
    readSkill:()=>({id:'EpiWeave',content:'EpiWeave knowledge instructions',references:[],capabilities:{skill:true,tools:true}})};
  const result=await runAgentTurn({modelBackend:fake,model:'mock',messages:[{role:'user',content:'record and find knowledge'}],registry,broker:null,creativeBroker:null,webBroker:null,epiweaveBroker:b,groupId:group.id,
    isPluginEnabled:()=>true,requestApproval:async()=>true,maxRounds:12,maxActions:5});
  assert.equal(result.content,'Knowledge retrieved');
  assert.ok(result.trace.some(x=>x.pluginId==='EpiWeave'&&x.status==='success'));
  const knowledge=await b.execute(group.id,(await b.prepare(group.id,'epiweave_search',{query:'ExampleAudio'})).ticketId,false);
  assert.equal(knowledge.result.structuredContent.result.length,1);
});

test('EpiWeave HTTP control surface persists Group permission and allows only explicit approved calls',async t=>{
  const {store,req}=await start(t);
  const group=store.createGroup('Operator');
  store.setPluginAccess(group.id,'EpiWeave',false,0);
  const base='/api/groups/'+group.id+'/plugins/EpiWeave';
  assert.equal((await req(base+'/tools')).status,200,'metadata visible when disabled');
  assert.equal((await req(base+'/prepare','POST',{toolName:'epiweave_search',arguments:{query:'a'}})).status,403);
  const enabled=await req(base+'/enable','PUT',{enabled:true,expectedRevision:1});
  assert.equal(enabled.status,200);
  assert.equal(enabled.data.access.revision,2);
  store.setPluginPermission(group.id,'EpiWeave','ask',2);
  const denyAllow=await req(base+'/permission','PUT',{permission:'allow',expectedRevision:3,acknowledgedRisk:false});
  assert.equal(denyAllow.status,403);
  const ask=await req(base+'/prepare','POST',{toolName:'epiweave_stats',arguments:{}});
  assert.equal(ask.status,200);
  assert.equal(ask.data.approval.requiresConfirmation,true);
  assert.equal((await req(base+'/execute','POST',{ticketId:ask.data.approval.ticketId,confirmed:false})).status,403);
  assert.equal((await req(base+'/execute','POST',{ticketId:ask.data.approval.ticketId,confirmed:true})).status,200);
  const allow=await req(base+'/permission','PUT',{permission:'allow',expectedRevision:3,acknowledgedRisk:true});
  assert.equal(allow.status,200);
  const a=await req(base+'/prepare','POST',{toolName:'epiweave_stats',arguments:{}});
  assert.equal(a.data.approval.requiresConfirmation,false);
  assert.equal((await req(base+'/execute','POST',{ticketId:a.data.approval.ticketId,confirmed:false})).status,200);
  const ui=await req('/api/plugins');
  assert.ok(ui.data.plugins.some(p=>p.id==='EpiWeave'));
});

test('standalone Reset-Data.cmd uses relocated Nori global path without requiring a running Nori or env override',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-reset-offline-'));
  const plugin=path.join(root,'Plugins','EpiWeave');
  fs.mkdirSync(path.join(plugin,'vendor'),{recursive:true});
  fs.mkdirSync(path.join(root,'Data','Global','EpiWeave'),{recursive:true});
  for(const file of ['store.mjs','reset.mjs'])
    fs.copyFileSync(path.join(PLUGINS,'EpiWeave','vendor',file),path.join(plugin,'vendor',file));
  for(const file of ['Reset-Data.cmd','Status-EpiWeave.cmd'])
    fs.copyFileSync(path.join(PLUGINS,'EpiWeave',file),path.join(plugin,file));
  const db=path.join(root,'Data','Global','EpiWeave','epiweave.sqlite');
  // Import the same independently runnable store used by EpiWeave's MCP server.
  const source=fs.readFileSync(path.join(plugin,'vendor','store.mjs'),'utf8');
  assert.match(source,/export class KnowledgeStore/);
  const env={...process.env};
  delete env.EPIWEAVE_DATA_DIR;
  try{
    const seed=spawnSync(process.execPath,['--input-type=module','-e',
      "import {KnowledgeStore} from './Plugins/EpiWeave/vendor/store.mjs'; const s=new KnowledgeStore();s.record({subject:'OfflineNori',predicate:'status',object:'retained'});s.close();"],{
      cwd:root,env:{...env,EPIWEAVE_DATA_DIR:path.join(root,'Data','Global','EpiWeave')},encoding:'utf8',timeout:8000});
    assert.equal(seed.status,0,seed.stderr);
    const status=spawnSync('cmd.exe',['/d','/c',path.join(plugin,'Status-EpiWeave.cmd')],{cwd:os.tmpdir(),env,encoding:'utf8',timeout:8000});
    assert.equal(status.status,0,status.stderr);
    assert.match(status.stdout,/Claims: 1/);
    const refuse=spawnSync('cmd.exe',['/d','/c',path.join(plugin,'Reset-Data.cmd')],{cwd:os.tmpdir(),env,input:'notY\n',encoding:'utf8',timeout:8000});
    assert.equal(refuse.status,0,refuse.stderr);
    assert.match(refuse.stdout,/Cancelled/);
    const yes=spawnSync('cmd.exe',['/d','/c',path.join(plugin,'Reset-Data.cmd')],{cwd:os.tmpdir(),env,input:'Y\n',encoding:'utf8',timeout:8000});
    assert.equal(yes.status,0,yes.stderr);
    assert.match(yes.stdout,/RESET SUCCESS/);
    const after=spawnSync('cmd.exe',['/d','/c',path.join(plugin,'Status-EpiWeave.cmd')],{cwd:os.tmpdir(),env,encoding:'utf8',timeout:8000});
    assert.equal(after.status,0,after.stderr);
    assert.match(after.stdout,/Claims: 0/);
    assert.ok(fs.existsSync(db));
  }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
