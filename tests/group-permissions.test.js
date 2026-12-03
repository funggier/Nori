import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';

test('Plugin Allow/Ask is persisted once per SessionGroup and inherited by all existing and new Sessions, never another Group',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-group-allow-'));
 try{
  const store=createStore(path.join(dir,'Data'));
  const pluginDir=path.join(dir,'Plugins');
  fs.mkdirSync(path.join(pluginDir,'LocalComputer'),{recursive:true});
  fs.writeFileSync(path.join(pluginDir,'LocalComputer','plugin.json'),'{}');
  const g=store.createGroup('Workspace A'),b=store.createGroup('Workspace B');
  const s1=store.createSession(g.id,'Session 1','mock'),s2=store.createSession(g.id,'Session 2','mock');
  const other=store.createSession(b.id,'Isolated','mock');
  const calls=[];
  const broker=createToolBroker({pluginDir,store,adapter:{
   listLocalComputerTools:async()=>[{name:'test_read',description:'Test metadata',metadata:{safety:'read-only'},inputSchema:{type:'object'}}],
   invokeLocalComputer:async(name)=>{calls.push(name);return{isError:false,content:[{type:'text',text:'ok'}]}},
   closeLocalComputer:async()=>{}
  }});
  store.setPluginAccess(g.id,'LocalComputer',true,0);
  store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
  assert.equal(store.getPluginAccess(g.id).permissions.LocalComputer,'allow');
  assert.equal(store.getPluginAccess(b.id).permissions.LocalComputer,undefined);
  // The broker receives GroupId, not SessionId; permission applies to both.
  for(const session of [s1,s2]){
   assert.equal(store.getSession(g.id,session.id).id,session.id);
   const ticket=await broker.prepare(g.id,'test_read',{sessionLabel:session.title});
   assert.equal(ticket.permission,'allow');
   assert.equal(ticket.requiresConfirmation,false);
   assert.equal((await broker.execute(g.id,ticket.ticketId,false)).success,true);
  }
  const next=store.createHandoffSession(g.id,s2.id,{summary:'Verified user-supplied history note for the next Session',title:'Session 3 after Rollover'});
  assert.equal(store.getSession(g.id,next.id).handoff.sourceSessionId,s2.id);
  const inherited=await broker.prepare(g.id,'test_read',{});
  assert.equal(inherited.requiresConfirmation,false);
  assert.equal((await broker.execute(g.id,inherited.ticketId,false)).success,true);
  assert.equal(calls.length,3);
  await assert.rejects(()=>broker.prepare(b.id,'test_read',{sessionId:other.id}),e=>e.status===403);
  // Access remains per Group after reboot, not reauthorized per Session.
  const restarted=createStore(path.join(dir,'Data'));
  assert.equal(restarted.getPluginAccess(g.id).permissions.LocalComputer,'allow');
  assert.equal(restarted.getPluginAccess(b.id).permissions.LocalComputer,undefined);
  // Changing Group permission invalidates already prepared tickets.
  const stale=await broker.prepare(g.id,'test_read',{});
  store.setPluginPermission(g.id,'LocalComputer','ask',2);
  await assert.rejects(()=>broker.execute(g.id,stale.ticketId,true),e=>e.status===409);
  const asks=await broker.prepare(g.id,'test_read',{});
  assert.equal(asks.requiresConfirmation,true);
  await assert.rejects(()=>broker.execute(g.id,asks.ticketId,false),e=>e.status===403);
  assert.equal((await broker.execute(g.id,asks.ticketId,true)).success,true);
  assert.equal(calls.length,4);
  await broker.close();
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:80})}
});
