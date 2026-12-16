import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
import {createApp} from '../src/server.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {runAgentTurn} from '../src/core/agent.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const plugins=path.join(root,'Plugins');
const fixture=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-creative-apps-'));
const schema={type:'object',properties:{},additionalProperties:false};
function simulatedGateway(){
 const invocations=[];
 return{invocations,
   async listCreativeAppsTools(){return[
     {name:'vgate_status',description:'List provider health',inputSchema:schema,metadata:{family:'gateway',safety:'read-only'}},
     {name:'vgate_provider_configure',description:'Configure a creative provider',inputSchema:{type:'object',properties:{provider:{type:'string'}}},metadata:{family:'gateway',safety:'application-change'}}
   ]},
   async invokeCreativeApps(name,args){
     invocations.push({name,args});
     return{isError:false,structuredContent:{configured:true,provider:args.provider},
       content:[{type:'text',text:'Provider settings accepted, bridge readiness unverified'}]};
   },
   async closeCreativeApps(){}
 }
}

test('Creative Apps Plugin uses original MCP metadata even while disabled; execution requires Group permission',async()=>{
 const tmp=fixture(),store=createStore(path.join(tmp,'Data')),g=store.createGroup('Alpha'),other=store.createGroup('Beta');
 const adapter=simulatedGateway(),broker=createCreativeToolBroker({store,pluginDir:plugins,adapter});
 try{
   const metadata=await broker.tools(g.id);
   assert(metadata.some(x=>x.name==='creative_set_program_location'&&x.inputSchema.properties.location));
   assert(metadata.some(x=>x.name==='vgate_status'));
   assert.equal(metadata.filter(x=>x.name==='creative_set_program_location').length,1);
   await assert.rejects(()=>broker.prepare(g.id,'creative_set_program_location',{provider:'godot',location:tmp}),e=>e.status===403);
   store.setPluginAccess(g.id,'CreativeApps',true,0);
   const project=path.join(tmp,'GodotProject');
   fs.mkdirSync(project);fs.writeFileSync(path.join(project,'project.godot'),'[application]\n');
   const ticket=await broker.prepare(g.id,'creative_set_program_location',{provider:'godot',location:project});
   assert.equal(ticket.requiresConfirmation,true);
   await assert.rejects(()=>broker.execute(g.id,ticket.ticketId,false),e=>e.status===403);
   const done=await broker.execute(g.id,ticket.ticketId,true);
   assert.equal(done.success,true);
   assert.equal(adapter.invocations.at(-1).name,'vgate_provider_configure');
   assert.deepEqual(adapter.invocations.at(-1).args,{provider:'godot',projectPath:project});
   assert.equal((await broker.tools(other.id)).length>1,true);
   await assert.rejects(()=>broker.execute(g.id,ticket.ticketId,true),e=>e.status===404,'ticket is single-use');
 }finally{await broker.close();fs.rmSync(tmp,{recursive:true,force:true})}
});

test('Natural language location: executable hint saved without falsely claiming Blender/Unity bridge connected; invalid paths never stored',async()=>{
 const tmp=fixture(),store=createStore(path.join(tmp,'Data')),g=store.createGroup('Creative workflow');
 const adapter=simulatedGateway(),broker=createCreativeToolBroker({store,pluginDir:plugins,adapter});
 try{
  store.setPluginAccess(g.id,'CreativeApps',true,0);
  store.setPluginPermission(g.id,'CreativeApps','allow',1,true);
  const appFolder=path.join(tmp,'BlenderInstall');fs.mkdirSync(appFolder);
  const exe=path.join(appFolder,'blender.exe');fs.writeFileSync(exe,'test placeholder');
  const prepared=await broker.prepare(g.id,'creative_set_program_location',{provider:'blender',location:exe,purpose:'executable'});
  assert.equal(prepared.requiresConfirmation,false);
  const result=await broker.execute(g.id,prepared.ticketId,false);
  assert.equal(result.success,true);
  assert.equal(result.result.structuredContent.configured,false);
  assert.match(result.result.structuredContent.explanation,/add-on/i);
  assert.equal(adapter.invocations.length,0,'Blender executable path alone must not launch or configure connector');
  const locations=await broker.prepare(g.id,'creative_list_locations',{});
  const listed=await broker.execute(g.id,locations.ticketId,false);
  assert.equal(listed.result.structuredContent.providers.blender.path,exe);
  const bad=await broker.prepare(g.id,'creative_set_program_location',{provider:'blender',location:path.join(tmp,'does-not-exist.exe')});
  await assert.rejects(()=>broker.execute(g.id,bad.ticketId,false),e=>e.status===422);
  const stale=await broker.prepare(g.id,'creative_list_locations',{});
  store.setPluginPermission(g.id,'CreativeApps','ask',2,false);
  await assert.rejects(()=>broker.execute(g.id,stale.ticketId,true),e=>e.status===409);
  const audit=path.join(store.baseDir,'SessionGroups',g.id,'Tools','audit.jsonl');
  assert(fs.existsSync(audit));
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(JSON.parse);
  assert(lines.every(e=>!('args' in e)&&!('location' in e)));
 }finally{await broker.close();fs.rmSync(tmp,{recursive:true,force:true})}
});

