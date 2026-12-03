// Run with bundled Runtime/node.exe against extracted and RELOCATED Portable ZIP.
// Uses synthetic Data created within the disposable acceptance folder only.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const dest=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(dest,'Runtime','node.exe')));
const {createApp}=await import(pathToFileURL(path.join(dest,'src','server.js')).href);
const app=createApp({dataDir:path.join(dest,'Data'),pluginDir:path.join(dest,'Plugins'),webDir:path.join(dest,'web'),
  modelBackend:{base:'mock://profile-acceptance',models:async()=>[],chat:async()=>''}});
try{
 const group=app.store.createGroup('Relocated Memory Revision Test');
 for(let r=1;r<=9;r++){
  assert.equal(app.store.updateGlobal({expectedRevision:r-1,preferences:'Global revision '+r,retention:5}).revision,r);
  assert.equal(app.store.updateGroupMemory(group.id,{expectedRevision:r-1,observations:'Group revision '+r,retention:2}).revision,r);
  const current=await app.memory.read(group.id);
  const written=await app.memory.note(group.id,{expectedRevision:current.revision,kind:'fact',text:'Long history evidence '+r});
  assert.equal(written.revision,r);
 }
 assert.deepEqual(app.store.globalMemoryHistory().revisions.map(v=>v.revision),[9,8,7,6,5,4]);
 assert.deepEqual(app.store.groupMemoryHistory(group.id).revisions.map(v=>v.revision),[9,8,7]);
 assert.equal(app.store.getGlobal().preferences,'Global revision 9');
 assert.equal(app.store.getGroupMemory(group.id).observations,'Group revision 9');
 const ou=await app.memory.listRevisions(group.id,{limit:30});
 assert.equal(ou.total,9,'OngoingUnderstanding history MUST NOT be pruned by Memory settings');
 const origin=await app.memory.readRevision(group.id,1);
 assert.equal(origin.understanding.evidence[0].claim,'Long history evidence 1');
 assert.equal(app.store.verifyGlobalMemory().valid,true);
 assert.equal(app.store.verifyGroupMemory(group.id).valid,true);
 assert.equal((await app.memory.verify(group.id)).valid,true);
 app.store.updateGroupMemory(group.id,{expectedRevision:9,retention:0});
 assert.deepEqual(app.store.groupMemoryHistory(group.id).revisions.map(v=>v.revision),[10]);
 assert.equal((await app.memory.listRevisions(group.id,{limit:30})).total,9);
 assert.ok(fs.existsSync(path.join(dest,'Data','SessionGroups',group.id,'OngoingUnderstanding','understanding.sqlite')));
 console.log('PACKAGED_TWO_LEVEL_MEMORY_RETENTION_PASS '+JSON.stringify({
  globalHistory:[9,8,7,6,5,4],groupHistoryAfterZero:[10],understandingRevisions:9,
  groupSeparate:true,portableRoot:dest,globalRetention:5,groupRetention:0
 }));
}finally{
 await app.epiweaveBroker.close();await app.memory.close();
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();
}
