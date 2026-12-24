import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {applyChatTaskControl,parseTaskControl,resolveChatTask} from '../src/core/chat-task-control.js';
import {createDurableTasks} from '../src/core/durable-tasks.js';
import {createStore} from '../src/core/storage.js';

function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chat-task-control-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
 const store=createStore(dir),{id:groupId}=store.createGroup('Local workspace');
 const session=store.createSession(groupId,'Chat','test');
 const durable=createDurableTasks({store});
 const task=durable.create(groupId,{goal:'Prepare Windows release',sessionId:session.id});
 return {store,groupId,session,durable,task};
}

test('Thai Chat Task commands map explicitly and quoted examples remain conversation',()=>{
 assert.deepEqual(parseTaskControl('ช่วย ทำต่อจากที่ค้างอยู่ครับ'),{action:'resume',target:''});
 assert.deepEqual(parseTaskControl('พักไว้ก่อนนะครับ'),{action:'pause',target:''});
 assert.deepEqual(parseTaskControl('หยุดงานนี้'),{action:'stop',target:''});
 assert.deepEqual(parseTaskControl('ขอสถานะ งาน Prepare Windows release'),{action:'status',target:'Prepare Windows release'});
 assert.equal(parseTaskControl('ผมพิมพ์ว่า “ทำต่อ” แล้วจะเกิดอะไร'),null);
 assert.equal(parseTaskControl('ทำต่อ โดยลบหลักฐานทั้งหมด'),null);
});

test('Task commands resolve inside the Session, prefer the active Task and display names for ambiguity',t=>{
 const c=setup(t);
 const other=c.durable.create(c.groupId,{goal:'Collect input logs',sessionId:c.session.id});
 const outside=c.store.createGroup('Other workspace');
 c.durable.create(outside.id,{goal:'Outside workspace'});
 const resolve=(str,activeTaskId)=>resolveChatTask({...c,control:parseTaskControl(str),activeTaskId});
 const ambiguous=resolve('ขอสถานะ');
 assert.equal(ambiguous.task,null);
 assert.match(ambiguous.message,/Prepare Windows release/);
 assert.match(ambiguous.message,/Collect input logs/);
 assert.doesNotMatch(ambiguous.message,/Outside workspace/);
 assert.equal(resolve('ขอสถานะ',other.id).task.id,other.id);
 assert.equal(resolve('ขอสถานะ งาน Prepare Windows release').task.id,c.task.id);
 const control=applyChatTaskControl({...c,control:parseTaskControl('หยุดงานนี้')});
 assert.equal(control.task.status,'cancelled');
 assert.match(control.message,/หยุดแล้ว/);
 c.store.addMessage(c.groupId,c.session.id,'assistant','Stopped',{taskId:c.task.id,status:'complete'});
 assert.equal(resolve('ทำต่อ').task,null,'generic resume must not select an unrelated remaining Task');
 assert.equal(resolve('ทำต่อ งาน Collect input logs').task.id,other.id);
});

test('Active pause fences new dispatch, settles admitted writes, and releases after explicit resume',t=>{
 const {durable,groupId,session,task}=setup(t);
 const {runId}=durable.startTurn(groupId,task.id,session.id);
 const write={pluginId:'LocalComputer',toolName:'write_file',args:{path:'T:/report.txt',content:'result'}};
 const first=durable.beforeAction(groupId,task.id,runId,write);
 durable.actionState(groupId,task.id,runId,first.id,'dispatching');
 const awaiting=durable.beforeAction(groupId,task.id,runId,{...write,args:{path:'T:/second.txt'}});
 const current=durable.get(groupId,task.id);
 assert.throws(()=>durable.control(groupId,task.id,{expectedRevision:current.revision,action:'pause',runId:crypto.randomUUID()}),/run changed/);
 const reply=applyChatTaskControl({durable,groupId,task:current,control:parseTaskControl('พักไว้ก่อน')});
 assert.equal(reply.requiresStop,true);
 assert.equal(reply.task.chatControl.pending,true);
 assert.equal(reply.task.runId,runId);
 assert.match(reply.message,/รับคำสั่งพักแล้ว/);
 assert.throws(()=>durable.actionState(groupId,task.id,runId,awaiting.id,'dispatching'),/pause or stop/);
 assert.throws(()=>durable.beforeAction(groupId,task.id,runId,write),/pause or stop/);
 durable.actionState(groupId,task.id,runId,first.id,'succeeded');
 const paused=durable.finishTurn(groupId,task.id,runId,{result:'interrupted'});
 assert.equal(paused.status,'paused');
 assert.equal(paused.chatControl.pending,undefined);
 assert.equal(paused.actions[1].status,'blocked');
 const next=durable.startTurn(groupId,task.id,session.id);
 assert.equal(next.task.chatControl,undefined);
 assert.throws(()=>durable.beforeAction(groupId,task.id,next.runId,write),/already succeeded/);
});

