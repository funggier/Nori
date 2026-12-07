import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createSlotSupervisor} from '../scripts/self-evolution-supervisor.mjs';
import {snapshotOfflineData,inspectOfflineSnapshot,restoreSnapshotToIsolatedCopy} from '../scripts/self-evolution-backup.mjs';

const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-offline-backup-'));
const write=(root,relative,content)=>{
 const filename=path.join(root,relative);
 fs.mkdirSync(path.dirname(filename),{recursive:true});
 fs.writeFileSync(filename,content);
};
test('offline snapshot is integrity checked, restored only to separate verification copy, and cannot overwrite live Data',async()=>{
 const root=tmp();
 try{
  fs.mkdirSync(path.join(root,'Manager'),{recursive:true});
  fs.writeFileSync(path.join(root,'Manager','experimental-manager.marker'),'TEST ONLY');
  createSlotSupervisor({root,port:45555}); // creates an explicit stopped state
  write(root,'Data/SessionGroups/a/messages.jsonl','USER DATA\n');
  write(root,'Data/Global/knowledge.json',JSON.stringify({value:'private'}));
  write(root,'Data/Config/secret.txt','CREDENTIAL STAYS IN PRIVATE BACKUP');
  const before=fs.readFileSync(path.join(root,'Data','SessionGroups','a','messages.jsonl'),'utf8');
  const saved=await snapshotOfflineData({root,id:'backup-01'});
  assert.equal(saved.manifest.files.length,3);
  assert.ok(fs.existsSync(path.join(root,'Backups','SelfEvolution','backup-01','Data','Config','secret.txt')));
  assert.equal(inspectOfflineSnapshot({root,id:'backup-01'}).verified,true);
  const manifestFile=path.join(saved.location,'manifest.json');
  const {databases,...legacyManifest}=saved.manifest;
  assert.deepEqual(databases,[]);
  fs.writeFileSync(manifestFile,JSON.stringify({...legacyManifest,schema:1}));
  assert.equal(inspectOfflineSnapshot({root,id:'backup-01'}).verified,true);
  const restored=restoreSnapshotToIsolatedCopy({root,id:'backup-01',targetId:'inspect-01'});
  assert.equal(restored.verified,true);
  assert.equal(fs.readFileSync(path.join(restored.target,'Data','SessionGroups','a','messages.jsonl'),'utf8'),before);
  assert.equal(fs.readFileSync(path.join(root,'Data','SessionGroups','a','messages.jsonl'),'utf8'),before);
  await assert.rejects(snapshotOfflineData({root,id:'backup-01'}),/already exists/);
  assert.throws(()=>restoreSnapshotToIsolatedCopy({root,id:'backup-01',targetId:'inspect-01'}),/already exists/);
  await assert.rejects(snapshotOfflineData({root,id:'../outside'}),/Invalid snapshot ID/);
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
  await assert.rejects(snapshotOfflineData({root,id:'reject-switch'}),/must be stopped/);
  fs.writeFileSync(stateFile,JSON.stringify(state));
  fs.mkdirSync(path.join(root,'Manager','controller.lock'));
  await assert.rejects(snapshotOfflineData({root,id:'reject-lock'}),/controller lock/);
  assert.throws(()=>restoreSnapshotToIsolatedCopy({root,id:'missing',targetId:'reject'}),/controller lock/);
 }finally{await manager.stop();fs.rmSync(root,{recursive:true,force:true})}
});

test('SQLite snapshots retain committed WAL pages, row IDs, and schema metadata in an isolated restore',async()=>{
 const root=tmp();
 try{
  write(root,'Manager/experimental-manager.marker','TEST ONLY');
  createSlotSupervisor({root,port:45557});
  const temp=path.join(root,'fixture.sqlite');
  const relative='Global/workspace-knowledge.sqlite';
  const source=path.join(root,'Data',relative);
  fs.mkdirSync(path.dirname(source),{recursive:true});
  const fixture=new DatabaseSync(temp);
  try{
   fixture.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE example (value TEXT)');
   fixture.exec('PRAGMA wal_checkpoint(TRUNCATE)');
   fixture.exec("BEGIN; INSERT INTO example(rowid,value) VALUES(42,'committed in WAL'); PRAGMA user_version=7; PRAGMA application_id=314159; COMMIT");
   fixture.exec("BEGIN; INSERT INTO example(rowid,value) VALUES(100,'uncommitted')");
   fs.copyFileSync(temp,source);
   fs.copyFileSync(temp+'-wal',source+'-wal');
  }finally{fixture.close();}
  const sourceData=fs.readFileSync(source),sourceWal=fs.readFileSync(source+'-wal');
  const backingUp=snapshotOfflineData({root,id:'with-wal'});
  await assert.rejects(snapshotOfflineData({root,id:'overlap'}),/controller lock/);
  const saved=await backingUp;
  assert.deepEqual(saved.manifest.databases,[{path:relative,userVersion:7,applicationId:314159}]);
  assert.deepEqual(saved.manifest.files.map(file=>file.path),[relative]);
  assert.deepEqual(fs.readFileSync(source),sourceData);
  assert.deepEqual(fs.readFileSync(source+'-wal'),sourceWal);
  const restored=restoreSnapshotToIsolatedCopy({root,id:'with-wal',targetId:'verify-wal'});
  const reopened=new DatabaseSync(path.join(restored.target,'Data',relative),{readOnly:true});
  try{
   const rows=reopened.prepare('SELECT rowid,value FROM example ORDER BY rowid').all();
   assert.equal(rows.length,1);
   assert.equal(rows[0].rowid,42);
   assert.equal(rows[0].value,'committed in WAL');
  }finally{reopened.close();}
  const manifest=path.join(saved.location,'manifest.json');
  saved.manifest.databases[0].userVersion++;
  fs.writeFileSync(manifest,JSON.stringify(saved.manifest));
  assert.throws(()=>inspectOfflineSnapshot({root,id:'with-wal'}),/metadata mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('SQLite backup errors leave no published snapshot and release the stopped Supervisor lease',async()=>{
 const root=tmp();
 try{
  write(root,'Manager/experimental-manager.marker','TEST ONLY');
  createSlotSupervisor({root,port:45558});
  write(root,'Data/Global/corrupt.sqlite','synthetic invalid SQLite');
  await assert.rejects(snapshotOfflineData({root,id:'bad'}),/not a database|integrity/i);
  assert.deepEqual(fs.readdirSync(path.join(root,'Backups','SelfEvolution')),[]);
  assert.equal(fs.existsSync(path.join(root,'Manager','controller.lock')),false);
  fs.rmSync(path.join(root,'Data','Global','corrupt.sqlite'));
  write(root,'Data/Global/orphan.sqlite-wal','synthetic orphan WAL');
  await assert.rejects(snapshotOfflineData({root,id:'orphan'}),/sidecar has no database/);
  assert.deepEqual(fs.readdirSync(path.join(root,'Backups','SelfEvolution')),[]);
  assert.equal(fs.existsSync(path.join(root,'Manager','controller.lock')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
