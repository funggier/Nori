import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/storage.js';
import { createToolBroker } from '../src/core/plugin-tools.js';

test('Local Computer is disabled per SessionGroup and approvals are single-use',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-plugin-'));
 const plugins=path.join(folder,'Plugins');
 fs.mkdirSync(path.join(plugins,'LocalComputer'),{recursive:true});
 fs.writeFileSync(path.join(plugins,'LocalComputer','plugin.json'),'{}');
 const calls=[];
 const adapter={
   async listLocalComputerTools(){return [
     {name:'list_directory',description:'List directory',inputSchema:{type:'object',properties:{path:{type:'string'}}},metadata:{family:'filesystem',safety:'local-read'}},
     {name:'command_run',description:'Execute command',inputSchema:{type:'object',properties:{}},metadata:{family:'shell',safety:'shell'}}
   ]},
   async invokeLocalComputer(name,args){calls.push({name,args});return {content:[{type:'text',text:'ok'}]}}
 };
 try {
   const store=createStore(path.join(folder,'Data'));
   const a=store.createGroup('Group A'),b=store.createGroup('Group B');
   const broker=createToolBroker({pluginDir:plugins,store,adapter});
   assert.equal((await broker.tools(a.id)).length,2,'Metadata must remain readable while disabled');
   assert.equal(store.getPluginAccess(a.id).permissions.LocalComputer,undefined);
   await assert.rejects(()=>broker.prepare(a.id,'list_directory',{path:'.'}),e=>e.status===403);
   assert.throws(()=>store.setPluginAccess(a.id,'LocalComputer',true,2),e=>e.status===409);
   const changed=store.setPluginAccess(a.id,'LocalComputer',true,0);
   assert.equal(changed.revision,1);
   assert.equal((await broker.tools(b.id,'directory')).length,1,'Other groups can discover metadata without execute permission');
   await assert.rejects(()=>broker.prepare(b.id,'list_directory',{path:'.'}),e=>e.status===403);
   assert.equal((await broker.tools(a.id,'directory')).length,1);
   const ticket=await broker.prepare(a.id,'list_directory',{path:'.'});
   assert.equal(ticket.requiresConfirmation,true);
   await assert.rejects(()=>broker.execute(a.id,ticket.ticketId,false),e=>e.status===403);
   const done=await broker.execute(a.id,ticket.ticketId,true);
   assert.equal(done.success,true);
   assert.deepEqual(calls,[{name:'list_directory',args:{path:'.'}}]);
   await assert.rejects(()=>broker.execute(a.id,ticket.ticketId,true),e=>e.status===404);
   assert.throws(()=>store.setPluginPermission(a.id,'LocalComputer','allow',1,false),e=>e.status===403);
   assert.throws(()=>store.setPluginPermission(a.id,'LocalComputer','all',1,true),e=>e.status===400);
   const permission=store.setPluginPermission(a.id,'LocalComputer','allow',1,true);
   assert.equal(permission.revision,2);
   assert.equal(permission.permissions.LocalComputer,'allow');
   const allowTicket=await broker.prepare(a.id,'list_directory',{path:'./next'});
   assert.equal(allowTicket.requiresConfirmation,false);
   const allowed=await broker.execute(a.id,allowTicket.ticketId,false);
   assert.equal(allowed.success,true);
   assert.equal(calls.length,2);
   const stale=await broker.prepare(a.id,'command_run',{program:'test'});
   store.setPluginPermission(a.id,'LocalComputer','ask',2,false);
   await assert.rejects(()=>broker.execute(a.id,stale.ticketId,false),e=>e.status===403);
   await assert.rejects(()=>broker.execute(a.id,stale.ticketId,true),e=>e.status===409);
   const second=await broker.prepare(a.id,'command_run',{program:'test'});
   store.setPluginAccess(a.id,'LocalComputer',false,3);
   await assert.rejects(()=>broker.execute(a.id,second.ticketId,true),e=>e.status===403);
   assert.equal(calls.length,2);
   assert.equal(createStore(path.join(folder,'Data')).getPluginAccess(a.id).permissions.LocalComputer,'ask');
   const log=fs.readFileSync(path.join(folder,'Data','SessionGroups',a.id,'Tools','audit.jsonl'),'utf8').trim();
   const records=log.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
   assert.equal(records.length,2);
   assert(records.every(record=>record.toolName==='list_directory'&&record.success));
   assert(records.every(record=>!('args' in record)));
   assert.equal(records[0].permission,'ask');
   assert.equal(records[1].permission,'allow');
 }finally{fs.rmSync(folder,{recursive:true,force:true})}
});


test('Broker closes an injected LocalComputer adapter exactly once across overlapping shutdowns',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-plugin-close-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 let closes=0;
 const broker=createToolBroker({pluginDir:path.join(folder,'Plugins'),store:createStore(path.join(folder,'Data')),adapter:{async closeLocalComputer(){closes++;}}});
 await Promise.all([broker.close(),broker.close()]);
 await broker.close();
 assert.equal(closes,1);
});
