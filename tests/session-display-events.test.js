import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {sessionDisplayEvent} from '../src/core/session-display-events.js';

test('visible execution milestones become bounded durable activity records',()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-session-display-events-'));
 try{
  const store=createStore(folder);
  const group=store.createGroup('Display event persistence');
  const session=store.createSession(group.id,'Session','mock-model');
  const event=sessionDisplayEvent('agent_step',{step:'discover_tools',pluginId:'all',query:'filesystem',count:12,path:'C:\\private\\secret.txt'});
  assert.deepEqual(event,{event:'agent_step',summary:'discover tools · all · filesystem · count 12'});
  store.appendAgentEvent(group.id,session.id,event);
  const retry=sessionDisplayEvent('provider_retry',{provider:'ollama',reason:'empty_reply',token:'must not persist'});
  store.appendAgentEvent(group.id,session.id,retry);
  const restored=createStore(folder).activityPage(group.id,session.id,{limit:20});
  assert.equal(restored.events.length,2);
  assert.equal(restored.events[0].event,'agent_step');
  assert.equal(restored.events[0].summary,'discover tools · all · filesystem · count 12');
  assert.equal(restored.events[1].event,'provider_retry');
  assert.equal(restored.events[1].summary,'ollama · empty_reply');
  assert.ok(!JSON.stringify(restored).includes('secret.txt'));
  assert.ok(!JSON.stringify(restored).includes('must not persist'));
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('only selected display milestones are journaled; transient stream events remain live-only',()=>{
 assert.equal(sessionDisplayEvent('token',{text:'partial model output'}),null);
 assert.equal(sessionDisplayEvent('thinking',{text:'partial thinking'}),null);
 assert.equal(sessionDisplayEvent('context_usage_live',{contextTokens:123}),null);
 assert.equal(sessionDisplayEvent('approval_required',{toolName:'delete_file'}),null);
 assert.deepEqual(sessionDisplayEvent('suspension_checkpoint',{persisted:true,phase:'acting'}),
  {event:'suspension_checkpoint',summary:'Execution checkpoint saved · acting'});
 assert.deepEqual(sessionDisplayEvent('workflow_checkpoint',{stage:2,stageCount:5}),
  {event:'workflow_checkpoint',summary:'Stage 2 of 5'});
});
