import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';
import {snapshotOfflineData,inspectOfflineSnapshot,restoreSnapshotToIsolatedCopy} from '../scripts/self-evolution-backup.mjs';

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-offline-backup-'));
const write=(root,relative,content)=>{
 const filename=path.join(root,relative);
 fs.mkdirSync(path.dirname(filename),{recursive:true});
 fs.writeFileSync(filename,content);
};
test('offline snapshot is integrity checked, restored only to separate verification copy, and cannot overwrite live Data',()=>{
 const root=tmp();
 try{
  fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
  fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
  createSlotSupervisor({root,port:45555}); // creates an explicit stopped state
  write(root,'Data/SessionGroups/a/messages.jsonl','USER DATA\n');
  write(root,'Data/Global/knowledge.json',JSON.stringify({value:'private'}));
  write(root,'Data/Config/secret.txt','CREDENTIAL STAYS IN PRIVATE BACKUP');
  const before=fs.readFileSync(path.join(root,'Data','SessionGroups','a','messages.jsonl'),'utf8');
  const saved=snapshotOfflineData({root,id:'backup-01'});
  assert.equal(saved.manifest.files.length,3);
  assert.ok(fs.existsSync(path.join(root,'Backups','SelfEvolution','backup-01','Data','Config','secret.txt')));
  assert.equal(inspectOfflineSnapshot({root,id:'backup-01'}).verified,true);
  const restored=restoreSnapshotToIsolatedCopy({root,id:'backup-01',targetId:'inspect-01'});
  assert.equal(restored.verified,true);
  assert.equal(fs.readFileSync(path.join(restored.target,'Data','SessionGroups','a','messages.jsonl'),'utf8'),before);
  assert.equal(fs.readFileSync(path.join(root,'Data','SessionGroups','a','messages.jsonl'),'utf8'),before);
  assert.throws(()=>snapshotOfflineData({root,id:'backup-01'}),/already exists/);
  assert.throws(()=>restoreSnapshotToIsolatedCopy({root,id:'backup-01',targetId:'inspect-01'}),/already exists/);
  assert.throws(()=>snapshotOfflineData({root,id:'../outside'}),/Invalid snapshot ID/);
  write(root,'Backups/SelfEvolution/backup-01/Data/Global/knowledge.json','CHANGED BACKUP');
  assert.throws(()=>inspectOfflineSnapshot({root,id:'backup-01'}),/integrity mismatch/);
  assert.throws(()=>restoreSnapshotToIsolatedCopy({root,id:'backup-01',targetId:'bad-restore'}),/integrity mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('offline snapshots fail closed when a Supervisor is active, transitioning or locked',async()=>{
 const root=tmp();
 fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
 fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
 const manager=createSlotSupervisor({root,port:45556});
 try{
  write(root,'Data/secret.txt','private');
  const stateFile=path.join(root,'Manager','state.json');
  const state=JSON.parse(fs.readFileSync(stateFile,'utf8'));
  fs.writeFileSync(stateFile,JSON.stringify({...state,phase:'switching',pendingSlot:'B'}));
  assert.throws(()=>snapshotOfflineData({root,id:'reject-switch'}),/must be stopped/);
  fs.writeFileSync(stateFile,JSON.stringify(state));
  fs.mkdirSync(path.join(root,'Manager','controller.lock'));
  assert.throws(()=>snapshotOfflineData({root,id:'reject-lock'}),/controller lock/);
  assert.throws(()=>restoreSnapshotToIsolatedCopy({root,id:'missing',targetId:'reject'}),/controller lock/);
 }finally{await manager.stop();fs.rmSync(root,{recursive:true,force:true})}
});
