// v0.17 relocation acceptance: group-scoped review and consented Global copy.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const dest=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(dest,'Runtime','node.exe')));
const {createApp}=await import(pathToFileURL(path.join(dest,'src','server.js')).href);
const app=createApp({dataDir:path.join(dest,'Data'),pluginDir:path.join(dest,'Plugins'),
 webDir:path.join(dest,'web'),modelBackend:{base:'mock',models:async()=>[],chat:async()=>''}});
try{
 const a=app.store.createGroup('Scoped Memory Evidence');
 const b=app.store.createGroup('Other Group');
 const added=app.store.addGroupMemoryEvidence(a.id,{expectedRevision:0,kind:'observed',
  text:'Observed portable workflow',sourceRef:'Synthetic test action'});
 const entryId=added.entries[0].id;
 assert.equal(added.entries[0].status,'pending');
 assert.equal(app.store.getGroupMemory(b.id).entries,undefined);
 assert.equal(app.store.getGlobal().entries,undefined);
 const reviewed=app.store.reviewGroupMemoryEvidence(a.id,{expectedRevision:1,id:entryId,status:'active'});
 assert.equal(reviewed.revision,2);
 const global=app.store.promoteGroupMemoryEvidence(a.id,{id:entryId,
  expectedGroupRevision:2,expectedGlobalRevision:app.store.getGlobal().revision,acknowledgeGlobalSharing:true});
 assert.equal(global.entries.at(-1).status,'pending');
 assert.equal(global.entries.at(-1).originGroupId,a.id);
 app.store.reviewGlobalMemoryEvidence({expectedRevision:global.revision,id:global.entries.at(-1).id,status:'active'});
 app.store.deleteGroup(a.id);
 assert.equal(app.store.getGlobal().entries.at(-1).status,'active');
 assert.equal(app.store.getGlobal().entries.at(-1).originEntryId,entryId);
 assert.equal(app.store.getGroupMemory(b.id).revision,0);
 assert.equal(app.store.verifyGlobalMemory().valid,true);
 assert.equal(fs.existsSync(path.join(dest,'Data','Global','memory.json')),true);
 console.log('PACKAGED_MEMORY_EVIDENCE_REVIEW_AND_GLOBAL_RETENTION_PASS '+JSON.stringify({
  version:JSON.parse(fs.readFileSync(path.join(dest,'package.json'),'utf8')).version,sourceGroupDeleted:true,globalReviewed:true,otherGroupIsolated:true,
  portableRoot:dest}));
}finally{
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
}
