import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-creative-vgate-live-'));
const store=createStore(path.join(dir,'Data'));
const group=store.createGroup('Read-only Creative Apps smoke');
const broker=createCreativeToolBroker({store,pluginDir:path.join(root,'Plugins')});
try{
  const catalog=await broker.tools(group.id);
  const expected=['vgate_status','vgate_list_providers','vgate_provider_connections','vgate_provider_configure','creative_set_program_location','creative_list_locations'];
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
  console.log('CREATIVE_APPS_REAL_GATEWAY '+JSON.stringify({
    ok:read.success&&disabled,discovered:catalog.length,providerCount:providerIds.length,
    providersDisabled:disabled,savedProviderCount:Object.keys(state.saved||{}).length,
    generatedTempData:dir
  }));
  if(!read.success||!disabled)process.exitCode=2;
}finally{
  await broker.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