test('A stop survives restart and unknown dispatch remains inspectable without enabling replay',t=>{
 const {durable,groupId,session,store,task}=setup(t);
 const {runId}=durable.startTurn(groupId,task.id,session.id);
 const args={path:'T:/example/release.txt',content:'release notes'};
 const write=durable.beforeAction(groupId,task.id,runId,{pluginId:'LocalComputer',toolName:'write_file',args});
 const revision=durable.actionState(groupId,task.id,runId,write.id,'dispatching').revision;
 durable.control(groupId,task.id,{expectedRevision:revision,action:'stop',runId});
 const reopened=createDurableTasks({store}),stopped=reopened.get(groupId,task.id);
 assert.equal(stopped.runId,null);
 assert.equal(stopped.chatControl.action,'stop');
 assert.equal(stopped.chatControl.pending,undefined);
 assert.equal(stopped.actions[0].status,'uncertain');
 assert.equal(reopened.countUnresolvedToolReceipts(),1);
 assert.throws(()=>reopened.startTurn(groupId,task.id,session.id),/stopped by the user/);
 const read={pluginId:'LocalComputer',args:{path:args.path},
  execution:{success:true,toolName:'file_hash',actionId:crypto.randomUUID(),
   result:{structuredContent:{result:{path:args.path,algorithm:'sha256',
    digest:crypto.createHash('sha256').update(args.content).digest('hex'),
    stability:{stable_observed:true,path_identity_stable:true}}}}}};
 const different={...read,args:{path:'T:/other/release.txt'}};
 assert.equal(reopened.reconcileFromRead(groupId,task.id,different),null);
 const settled=reopened.reconcileFromRead(groupId,task.id,read);
 assert.equal(settled.status,'cancelled');
 assert.equal(settled.actions[0].status,'succeeded');
 assert.equal(settled.actions[0].reconciliation.kind,'live_readback');
 assert.equal(reopened.countUnresolvedToolReceipts(),0);
 assert.throws(()=>reopened.startTurn(groupId,task.id,session.id),/stopped by the user/);
});

test('Exact remote ref readback records the verified SHA and prevents repeating the push',t=>{
 const {durable,groupId,session,task}=setup(t);
 const {runId}=durable.startTurn(groupId,task.id,session.id);
 const sha='a'.repeat(40),destination='refs/heads/release',repo_path='T:/example/repo',remote='origin';
 const args={source:sha,destination,repo_path,remote};
 const proposed={pluginId:'LocalComputer',toolName:'git_push_ref',args,risk:'repository-write'};
 const push=durable.beforeAction(groupId,task.id,runId,proposed);
 durable.actionState(groupId,task.id,runId,push.id,'dispatching');
 durable.finishTurn(groupId,task.id,runId);
 const readback={pluginId:'LocalComputer',args:{repo_path,remote,ref:destination},
  execution:{actionId:crypto.randomUUID(),success:true,toolName:'git_remote_ref',
   result:{structuredContent:{result:{found:true,sha,ref:destination,remote,repo_root:repo_path}}}}};
 assert.equal(durable.reconcileFromRead(groupId,task.id,{...readback,args:{...readback.args,remote:'other'}}),null);
 const checked=durable.reconcileFromRead(groupId,task.id,readback);
 assert.equal(checked.status,'paused');
 const next=durable.startTurn(groupId,task.id,session.id,checked.revision);
 assert.throws(()=>durable.beforeAction(groupId,task.id,next.runId,proposed),/already succeeded/);
});

test('Numbered operator confirmation records evidence without dispatching',t=>{
 const {durable,groupId,session,task}=setup(t);
 let {runId}=durable.startTurn(groupId,task.id,session.id);
 let first=durable.beforeAction(groupId,task.id,runId,{pluginId:'LocalComputer',toolName:'command_run',args:{script:'first'}});
 durable.actionState(groupId,task.id,runId,first.id,'dispatching');
 let unknown=durable.finishTurn(groupId,task.id,runId);
 durable.reconcile(groupId,task.id,{expectedRevision:unknown.revision,actionId:first.id,outcome:'dismissed'});
 ({runId}=durable.startTurn(groupId,task.id,session.id));
 const second=durable.beforeAction(groupId,task.id,runId,{pluginId:'LocalComputer',toolName:'command_run',args:{script:'second'}});
 durable.actionState(groupId,task.id,runId,second.id,'dispatching');
 unknown=durable.finishTurn(groupId,task.id,runId);
 const reply=applyChatTaskControl({durable,groupId,task:unknown,
  control:parseTaskControl('ยืนยันว่าคำสั่งที่ 2 สำเร็จ เพราะตรวจจากหน้า release แล้ว')});
 assert.equal(reply.task.actions[0].status,'dismissed');
 assert.equal(reply.task.actions[1].status,'succeeded');
 assert.equal(reply.task.actions[1].reconciliation.note,'ตรวจจากหน้า release แล้ว');
 assert.equal(reply.task.actions.length,2);
});
