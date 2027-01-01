import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createRoleJournal} from '../src/core/role-journal.js';
import {createRoleCoordinator} from '../src/core/role-coordinator.js';
const deferred=()=>Promise.withResolvers();
const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,5));}throw Error('timeout');};
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'role-continuity-'));t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));return {dir,j:createRoleJournal(dir)};}
test('Supervisor observes sealed dialogue, answers once, and reply is part of next coherent batch without waking Conversation',async t=>{
 const {j,dir}=fixture(t),gate=deferred(),calls=[],reports=[],seen=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),
 converse:async x=>{calls.push(x);if(x.input.id==='u1')await gate.promise;return 'Let me check';},
 understand:async x=>{seen.push(x.events.map(e=>e.kind));return x.events.some(e=>e.id==='u1')?{summary:'User asked what tools are available',work:[],report:{text:'I can create files with LocalComputer.',evidenceIds:['u1']}}:{summary:'Acknowledged capability answer',work:[]};},
 work:async()=>{throw Error('no work needed')},supervisorReport:r=>reports.push(r)});
 const p=c.input({id:'u1',content:'What tools are available?'},'a1');await wait(()=>calls.length===1);
 assert.equal(seen.length,0,'Wait for reply seal before consuming the question');
 gate.resolve();await p;await c.idle();
 assert.deepEqual(seen,[['user','conversation']]);assert.equal(reports.length,1);assert.equal(calls.length,1);
 assert.equal(j.pending().at(-1).kind,'supervisor_report');assert.equal(j.pending().at(-1).content,reports[0].text);
 assert.equal(createRoleJournal(dir).pending().at(-1).id,reports[0].id);
 await c.input({id:'u2',content:'Thanks'},'a2');await c.idle();
 assert.ok(calls[1].events.some(e=>e.kind==='supervisor_report'));
 assert.deepEqual(seen.at(-1),['supervisor_report','user','conversation']);assert.equal(calls.length,2);
 assert.equal(j.view().through,j.view().lastSequence);
});
test('Conversation gets live Supervisor state and no automatic generation on interruption',async t=>{
 const {j}=fixture(t),gate=deferred(),snapshots=[],notices=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),
 converse:async x=>{snapshots.push(x.runtime);return 'checking';},
 understand:async()=>{await gate.promise;throw Error('provider quota exhausted');},
 work:async()=>{throw Error('unexpected worker')},notice:e=>notices.push(e)});
 await c.input({id:'u1',content:'Create a website'},'a1');await wait(()=>c.status().understanding.state==='running');
 await c.input({id:'u2',content:'How is it going?'},'a2');
 assert.equal(snapshots[1].roleStates.understanding.state,'running');
 gate.resolve();await c.idle();
 assert.equal(notices.length,1);assert.match(notices[0].content,/quota exhausted/);
 assert.match(notices[0].content,/Create a website/);assert.equal(snapshots.length,2);
 assert.equal(c.status().understanding.state,'failed');assert.equal(j.view().through,0);
 assert.ok(j.pending().some(e=>e.kind==='runtime_notice'));
});

test('Supervisor can recover an eligible failed Worker using original task and observed failure, without restarting Conversation',async t=>{
 const {j}=fixture(t),calls=[],jobs=[],reports=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),
 converse:async()=>{calls.push('talk');return 'I will work on it';},
 understand:async x=>{const failed=x.events.find(e=>e.kind==='work'&&e.status==='failed');if(failed)return {summary:'Switch to alternative method after known failure',work:[],recoveries:[{jobId:failed.sourceId,evidenceIds:[failed.id],instruction:'Read the saved file and use the alternate available tool. Do not replay completed effects.'}],report:{text:'First method failed; continuing by another method.',evidenceIds:[failed.id]}};if(x.events.some(e=>e.id==='u1'))return {summary:'Build a site',work:[{sourceIds:['u1'],content:'Create the site'}]};return {summary:'Alternative completed',work:[]};},
 work:async x=>{jobs.push(x.job);return jobs.length===1?{status:'failed',content:'Tool failed with no unresolved effects',recoverable:true}:{status:'completed',content:'Alternative verified'};},report:e=>reports.push(e)});
 await c.input({id:'u1',content:'Create a site'},'a1');await c.idle();
 assert.equal(jobs.length,2);assert.equal(jobs[1].recoveryOf,jobs[0].id);assert.deepEqual(jobs[1].sourceIds,['u1']);
 assert.match(jobs[1].content,/alternate available tool/);assert.equal(calls.length,1);assert.equal(j.view().work[1].status,'completed');assert.equal(j.view().workPaused,false);
});

test('explicit conversational handoff is sealed with the reply as a Core event',async t=>{
 const {j}=fixture(t),seen=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),
 converse:async()=>({text:'Let me find out.',handoff:'answer'}),
 understand:async x=>{seen.push(...x.events);return {summary:'question forwarded',work:[]};},
 work:async()=>{throw Error('unexpected')}});
 assert.equal(await c.input({id:'u1',content:'Can you explain that?'},'a1'),'Let me find out.');
 await c.idle();assert.equal(j.eventById('a1').handoff,'answer');
 assert.equal(seen.find(e=>e.id==='a1').handoff,'answer');
});

test('a recovered failure does not invalidate the verified successful continuation',async t=>{
 const {guardRoleReply}=await import('../src/core/role-supervision.js');
 const view={work:[{id:'first',status:'failed',verifiedEffectCount:0},{id:'second',recoveryOf:'first',status:'completed',verifiedEffectCount:1}]};
 assert.equal(guardRoleReply('The file was created.',view,'create file'),'The file was created.');
});

test('temporary Supervisor transport interruption is reported immediately then retried without a new Conversation call',async t=>{
 const {j}=fixture(t),notices=[],calls=[];let tries=0;
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),retryDelayMs:1,
 converse:async()=>{calls.push('talk');return 'checking';},
 understand:async()=>{tries++;if(tries===1)throw Object.assign(Error('temporary connection reset'),{status:503});return {summary:'recovered',work:[]};},
 work:async()=>{throw Error('unexpected')},notice:e=>notices.push(e)});
 await c.input({id:'u1',content:'Read this' },'a1');await c.idle();assert.equal(c.status().understanding.state,'idle');assert.equal(calls.length,1);assert.ok(tries>=2);assert.equal(notices.length,1);assert.equal(j.view().through,j.view().lastSequence);
});

test('actual Thai capability inquiry grants no new work; a separate explicit action remains eligible',async t=>{
 const {capabilityInquiryOnly,supervisorSchema}=await import('../src/core/role-supervision.js');
 const input='สวัสดีครับ คุณสามารถเข้าถึงเครื่องมืออะไรใน Nori ได้บ้างครับ โดยเฉพาะการสร้างไฟล์ในเครื่อง';
 assert.equal(capabilityInquiryOnly(input),true);
 assert.equal(capabilityInquiryOnly('คุณมีเครื่องมืออะไรครับ แล้วช่วยสร้างไฟล์ test.txt ให้หน่อยครับ'),false);
 assert.equal(capabilityInquiryOnly('Can you create a file named test.txt?'),false);
 const {j}=fixture(t);j.append({id:'u',kind:'user',content:input});const claim=j.claimUnderstanding();
 assert.equal(supervisorSchema(claim,j.view()).properties.work.maxItems,0);
 assert.throws(()=>j.commitUnderstanding(claim,{summary:'Information question',work:[{sourceIds:['u'],content:'create a file'}]}),/no new work/i);
});
