import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createStore} from '../src/core/storage.js';
test('External inbox persists ordered inputs, ack and one exact multi-input response, recovering stale index from transcript',()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ext-inbox-'));
 try{
  let store=createStore(folder);
  const group=store.createGroup('External'),gid=group.id,root=store.ensureRootSession(gid),child=store.createSession(gid,'Child');
  store.activateSessionExecution(gid);
  store.updateWorkspace(gid,{expectedRevision:store.getWorkspace(gid).revision,executionMode:'parallel'});
  store.updateSession(gid,root.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  const a=randomUUID(),b=randomUUID(),responseId=randomUUID();
  const first=store.enqueueExternalInput(gid,root.id,{inputId:a,content:'First user instruction'});
  assert.equal(first.replayed,false);
  assert.equal(store.enqueueExternalInput(gid,root.id,{inputId:a,content:'First user instruction'}).message.id,first.message.id);
  assert.throws(()=>store.enqueueExternalInput(gid,root.id,{inputId:a,content:'Changed request'}),/already|different/i);
  assert.throws(()=>store.enqueueExternalInput(gid,child.id,{inputId:b,content:'Native only'}),/external/i);
  store.enqueueExternalInput(gid,root.id,{inputId:b,content:'Second user instruction'});
  assert.deepEqual(store.readExternalInbox(gid,root.id).items.map(x=>x.inputId),[a,b]);
  assert.throws(()=>store.ackExternalInput(gid,child.id,a),/external/i);
  store.ackExternalInput(gid,root.id,a);
  assert.equal(store.readExternalInbox(gid,root.id).items[0].status,'acknowledged');
  assert.throws(()=>store.publishExternalResponse(gid,root.id,{responseId,inputIds:[a,b],content:'Both handled'}),/acknowledg/i);
  store.ackExternalInput(gid,root.id,b);
  const index=path.join(folder,'SessionGroups',gid,'Sessions',root.id,'external-inbox.json');
  const old=fs.readFileSync(index);
  const reply=store.publishExternalResponse(gid,root.id,{responseId,inputIds:[a,b],content:'Both handled'});
  assert.equal(reply.message.role,'assistant');
  assert.equal(store.readExternalInbox(gid,root.id).pendingCount,0);
  // Simulate interruption after durable transcript publication but before index publication.
  fs.writeFileSync(index,old);
  store=createStore(folder);
  assert.equal(store.readExternalInbox(gid,root.id).pendingCount,0);
  const replay=store.publishExternalResponse(gid,root.id,{responseId,inputIds:[a,b],content:'Both handled'});
  assert.equal(replay.replayed,true);assert.equal(replay.message.id,reply.message.id);
  assert.equal(store.messages(gid,root.id,20).length,3);
  assert.throws(()=>store.publishExternalResponse(gid,root.id,{responseId:randomUUID(),inputIds:[a,b],content:'Duplicate'}),/completed/i);
 }finally{fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:80});}
});