test('Nori Chat can discover Creative Apps from a user-supplied program path and request approval before saving it',async()=>{
 const tmp=fixture(),dataDir=path.join(tmp,'Data'),folder=path.join(tmp,'CreativeEditor');
 fs.mkdirSync(folder);
 const fake=simulatedGateway(),calls=[
  {function:{name:'nori_find_plugins',arguments:{query:'Creative Apps'}}},
  {function:{name:'nori_read_skill',arguments:{pluginId:'CreativeApps'}}},
  {function:{name:'nori_find_tools',arguments:{pluginId:'CreativeApps',query:'program location'}}},
  {function:{name:'nori_use_tool',arguments:{pluginId:'CreativeApps',name:'creative_set_program_location',arguments:{provider:'blender',location:folder}}}}
 ];
 const backend={base:'mock://ollama',async models(){return[{id:'mock:creative',name:'mock:creative'}]},
  async chat({messages}){
   const used=messages.filter(x=>x.role==='tool').length;
   if(used<calls.length)return{role:'assistant',content:'',tool_calls:[calls[used]]};
   return{role:'assistant',content:'I saved the Blender folder, but the MCP bridge must be enabled separately.',tool_calls:[]};
  }
 };
 const app=createApp({enableUnderstandingLifecycle:false,dataDir,pluginDir:plugins,modelBackend:backend,creativeAdapter:fake});
 let base='';
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 async function request(route,method='GET',body){
  const response=await fetch(base+route,{method,headers:body?{'Content-Type':'application/json'}:undefined,
   body:body?JSON.stringify(body):undefined});
  return{status:response.status,data:await response.json()};
 }
 try{
  await listenFetchSafe(app.server);
  base='http://127.0.0.1:'+app.server.address().port;
  const g=app.store.createGroup('Creativity'),s=app.store.createSession(g.id,'Talk','mock:creative');
  const tools=await request('/api/groups/'+g.id+'/plugins/CreativeApps/tools');
  assert.equal(tools.status,200);assert(tools.data.tools.some(x=>x.name==='creative_set_program_location'));
  const disabled=await request('/api/groups/'+g.id+'/plugins/CreativeApps/prepare','POST',{toolName:'creative_set_program_location',arguments:{provider:'blender',location:folder}});
  assert.equal(disabled.status,403);
  app.store.setPluginAccess(g.id,'CreativeApps',true,0);
  const pendingTurn=fetch(base+'/api/groups/'+g.id+'/sessions/'+s.id+'/chat',{method:'POST',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'Blender is in '+folder,model:'mock:creative',useTools:true})})
   .then(r=>r.text());
  let pending;
  for(let i=0;i<120;i++){
   const resp=await request('/api/groups/'+g.id+'/sessions/'+s.id+'/chat/pending');
   if(resp.data.pending){pending=resp.data.pending;break}
   await pause(10);
  }
  assert(pending,'AI must wait for user approval before recording a location');
  assert.equal(pending.plugin,'Creative Apps');
  assert.equal(pending.arguments.location,folder);
  assert.equal(fake.invocations.length,0);
  const approved=await request('/api/groups/'+g.id+'/sessions/'+s.id+'/chat/approve','POST',{ticketId:pending.ticketId,approved:true});
  assert.equal(approved.status,200);
  const result=await pendingTurn;
  assert.match(result,/event: done/);
  const saved=JSON.parse(fs.readFileSync(path.join(dataDir,'Plugins','CreativeApps','locations.json'),'utf8'));
  assert.equal(saved.providers.blender.path,folder);
  assert.equal(saved.providers.blender.configured,false);
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.tools.close();await app.creativeTools.close();await app.memory.close();
  fs.rmSync(tmp,{recursive:true,force:true});
 }
});
