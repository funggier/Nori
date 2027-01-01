import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRoleJournal} from '../src/core/role-journal.js';
import {createRoleCoordinator} from '../src/core/role-coordinator.js';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const waitFor=async fn=>{for(let i=0;i<150;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,5));}throw Error('Timed out waiting for role state');};
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-roles-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return createRoleJournal(root);}
test('conversation continues while the understanding and working roles hold independent jobs',async t=>{
 const j=fixture(t),gate=deferred(),worker=deferred(),calls=[],reports=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'tiny',understanding:'analysis',working:'worker'}),
   converse:async x=>{calls.push(['conversation',x.model,x.events.map(e=>e.id)]);return 'hello '+x.input.content;},
   understand:async x=>{calls.push(['understanding',x.model,x.events.map(e=>e.id)]);if(x.events.some(e=>e.id==='u1')){await gate.promise;return {summary:'build plan',work:[{sourceIds:['u1'],content:'build'}]};}return {summary:'updated',work:[]};},
   work:async x=>{calls.push(['working',x.model,x.job.content]);return worker.promise;},report:e=>reports.push(e)});
 assert.equal(await c.input({id:'u1',content:'build a site'},'a1'),'hello build a site');
 await waitFor(()=>calls.find(x=>x[0]==='understanding'));
 assert.equal(await c.input({id:'u2',content:'how is it going?'},'a2'),'hello how is it going?');
 assert.equal(j.view().through,0);
 gate.resolve();await waitFor(()=>calls.find(x=>x[0]==='working'));
 assert.equal(await c.input({id:'u3',content:'thanks'},'a3'),'hello thanks');
 worker.resolve({status:'completed',content:'verified build'});
 await c.idle();
 assert.equal(reports.length,1);assert.equal(j.view().through,j.view().lastSequence);
 assert.equal(calls.filter(x=>x[0]==='working').length,1);
 assert.deepEqual(calls.filter(x=>x[0]==='conversation').map(x=>x[1]),['tiny','tiny','tiny']);
 assert.ok(calls.filter(x=>x[0]==='understanding').every(x=>x[1]==='analysis'));
});
test('on understanding failure no cursor advances and retry is explicit rather than a busy loop',async t=>{
 const j=fixture(t);let tries=0;
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'a',understanding:'b',working:'c'}),converse:async()=> 'reply',understand:async()=>{tries++;if(tries===1)throw Error('quota');return {summary:'ok',work:[]}},work:async()=>({status:'completed',content:'ok'})});
 await c.input({id:'u',content:'hello'},'a');await c.idle();assert.equal(j.view().through,0);assert.equal(tries,1);
 assert.equal(c.status().understanding.error,'quota');c.resume();await c.idle();assert.equal(j.view().through,j.view().lastSequence);assert.equal(tries,2);
});
test('stop reaches active work immediately, even when understanding is still running',async t=>{
 const j=fixture(t),w=deferred(),u=deferred();let steered=false;
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'a',understanding:'b',working:'c'}),converse:async()=> 'reply',
 understand:async x=>x.events.some(e=>e.id==='first')?{summary:'work',work:[{sourceIds:['first'],content:'task'}]}:(await u.promise,{summary:'stop',work:[]}),
 work:async()=>w.promise,steer:async x=>{steered=x.input.content==='pause';w.resolve({status:'paused',content:'paused'});}});
 await c.input({id:'first',content:'work'},'first-answer');await waitFor(()=>c.status().working.state==='running');
 await c.input({id:'stop',content:'pause'},'stop-answer');assert.equal(steered,true);u.resolve();await c.idle();
 assert.equal(j.view().work[0].status,'paused');
});

 test('live steering acknowledged by the real Working ticket is not admitted a second time as a new job',async t=>{
 const j=fixture(t),w=deferred();let received=false;
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'a',understanding:'b',working:'c'}),converse:async()=> 'reply',
 understand:async x=>({summary:'understood',work:x.events.filter(e=>e.kind==='user').map(e=>({sourceIds:[e.id],content:e.content}))}),
 work:async()=>w.promise,steer:async()=>{received=true;return true;}});
 await c.input({id:'first',content:'work'},'ans1');await waitFor(()=>c.status().working.state==='running');
 await c.input({id:'change',content:'change existing task'},'ans2');await waitFor(()=>received);
 w.resolve({status:'completed',content:'done'});await c.idle();
 assert.equal(j.view().work.length,1);assert.ok(j.view().work[0].sourceIds.includes('change'));
 });
