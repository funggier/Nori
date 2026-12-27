import test from 'node:test';
import assert from 'node:assert/strict';
import {createNoriComputer} from '../src/core/nori-computer.js';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
function fixture(){
  const tabs=new Map(), trace=[],started=deferred(), finish=deferred();
  const adapter={
    async open(gid,url){tabs.set(gid,{url,text:''});trace.push('open:'+gid);return {url}},
    async snapshot(gid){const t=tabs.get(gid);if(!t)throw Error('No browser');return {...t}},
    async click(gid,selector){trace.push('click:'+selector);if(selector==='slow'){started.resolve();await finish.promise};return{selector}},
    async fill(gid,selector,value){tabs.get(gid).text=value;trace.push('fill:'+gid);return{value}},
    async close(gid){trace.push('close:'+gid);return{closed:tabs.delete(gid)}},
    async closeAll(){trace.push('closeAll');tabs.clear()},
    async operatorStatus(gid){return{open:tabs.has(gid)}},
    async operatorStart(gid){if(!tabs.has(gid))tabs.set(gid,{url:'about:blank',text:''});return{open:true}},
    async operatorFrame(gid){trace.push('frame:'+gid);return{mimeType:'image/jpeg',image:'ZmFrZQ==',width:1280,height:800,url:tabs.get(gid).url}},
    async operatorInput(gid,action){trace.push('input:'+gid+':'+action.kind);if(action.kind==='type')tabs.get(gid).text=action.text;return{ok:true}}
  };
  return {computer:createNoriComputer({getBrowser:async()=>adapter}),trace,tabs,started,finish};
}
const denied=e=>e?.status===409;
test('takeover fences queued/prepared model browser operations and returns same tab',async()=>{
  const {computer,trace,tabs,started,finish}=fixture(), g='group-a';
  const epoch=computer.prepare(g);
  await computer.model(g,epoch,'open',{url:'https://example.com'});
  const tab=tabs.get(g);
  const active=computer.model(g,epoch,'click',{selector:'slow'});
  await started.promise;
  const queued=computer.model(g,epoch,'click',{selector:'queued'});
  const stale=assert.rejects(queued,denied);
  const takeover=computer.takeover(g);
  assert.equal((await computer.status(g)).owner,'taking-over');
  assert.throws(()=>computer.prepare(g),denied);
  assert(!trace.includes('click:queued'));
  finish.resolve();
  await active;await stale;
  const {lease}=await takeover;
  assert.equal(tabs.get(g),tab);
  assert.equal((await computer.status(g)).owner,'human');
  assert.throws(()=>computer.prepare(g),denied);
  await assert.rejects(computer.model(g,epoch,'snapshot',{}),denied);
  await computer.input(g,lease,{kind:'type',text:'human'});
  await computer.release(g,lease);
  await assert.rejects(computer.model(g,epoch,'click',{selector:'old-ticket'}),denied);
  const epoch2=computer.prepare(g);
  assert.notEqual(epoch2,epoch);
  assert.equal((await computer.model(g,epoch2,'snapshot',{})).text,'human');
  assert.equal(tabs.get(g),tab);
  assert(!trace.includes('click:queued')&&!trace.includes('click:old-ticket'));
  await computer.closeAll();
});
test('operator leases isolate Group and stale owner; explicit takeover here replaces a lease',async()=>{
  const {computer,tabs}=fixture();
  const a=await computer.takeover('a'),b=await computer.takeover('b');
  assert.equal((await computer.status('a')).owner,'human');
  assert.equal(tabs.size,2);
  assert.equal(Object.hasOwn(await computer.status('a'),'lease'),false);
  await assert.rejects(computer.input('b',a.lease,{kind:'type',text:'leak'}),denied);
  const newer=await computer.takeover('a');
  assert.notEqual(a.lease,newer.lease);
  await assert.rejects(computer.release('a',a.lease),denied);
  await computer.input('a',newer.lease,{kind:'type',text:'A'});
  await computer.input('b',b.lease,{kind:'type',text:'B'});
  assert.equal(tabs.get('a').text,'A');assert.equal(tabs.get('b').text,'B');
  await computer.closeOperator('a',newer.lease);
  assert.equal((await computer.status('a')).owner,'agent');assert.equal(tabs.has('a'),false);
  assert.equal((await computer.status('b')).owner,'human');
  await computer.closeGroup('b');
  assert.equal(tabs.size,0);
  await computer.closeAll();
});
test('frame is live, requires an open browser, coalesces concurrent reads and no lease is exposed',async()=>{
  const {computer,trace}=fixture(),g='frame';
  await assert.rejects(computer.frame(g),e=>e.status===404);
  const {lease}=await computer.takeover(g);
  const [a,b]=await Promise.all([computer.frame(g),computer.frame(g)]);
  assert.equal(a.image,b.image);assert.equal(a.width,1280);assert.equal(trace.filter(x=>x==='frame:frame').length,1);
  assert.equal(Object.hasOwn(a,'lease'),false);
  await computer.release(g,lease);
  assert.equal((await computer.frame(g)).mimeType,'image/jpeg');
  await computer.closeAll();
  assert.throws(()=>computer.prepare(g),e=>e.status===503);
});
test('a failed browser operation leaves the controller usable and shutdown invalidates leases',async()=>{
  const {computer,trace,tabs}=fixture();
  await assert.rejects(computer.model('a',computer.prepare('a'),'snapshot',{}),/No browser/);
  const {lease}=await computer.takeover('a');
  assert.equal(tabs.size,1);
  await computer.closeAll();assert.equal(tabs.size,0);
  assert(trace.includes('closeAll'));
  await assert.rejects(computer.input('a',lease,{kind:'type',text:'stale'}),e=>e.status===503);
});

test('permission guard is evaluated immediately before queued dispatch and active leases are countable',async()=>{
  const {computer,trace,started,finish}=fixture();
  const g='guard',e=computer.prepare(g);
  await computer.model(g,e,'open',{url:'https://example.com'});
  const first=computer.model(g,e,'click',{selector:'slow'});
  await started.promise;
  let allowed=true;
  const queued=computer.model(g,e,'click',{selector:'revoked'},()=>{if(!allowed)throw Object.assign(Error('permissions changed'),{status:403})});
  const rejected=assert.rejects(queued,e=>e.status===403);
  allowed=false;finish.resolve();await first;await rejected;
  assert(!trace.includes('click:revoked'));
  assert.equal(computer.operatorCount(),0);
  const {lease}=await computer.takeover(g);
  assert.equal(computer.operatorCount(),1);
  await computer.release(g,lease);assert.equal(computer.operatorCount(),0);
  await computer.closeAll();
});

test('an operator pointer event is rejected when its observed frame predates a browser mutation',async()=>{
  const {computer,trace}=fixture(),g='pointer';
  const {lease}=await computer.takeover(g);
  const first=await computer.frame(g);
  assert.equal(first.epoch,(await computer.status(g)).epoch);
  assert.ok(Number.isInteger(first.revision));
  await computer.input(g,lease,{kind:'click',x:0.5,y:0.5},()=>{},first.revision);
  await assert.rejects(computer.input(g,lease,{kind:'click',x:0.5,y:0.5},()=>{},first.revision),e=>e.status===412);
  assert.equal(trace.filter(x=>x==='input:pointer:click').length,1);
  const newFrame=await computer.frame(g);
  await computer.input(g,lease,{kind:'scroll',x:0.5,y:0.5,dx:0,dy:80},()=>{},newFrame.revision);
  await computer.closeAll();
});
