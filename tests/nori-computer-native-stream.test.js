import test from 'node:test';import assert from 'node:assert/strict';import {createNoriComputer} from '../src/core/nori-computer.js';
test('native frame subscription is Group scoped, lease guarded, pointer bounds observed and viewer close preserves browser',async()=>{
 const callbacks=new Map(),open=new Set(),inputs=[];let stopped=0,allowed=true;
 const adapter={displayMode:'native-window',async operatorStatus(g){return{open:open.has(g),displayMode:'native-window'}},async operatorStart(g){open.add(g);return{open:true,displayMode:'native-window'}},async operatorSubscribe(g,fn){callbacks.set(g,fn);return async()=>{callbacks.delete(g);stopped++}},async operatorInput(g,a,frame){inputs.push({g,a,frame});return{ok:true}},async operatorReturn(){},async close(g){open.delete(g)},async closeAll(){open.clear()}};
 const computer=createNoriComputer({getBrowser:async()=>adapter});const a=await computer.takeover('a'),b=await computer.takeover('b');
 const delivered=[];const errors=[];const stop=await computer.stream('a',f=>delivered.push(f),e=>errors.push(e),()=>{if(!allowed)throw Object.assign(Error('revoked'),{status:403})});
 const frame={width:900,height:650,x:90,y:-30,timestamp:Date.now(),image:Buffer.from([255,216,255,217]),displayMode:'native-window',cursor:{x:.2,y:.3,owner:'agent',phase:'move',page:{x:10,y:22}}};
 callbacks.get('a')(frame);assert.equal(delivered.length,1);assert.equal(delivered[0].epoch,a.state.epoch);assert.deepEqual(delivered[0].cursor,{x:.2,y:.3,owner:'agent',phase:'move'});assert.equal(Object.hasOwn(delivered[0],'lease'),false);
 await computer.input('a',a.lease,{kind:'click',x:.4,y:.5},()=>{},delivered[0].revision);
 await computer.input('a',a.lease,{kind:'click',x:.5,y:.5},()=>{},delivered[0].revision);
 assert.equal(inputs.length,2);assert.equal(inputs[0].frame.x,90);
 await assert.rejects(computer.input('b',a.lease,{kind:'click',x:.5,y:.5},()=>{},delivered[0].revision),e=>e.status===409);
 callbacks.get('a')({...frame,x:190,timestamp:Date.now()});assert.notEqual(delivered[1].revision,delivered[0].revision);
 await assert.rejects(computer.input('a',a.lease,{kind:'click',x:.5,y:.5},()=>{},delivered[0].revision),e=>e.status===412);
 allowed=false;callbacks.get('a')(frame);await new Promise(r=>setTimeout(r,0));assert.equal(errors[0].status,403);assert.equal(stopped,1);await stop();assert(open.has('a'));
 await computer.release('a',a.lease);await computer.closeAll();assert.equal(open.size,0);
});

test('closed Native Window exposes the actual path preflight without starting Chromium',async()=>{
 let starts=0;
 const profileStatus={ready:false,pathLength:202,budget:185,storage:'legacy',reason:'Existing Chromium profile path is too long'};
 const adapter={displayMode:'native-window',async operatorStatus(){return{open:false,displayMode:'native-window',profileStatus}},async operatorStart(){starts++;throw Object.assign(Error('too long'),{status:409})},async closeAll(){}};
 const computer=createNoriComputer({getBrowser:async()=>adapter});
 const observed=await computer.status('g');
 assert.equal(observed.open,false);assert.deepEqual(observed.profileStatus,profileStatus);assert.equal(starts,0);
 await assert.rejects(computer.takeover('g'),/too long/);assert.equal(starts,0,'Core must not call open when preflight is blocked');await computer.closeAll();
});

import * as ui from '../web/nori-computer-ui.js';
test('profile status names path-too-long rather than generic blocked and reports the effective alias length',()=>{
 assert.equal(typeof ui.formatProfilePathStatus,'function');
 const base={ready:false,pathLength:287,budget:185,mode:'path-too-long',reason:'No free drive'};
 assert.match(ui.formatProfilePathStatus(base),/Path too long.*287 \/ 185 characters.*No free drive/);assert.doesNotMatch(ui.formatProfilePathStatus(base),/Blocked/);
 assert.match(ui.formatProfilePathStatus({...base,ready:true,mode:'alias-available',effectivePathLength:57,reason:null}),/Path too long.*Short alias available.*287 \/ 185 characters.*57/);
 assert.match(ui.formatProfilePathStatus({...base,ready:true,mode:'alias-in-use',effectivePathLength:57,reason:null}),/Path too long.*Short alias in use/);
 assert.match(ui.formatProfilePathStatus({...base,ready:true,mode:'direct',pathLength:100,reason:null}),/Ready.*100 \/ 185 characters/);
 assert.match(ui.formatProfilePathStatus({...base,mode:'conflict',pathLength:null,reason:'Both profiles exist'}),/Profile conflict.*Both profiles exist/);
});