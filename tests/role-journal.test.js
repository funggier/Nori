import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRoleJournal, normalizeRoleConfiguration, resolveRoleModels} from '../src/core/role-journal.js';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-role-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,j:createRoleJournal(root)};}
test('legacy is unified and split role choices are independent of subagents',()=>{
 assert.equal(normalizeRoleConfiguration().mode,'unified');
 assert.deepEqual(resolveRoleModels(normalizeRoleConfiguration(), 'local:4b'),{conversation:'local:4b',understanding:'local:4b',working:'local:4b'});
 assert.deepEqual(resolveRoleModels(normalizeRoleConfiguration({mode:'split_conversation',conversation:'tiny:2b',working:'openrouter://example'}),'local:4b'),{conversation:'local:4b',understanding:'openrouter://example',working:'openrouter://example'});
 assert.deepEqual(resolveRoleModels(normalizeRoleConfiguration({mode:'split_all',conversation:'tiny:2b',understanding:'opencode://a',working:'openrouter://b'}),'local:4b'),{conversation:'local:4b',understanding:'opencode://a',working:'openrouter://b'});
 assert.throws(()=>normalizeRoleConfiguration({mode:'split_all',understanding:'chatgpt-mcp',working:'b'}),/native/i);
 assert.deepEqual(normalizeRoleConfiguration({mode:'split_conversation',understanding:'a',providers:{conversation:'chatgpt',working:'opencode'}}),{mode:'split_conversation',understanding:'a',providers:{working:'opencode'}});
 assert.deepEqual(normalizeRoleConfiguration({mode:'split_all',understanding:'a',working:'b'}),{mode:'split_all',understanding:'a',working:'b'});
 assert.throws(()=>normalizeRoleConfiguration({mode:'split_all',conversation:'a',working:'b'}),/understanding/i);
});
test('a sealed ordered tail is fixed by the understanding claim; new replies remain pending',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'first'});j.append({id:'a1',kind:'conversation',content:'answer'});
 const c=j.claimUnderstanding();assert.deepEqual(c.events.map(e=>e.seq),[1,2]);
 j.append({id:'u2',kind:'user',content:'second'});j.append({id:'a2',kind:'conversation',content:'reply'});
 assert.equal(j.claimUnderstanding(),null);
 j.commitUnderstanding(c,{summary:'first understood',work:[]});
 assert.equal(j.view().through,2);
 assert.deepEqual(j.pending().map(e=>e.id),['u2','a2']);
 assert.throws(()=>j.commitUnderstanding(c,{summary:'stale',work:[]}),/claim/i);
});
test('restart releases an incomplete understanding claim without losing or duplicating a sealed event',t=>{
 const {j,root}=fixture(t);const e=j.append({id:'u1',kind:'user',content:'first'});j.claimUnderstanding();
 const reopened=createRoleJournal(root);
 assert.equal(reopened.append({id:'u1',kind:'user',content:'first'}).seq,e.seq);
 assert.throws(()=>reopened.append({id:'u1',kind:'user',content:'different'}),/conflict/i);
 const c=reopened.claimUnderstanding();assert.deepEqual(c.events.map(e=>e.id),['u1']);
 reopened.commitUnderstanding(c,{summary:'done',work:[]});assert.equal(reopened.pending().length,0);
});
test('only original user events authorize a work assignment; completed work may not restart on report',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'build a site'});j.append({id:'a1',kind:'conversation',content:'will build'});
 let c=j.claimUnderstanding();assert.throws(()=>j.commitUnderstanding(c,{summary:'bad',work:[{sourceIds:['a1'],content:'unauthorized'}]}),/user/i);
 const s=j.commitUnderstanding(c,{summary:'build',work:[{sourceIds:['u1'],content:'build site'}]});
 assert.equal(s.work.length,1);const job=j.claimWork('work-1');assert.equal(job.id,s.work[0].id);
 j.finishWork(job.id,'work-1',{status:'completed',content:'verified site'});
 c=j.claimUnderstanding();assert.deepEqual(c.events.map(e=>e.kind),['work']);
 j.commitUnderstanding(c,{summary:'complete',work:[{sourceIds:['u1'],content:'build site'}]});
 assert.equal(j.claimWork('work-2'),null);
});
test('an interrupted external work claim retains the exact request rather than silently replaying',t=>{
 const {j,root}=fixture(t);j.append({id:'u1',kind:'user',content:'write'});
 const c=j.claimUnderstanding();j.commitUnderstanding(c,{summary:'write',work:[{sourceIds:['u1'],content:'write once'}]});
 const job=j.claimWork('request-1');const reopened=createRoleJournal(root);
 assert.equal(reopened.claimWork('request-2'),null);
 assert.equal(reopened.view().work[0].requestId,'request-1');
 reopened.finishWork(job.id,'request-1',{status:'interrupted',content:'effect outcome not verified'});
 assert.equal(reopened.claimWork('request-2'),null);
});

 test('paused Working queue persists across restart and claims only after explicit resume',t=>{
 const {j,root}=fixture(t);j.append({id:'u1',kind:'user',content:'task'});const c=j.claimUnderstanding();
 j.commitUnderstanding(c,{summary:'task',work:[{sourceIds:['u1'],content:'task'}]});
 j.setWorkPaused(true);assert.equal(j.claimWork('r1'),null);
 const reopened=createRoleJournal(root);assert.equal(reopened.view().workPaused,true);assert.equal(reopened.claimWork('r2'),null);
 reopened.setWorkPaused(false);assert.ok(reopened.claimWork('r3'));
 });
 test('a torn final append retains preceding sealed events and allows exact recovery',t=>{
 const {j,root}=fixture(t);j.append({id:'u1',kind:'user',content:'first'});
 fs.appendFileSync(path.join(root,'role-journal.jsonl'),'{"type":"event"');
 const reopened=createRoleJournal(root);assert.equal(reopened.view().lastSequence,1);
 assert.equal(reopened.append({id:'u2',kind:'user',content:'second'}).seq,2);
 assert.deepEqual(createRoleJournal(root).pending().map(e=>e.id),['u1','u2']);
 });

 test('Role generation telemetry is persisted separately from sealed events and only uses reported usage',t=>{
 const {j,root}=fixture(t);
 j.recordGeneration({role:'conversation',model:'local:4b',provider:'ollama',durationMs:123,status:'completed',input:{messagesBytes:100},usage:{promptTokens:12,completionTokens:3}});
 j.recordGeneration({role:'understanding',model:'local:4b',provider:'ollama',durationMs:50,status:'failed'});
 const reopened=createRoleJournal(root);assert.equal(reopened.view().lastSequence,0);
 assert.deepEqual(reopened.view().generations.conversation.usage,{promptTokens:12,completionTokens:3});
 assert.equal(Object.hasOwn(reopened.view().generations.understanding,'usage'),false);
 });
