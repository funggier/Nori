import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createUpgradeQuiesce} from '../src/core/upgrade-quiesce.js';
import {attachExperimentalUpgradeIpc,experimentalUpgradeIpcKind as kind} from '../src/core/upgrade-ipc.js';

const id='12345678-1234-4123-a123-123456789abc';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fakeChildPipe(){
 const pipe=new EventEmitter();
 pipe.connected=true;
 const replies=[];
 pipe.send=(message,callback)=>{replies.push(message);callback?.()};
 return {pipe,replies};
}
test('Core experimental upgrade IPC is disabled unless explicitly started by a Manager parent',async()=>{
 const {pipe,replies}=fakeChildPipe();
 const gate=createUpgradeQuiesce();
 const detach=attachExperimentalUpgradeIpc({processRef:pipe,control:gate,
   launchEnv:{NORI_LAUNCH_SELF_EVO_EXPERIMENTAL:'0'}});
 pipe.emit('message',{kind,requestId:id,action:'drain',timeoutMs:10});
 await pause(5);
 assert.equal(replies.length,0);
 assert.equal(gate.status().phase,'accepting');
 detach();
});
test('Core private IPC waits for work, reports timeout, requires explicit resume, and rejects malformed messages',async()=>{
 let busy=1;
 const gate=createUpgradeQuiesce({getBusy:()=>({toolDispatch:busy}),pollMs:5});
 const {pipe,replies}=fakeChildPipe();
 const detach=attachExperimentalUpgradeIpc({processRef:pipe,control:gate,
   launchEnv:{NORI_LAUNCH_SELF_EVO_EXPERIMENTAL:'1'}});
 try{
  pipe.emit('message',{kind,requestId:'bad',action:'drain',timeoutMs:10});
  pipe.emit('message',{kind:'other-protocol',requestId:id,action:'drain',timeoutMs:10});
  assert.equal(replies.length,0);
  pipe.emit('message',{kind,requestId:id,action:'drain',timeoutMs:20});
  for(let i=0;i<25&&replies.length===0;i++)await pause(5);
  assert.equal(replies.length,1);
  assert.equal(replies[0].ok,true);
  assert.equal(replies[0].result.drained,false);
  assert.equal(replies[0].result.busy.toolDispatch,1);
  assert.equal(gate.status().phase,'draining');
  pipe.emit('message',{kind,requestId:id,action:'status'});
  await pause(10);
  assert.equal(replies[1].result.phase,'draining');
  pipe.emit('message',{kind,requestId:id,action:'resume'});
  await pause(10);
  assert.equal(replies[2].ok,true);
  assert.equal(gate.status().phase,'accepting');
  busy=0;
  pipe.emit('message',{kind,requestId:id,action:'drain',timeoutMs:100});
  await pause(12);
  assert.equal(replies[3].result.drained,true);
  assert.equal(replies[3].result.snapshotCertified,false);
 }finally{detach()}
});
