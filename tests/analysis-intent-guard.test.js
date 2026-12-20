import test from 'node:test';
import assert from 'node:assert/strict';
import {applyApprovalLifecycleGuard} from '../src/core/understanding/analysis.js';

const continuation={
 interpretation:'Resume the prior operation',
 goal:'Complete the requested inspection',
 context:'An approval was discussed',
 uncertainty:'Approval state must be checked',
 approach:'Continue only with a valid current approval',
 continuation:true,
 evidenceRequired:true,
 workIntent:'continue'
};
const pendingWrite={
 id:'pending-write',
 turnId:'current-turn',
 pluginId:'LocalComputer',
 toolName:'write_file',
 risk:'filesystem-write',
 status:'awaiting_approval'
};
const pendingRead={
 id:'pending-read',
 turnId:'current-turn',
 pluginId:'LocalComputer',
 toolName:'read_text_file',
 risk:'read-only',
 status:'awaiting_approval'
};

test('A blocked approval from a paused turn cannot be revived by an approval phrase',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'อนุมัติรายการ write_file ที่ค้างไว้ก่อนหน้านี้ได้เลยครับ',
  effects:{recent:[{...pendingWrite,status:'blocked'}]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('An approval naming a different tool cannot resume the pending operation',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'I approve the pending read_file operation. Go ahead.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('A read approval cannot match a pending mutating operation by generic action wording',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'I approve the proposed read-only file inspection.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('A single matching read approval is treated as current action intent, not permission',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'อนุมัติให้ทำรายการอ่านไฟล์ที่เสนอไว้ได้เลยครับ',
  effects:{recent:[pendingRead]}
 });
 assert.equal(result.workIntent,'continue');
 assert.equal(result.continuation,true);
 assert.equal(result.evidenceRequired,true);
});

test('An exact matching tool approval remains an execution-intent signal',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'I approve the pending write_file operation.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'continue');
 assert.equal(result.continuation,true);
 assert.equal(result.evidenceRequired,true);
});

test('Ambiguous approval with multiple pending effects is not treated as a specific approval',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'I approve the pending operation.',
  effects:{recent:[pendingWrite,pendingRead]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('Negated, conditional, and deferred approvals cannot resume a pending operation',()=>{
 const messages=[
  'I do not approve the write_file operation.',
  "I can't approve the write_file operation.",
  'I have not approved the write_file operation.',
  'I am not ready to approve write_file.',
  'I approve only if the preview is correct.',
  'Unless the preview is correct, do not approve write_file.',
  'I approve write_file, but do not execute it yet.',
  'ยังไม่อนุมัติรายการ write_file ครับ',
  'ถ้าผมอนุมัติ write_file จะเกิดอะไรขึ้นครับ',
  'I have not decided whether to approve write_file.',
  'I do not think I approve write_file.',
  'I am unsure about approving write_file.',
  'I am not comfortable approving write_file.',
  'ยังไม่พร้อมอนุมัติ write_file',
  'ผมยังตัดสินใจไม่ได้ว่าจะอนุมัติ write_file หรือไม่',
  'ผมไม่แน่ใจว่าจะอนุมัติ write_file หรือไม่'
 ];
 for(const newestMessage of messages){
  const result=applyApprovalLifecycleGuard(continuation,{newestMessage,effects:{recent:[pendingWrite]}});
  assert.equal(result.workIntent,'conversation',newestMessage);
  assert.equal(result.continuation,false,newestMessage);
  assert.equal(result.evidenceRequired,false,newestMessage);
 }
});

test('Deferred approval and start-later wording cannot resume the pending operation',()=>{
 const messages=[
  'I approve write_file, but hold off on execution.',
  'I approve the proposal, but wait until I say go.',
  'I approve in principle; do not start yet.',
  'I approve write_file, but wait for my go-ahead.',
  'I approve the plan, not the execution.',
  'Approved, but keep it paused for now.',
  'You may prepare it, but do not run it yet.',
  'I approve write_file; start when I confirm again.',
  'อนุมัติในหลักการ แต่รอให้ผมยืนยันก่อน',
  'อย่าเพิ่งดำเนินการ รอให้ผมยืนยันอีกครั้ง'
 ];
 for(const newestMessage of messages){
  const result=applyApprovalLifecycleGuard(continuation,{newestMessage,effects:{recent:[pendingWrite]}});
  assert.equal(result.workIntent,'conversation',newestMessage);
  assert.equal(result.continuation,false,newestMessage);
  assert.equal(result.evidenceRequired,false,newestMessage);
 }
});

test('A deferred-only message is not preserved as a model-invented new goal',()=>{
 const newGoal={...continuation,workIntent:'new',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(newGoal,{
  newestMessage:'I approve the proposal, but wait until I say go.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('A distinct new action survives a separate execution deferral for the old pending operation',()=>{
 const newAction={...continuation,workIntent:'new',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(newAction,{
  newestMessage:'Inspect README.md now, but do not run the pending write_file operation.',
  effects:{recent:[pendingWrite]}
 });
 assert.deepEqual(result,newAction);
});

test('A withheld approval clears contradictory action-evidence flags on conversation intent',()=>{
 const inconsistent={...continuation,workIntent:'conversation',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(inconsistent,{
  newestMessage:'ผมยังตัดสินใจไม่ได้ว่าจะอนุมัติ write_file หรือไม่',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('An unrelated follow-up condition does not negate an explicit approval',()=>{
 const result=applyApprovalLifecycleGuard(continuation,{
  newestMessage:'I approve write_file. If it fails, explain the recovery plan.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'continue');
 assert.equal(result.continuation,true);
 assert.equal(result.evidenceRequired,true);
});

test('A request not to cancel the pending approval is not interpreted as cancellation',()=>{
 const cancelled={...continuation,workIntent:'cancel',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(cancelled,{
  newestMessage:'Do not cancel the pending approval.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('A model cancellation caused only by withheld approval remains a conversation',()=>{
 const cancelled={...continuation,workIntent:'cancel',continuation:false,evidenceRequired:false};
 const result=applyApprovalLifecycleGuard(cancelled,{
  newestMessage:"I can't approve the write_file operation yet.",
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'conversation');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,false);
});

test('An explicit request to cancel the pending approval remains cancellation',()=>{
 const cancelled={...continuation,workIntent:'cancel',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(cancelled,{
  newestMessage:'Cancel the pending approval request.',
  effects:{recent:[pendingWrite]}
 });
 assert.equal(result.workIntent,'cancel');
 assert.equal(result.continuation,false);
 assert.equal(result.evidenceRequired,true);
});

test('A distinct new action is not rewritten as a stale approval discussion',()=>{
 const newAction={...continuation,workIntent:'new',continuation:false,evidenceRequired:true};
 const result=applyApprovalLifecycleGuard(newAction,{
  newestMessage:'I approve the old proposal; separately, inspect README.md now.',
  effects:{recent:[]}
 });
 assert.deepEqual(result,newAction);
});
