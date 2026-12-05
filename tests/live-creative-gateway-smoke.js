import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {runAgentTurn} from '../src/core/agent.js';
import {loadGatewayConfig} from '../Plugins/CreativeApps/vendor/dist/config.js';
import {ProviderManager} from '../Plugins/CreativeApps/vendor/dist/providers/manager.js';
import {mergeManagedProviderConfig} from '../Plugins/CreativeApps/vendor/dist/provider-settings.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-creative-vgate-live-'));
const store=createStore(path.join(dir,'Data'));
const group=store.createGroup('Read-only Creative Apps smoke');
const broker=createCreativeToolBroker({store,pluginDir:path.join(root,'Plugins')});
try{
  const catalog=await broker.tools(group.id);
  const expected=['vgate_status','vgate_list_providers','vgate_provider_connections','vgate_provider_configure',
    'vgate_provider_tools','vgate_provider_set_enabled','creative_set_program_location','creative_list_locations'];
  for(const name of expected){if(!catalog.some(t=>t.name===name))throw new Error('Missing tool '+name)}
  let denied=false;
  try{await broker.prepare(group.id,'vgate_status',{})}catch(e){denied=e.status===403}
  if(!denied)throw new Error('Disabled Creative Apps must reject execution');
  store.setPluginAccess(group.id,'CreativeApps',true,0);
  store.setPluginPermission(group.id,'CreativeApps','allow',1,true);
  const prepared=await broker.prepare(group.id,'vgate_provider_connections',{});
  const read=await broker.execute(group.id,prepared.ticketId,false);
  const state=read.result.structuredContent||JSON.parse(read.result.content[0].text);
  const providerIds=['roblox','blender','unity','godot','monogame','clipstudio'];
  const disabled=providerIds.every(id=>state.live?.providers?.[id]?.state==='disabled');
  assert.equal(disabled,true);
  const invoke=async(name,args)=>{
    const approval=await broker.prepare(group.id,name,args);
    const {success,result}=await broker.execute(group.id,approval.ticketId,false);
    assert.equal(success,true,JSON.stringify(result));
    return result.structuredContent??result;
  };
  const provider='monogame',tool='monogame__environment_status';
  assert.equal((await broker.tools(group.id,'ตัดการเชื่อมต่อ MCP'))[0].name,'vgate_provider_set_enabled');
  assert.deepEqual(await broker.tools(group.id,tool),[]);
  const toolCall=(name,args)=>({tool_calls:[{function:{name,arguments:args}}]});
  const discovery=[
    toolCall('nori_find_plugins',{query:'เชื่อม MCP ของ MonoGame'}),
    toolCall('nori_read_skill',{pluginId:'CreativeApps'}),
    toolCall('nori_find_tools',{pluginId:'CreativeApps',query:'เชื่อมต่อ MCP'}),
    toolCall('nori_use_tool',{pluginId:'CreativeApps',name:'vgate_provider_configure',arguments:{provider,allowedRoot:dir}}),
    toolCall('nori_find_tools',{pluginId:'CreativeApps',query:tool}),
    toolCall('nori_use_tool',{pluginId:'CreativeApps',name:tool,arguments:{}})
  ];
  const turn=await runAgentTurn({model:'mock',
    modelBackend:{chat:async({messages})=>discovery[messages.filter(message=>message.role==='tool').length]||
      {content:'Read the connected editor environment.',tool_calls:[]}},
    messages:[{role:'user',content:'เชื่อม MCP ของ MonoGame แล้วตรวจสภาพแวดล้อม'}],
    registry:createPluginRegistry(path.join(root,'Plugins')),creativeBroker:broker,groupId:group.id});
  assert.deepEqual(turn.trace.map(({toolName,status})=>[toolName,status]),[
    ['vgate_provider_configure','success'],[tool,'success']
  ]);
  const live=await invoke('vgate_provider_tools',{provider});
  assert.equal(live.providers[provider].state,'ready');
  assert.ok(live.tools.some(item=>item.name===tool&&item.inputSchema));
  assert.equal((await broker.tools(group.id,tool))[0].name,tool);
  await invoke(tool,{});
  const disconnected=await invoke('vgate_provider_set_enabled',{provider,enabled:false});
  assert.equal(disconnected.live.state,'disabled');
  assert.equal(disconnected.saved.values.allowedRoot,dir);
  assert.equal((await broker.tools(group.id,tool)).some(item=>item.name===tool),false);
  const restored=await invoke('vgate_provider_set_enabled',{provider,enabled:true});
  assert.equal(restored.live.state,'ready',JSON.stringify(restored));
  await invoke(tool,{});
  await invoke('vgate_provider_set_enabled',{provider,enabled:false});
  const vendor=path.join(root,'Plugins','CreativeApps','vendor');
  const base=await loadGatewayConfig(path.join(vendor,'config','nori-default.json'));
  Object.assign(base.providers[provider],{command:process.execPath,
    args:[path.join(vendor,'dist','providers','monogame','server.js')],cwd:vendor});
  const manager=new ProviderManager(mergeManagedProviderConfig(base,{
    [provider]:{enabled:true,values:{allowedRoot:dir}}
  }));
  try{
    await manager.connectAll();
    assert.equal(manager.snapshot().providers[provider].state,'ready');
    await manager.runtimes.get(provider).client.close();
    assert.equal(manager.snapshot().providers[provider].state,'error');
    assert.equal(manager.listTools().some(item=>item.upstreamName===tool),false);
  }finally{await manager.close();}
  console.log('CREATIVE_APPS_REAL_GATEWAY '+JSON.stringify({
    ok:read.success&&disabled,discovered:catalog.length,providerCount:providerIds.length,
    providersDisabled:disabled,savedProviderCount:Object.keys(state.saved||{}).length,
    liveToolDiscovery:true,agentDiscoveredAfterConnecting:true,canDisconnectAndReconnect:true,settingsPreserved:true,clearedClosedConnection:true,
    generatedTempData:dir
  }));
  if(!read.success||!disabled)process.exitCode=2;
}finally{
  await broker.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
