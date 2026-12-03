import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';

test('natural-language LocalComputer tool lookup maps terms to exact safe metadata',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-tool-search-'));
 fs.mkdirSync(path.join(dir,'Plugins','LocalComputer'),{recursive:true});
 fs.writeFileSync(path.join(dir,'Plugins','LocalComputer','plugin.json'),'{}');
 const adapter={
  async listLocalComputerTools(){return [
   {name:'run_tests',description:'Run project test task',metadata:{family:'process',safety:'execute'}},
   {name:'write_file',description:'Create or overwrite text in a file',metadata:{family:'filesystem',safety:'filesystem-write'}},
   {name:'read_process_events',description:'Read managed process events',metadata:{family:'process',safety:'local-read'}},
   {name:'list_directory',description:'List directory items',metadata:{family:'filesystem',safety:'local-read'}}
  ]},
  async invokeLocalComputer(){throw Error('Not called in read-only discovery')}
 };
 try{
  const store=createStore(path.join(dir,'Data')),group=store.createGroup('safe metadata');
  const broker=createToolBroker({pluginDir:path.join(dir,'Plugins'),store,adapter});
  assert.equal((await broker.tools(group.id,'write file'))[0]?.name,'write_file');
  assert.equal((await broker.tools(group.id,'writing files'))[0]?.name,'write_file');
  assert.equal((await broker.tools(group.id,'run tests'))[0]?.name,'run_tests');
  assert.equal((await broker.tools(group.id,'reading process events'))[0]?.name,'read_process_events');
  assert.deepEqual(await broker.tools(group.id,'neverpresentzzxy'),[]);
  await assert.rejects(()=>broker.prepare(group.id,'write_file',{path:'test',content:'x'}),e=>e.status===403);
  await broker.close();
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
