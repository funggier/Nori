import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createWorkingPlans,workingFrameworks} from '../src/core/adaptive-working-plan.js';

test('Working plan is a revisioned source-linked document, independent per Session, with no external effects',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-plan-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createStore(dir),g=store.createGroup('Research'),s=store.ensureRootSession(g.id),child=store.createSession(g.id,'Child','mock'),other=store.createGroup('Other'),otherSession=store.ensureRootSession(other.id);
 const user=store.addMessage(g.id,s.id,'user','Organize records and research contradictory sources');
 const assistant=store.addMessage(g.id,s.id,'assistant','unverified claim');
 let plans=createWorkingPlans({store});
 assert.equal(plans.read(g.id,s.id).revision,0);
 const source={turnId:'fixture-turn',messageId:user.id};
 const args={expectedRevision:0,goal:'Organize records and investigate contradictory sources',scale:'medium',frameworks:['organization','research'],document:'# Outline\nInventory real items, preserve originals, compare claims, test a hypothesis, verify output.',nextStep:'Inventory'};
 const first=plans.save(g.id,s.id,args,source);assert.equal(first.revision,1);assert.equal(first.source.messageId,user.id);assert.equal(first.document,args.document);
 assert.equal(plans.read(g.id,child.id).revision,0);assert.throws(()=>plans.read(other.id,s.id));assert.equal(plans.read(other.id,otherSession.id).revision,0);
 assert.throws(()=>plans.save(g.id,s.id,args,source),e=>e.status===409);
 assert.throws(()=>plans.save(g.id,s.id,{...args,expectedRevision:1},{turnId:'fixture-turn',messageId:assistant.id}),e=>e.status===400);
 plans=createWorkingPlans({store:createStore(dir)});
 const read=plans.read(g.id,s.id,{revision:1,offset:0,limit:40});assert.equal(read.revision,1);assert.equal(read.document.length,40);assert.equal(read.nextOffset,40);
 const second=plans.save(g.id,s.id,{...args,expectedRevision:1,scale:'research',document:'Revise experiment; distinguish observations and hypotheses.',nextStep:'Run comparison'},source);
 assert.equal(second.revision,2);assert.equal(second.previousHash,first.hash);assert.equal(plans.read(g.id,s.id,{revision:1}).document,args.document);
 const summary=plans.summary(g.id,s.id,{maxChars:700});assert.equal(summary.revision,2);assert.equal(summary.nextStep,'Run comparison');assert(!JSON.stringify(summary).includes('Inventory real items'));assert(JSON.stringify(summary).length<=700);assert(JSON.stringify(plans.summary(g.id,s.id,{maxChars:480})).length<=480);
 assert.equal(plans.read(g.id,s.id,{history:true}).history.length,2);
 assert.equal(store.messages(g.id,s.id).length,2);
});

test('General scientific work framework composes optional domains and scales; plans are not verification or permission',()=>{
 const c=workingFrameworks();assert.match(c.general,/hypoth|evidence/i);assert(c.scales.includes('medium'));assert(c.scales.includes('research'));assert(c.profiles.some(p=>p.id==='organization'));assert(c.profiles.some(p=>p.id==='research'));assert(c.profiles.some(p=>p.id==='software'));assert.match(c.notice,/not.*permission|not.*authority/i);
 const detail=workingFrameworks(['organization','research']);assert.deepEqual(detail.profiles.map(x=>x.id),['organization','research']);assert.throws(()=>workingFrameworks(['unknown']));
});