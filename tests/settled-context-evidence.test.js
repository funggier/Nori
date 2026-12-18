import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createUnderstandingLifecycle} from '../src/core/understanding/lifecycle.js';

function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const life=createUnderstandingLifecycle({db,transact(fn){
  db.exec('BEGIN');
  try{const value=fn();db.exec('COMMIT');return value;}
  catch(error){db.exec('ROLLBACK');throw error;}
 }});
 const turnId=randomUUID();
 life.begin({turnId,sessionId:randomUUID(),baseRevision:0});
 life.update(turnId,{phase:'acting',analysis:{interpretation:'Inspect a fixture',goal:'Preserve evidence',approach:'Check receipts',continuation:false}});
 return {life,turnId};
}

const action={pluginId:'LocalComputer',toolName:'write_file',risk:'local-mutation',args:{path:'fixture.txt',content:'fixture'}};

test('Settled denials, pre-dispatch blocks, and read-only failures stay visible without reopening dispatch',t=>{
 const {life,turnId}=fixture(t);
 const {id}=life.beforeEffect(turnId,action);
 life.effectState(turnId,id,'denied');
 const trace=[
  {...action,status:'denied',journaled:true,journalId:id,dispatched:false},
  {...action,status:'blocked',journaled:false,dispatched:false},
  {pluginId:'LocalComputer',toolName:'read_text_file',status:'tool_error',readOnly:true,actionId:randomUUID()},
  {pluginId:'LocalComputer',toolName:'get_file_info',status:'blocked',readOnly:true,dispatched:true}
 ];
 assert.deepEqual(life.rolloverEvidence(turnId,trace).map(x=>x.status),['denied','blocked','tool_error','blocked']);
 assert.throws(()=>life.beforeEffect(turnId,action),/already declined/);
 assert.equal(life.rolloverEvidence(turnId,[...trace,{...action,status:'blocked',journaled:false,dispatched:true}]),null);
 assert.equal(life.rolloverEvidence(turnId,trace.slice(1)),null,'A durable refusal cannot disappear from the trace');
});

test('A dispatched failure cannot renew until independently reconciled, and cannot replay afterward',t=>{
 const {life,turnId}=fixture(t);
 const {id}=life.beforeEffect(turnId,action);
 const actionId=randomUUID();
 life.effectState(turnId,id,'dispatching');
 life.effectState(turnId,id,'uncertain',{externalActionId:actionId});
 const trace=[{...action,status:'tool_error',journaled:true,journalId:id,actionId}];
 assert.equal(life.rolloverEvidence(turnId,trace),null);
 assert.throws(()=>life.beforeEffect(turnId,action),/earlier external effect on this resource remains uncertain/);
 life.resolve(id,{status:'verified_succeeded',note:'Independently matched fixture content'});
 assert.equal(life.rolloverEvidence(turnId,trace)[0].status,'reconciled_succeeded');
 assert.equal(life.rolloverEvidence(turnId,[{...trace[0],actionId:randomUUID()}]),null);
 assert.throws(()=>life.beforeEffect(turnId,action),/already recorded/);
});
