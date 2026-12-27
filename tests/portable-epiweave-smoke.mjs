// Usage: <extracted Nori Runtime/node.exe> tests/portable-epiweave-smoke.mjs <extracted Nori folder>
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';

const installed=path.resolve(process.argv[2] || '');
const file=path.join(installed,'src','server.js');
assert.ok(fs.existsSync(file),'Missing packaged Nori server');
assert.ok(fs.existsSync(path.join(installed,'Runtime','node.exe')),'Missing packaged Node runtime');
assert.equal(path.resolve(process.execPath),path.resolve(installed,'Runtime','node.exe'),'Test must use bundled runtime executable');
const {createApp}=await import(pathToFileURL(file).href);
const app=createApp({
  dataDir:path.join(installed,'Data'),pluginDir:path.join(installed,'Plugins'),webDir:path.join(installed,'web'),
  modelBackend:{base:'mock://packaged',async models(){return []},async chat(){throw Error('No external model needed')}}
});
await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
const endpoint='http://127.0.0.1:'+app.server.address().port;
try{
  const health=await (await fetch(endpoint+'/api/health')).json();
  assert.equal(health.version,JSON.parse(fs.readFileSync(path.join(installed,'package.json'),'utf8')).version);
  const registry=await (await fetch(endpoint+'/api/plugins')).json();
  assert.ok(!registry.modePlugins.includes('EpiWeave'));assert.ok(!registry.modePlugins.includes('OngoingUnderstanding'));assert.ok(registry.coreServices.includes('EpiWeave'));
  const a=app.store.createGroup('Portable Source'),b=app.store.createGroup('Portable Destination');
  const s=app.store.createSession(a.id,'Record source');
  for(const group of [a,b]){
    const response=await fetch(endpoint+'/api/groups/'+group.id+'/plugins/EpiWeave/mode',{
      method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'ask',expectedRevision:0})
    });
    assert.equal(response.status,403);
    assert.equal(app.store.getPluginAccess(group.id).enabled.EpiWeave,true);
    assert.equal(app.store.getPluginAccess(group.id).permissions.EpiWeave,'allow');
    const {cortex}=await (await fetch(endpoint+'/api/groups/'+group.id+'/cortex')).json();
    assert.equal(cortex.name,'NoriCortex');assert.equal(cortex.owner,'core');
  }
  const record=await app.epiweaveBroker.prepare(a.id,'epiweave_record',{
    subject:'RelocationKnowledge',predicate:'survives',object:'GroupDeletion',
    source:{kind:'manual',ref:'portable smoke',groupId:'spoofed'}
  },{sessionId:s.id});
  assert.equal((await app.epiweaveBroker.execute(a.id,record.ticketId,true)).success,true);
  await app.memory.closeGroup?.(a.id);
  app.store.deleteSession(a.id,s.id);
  app.store.deleteGroup(a.id);
  const before=await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'RelocationKnowledge'});
  const found=await app.epiweaveBroker.execute(b.id,before.ticketId,true);
  assert.equal(found.result.structuredContent.result.length,1);
  assert.equal(found.result.structuredContent.result[0].sourceGroup,a.id);
  const db=path.join(installed,'Data','Global','EpiWeave','epiweave.sqlite');
  assert.ok(fs.existsSync(db),'Global SQLite path not created in installed folder');
  const cmd=path.join(installed,'Plugins','EpiWeave','Reset-Data.cmd');
  const env={...process.env};delete env.EPIWEAVE_DATA_DIR;
  const reset=spawnSync('cmd.exe',['/d','/c',cmd,'--yes'],{cwd:path.dirname(installed),env,encoding:'utf8',timeout:10000});
  assert.equal(reset.status,0,reset.stderr);
  const after=await app.epiweaveBroker.execute(b.id,(await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'RelocationKnowledge'})).ticketId,true);
  assert.deepEqual(after.result.structuredContent.result,[]);
  assert.equal((await (await fetch(endpoint+'/api/health')).json()).ok,true);
  console.log(JSON.stringify({result:'PASS',version:health.version,relocation:installed,realMCP:true,sharedGlobal:true,persistentAfterDelete:true,liveReset:true}));
}finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.epiweaveBroker.close();
  await app.tools.close();
  await app.creativeTools.close();
  await app.webTools.close();
  await app.memory.close();
}