import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoreContinuation} from '../src/core/understanding/continuation.js';
import {createContextTelemetry} from '../src/core/context-telemetry.js';

function fixture({windowTokens=8192,checkpointError=false,readError=false,backupError=false,changeAccess=false,abortOnBackup=false,unsettled=false,badHash=false,compactContext=false,basePromptUsage=()=>null}={}){
 const trace=[{actionId:'receipt-1',status:'success',readOnly:true},{actionId:'receipt-2',status:'success',readOnly:true}];
 const receipts=trace.map(x=>({externalActionId:x.actionId,toolName:'inspect',status:x.status,readOnly:true}));
 const calls={moves:[],pressures:[],backups:0};
 let accessRevision=1;const abort=new AbortController();
 const memory={
  async checkpointActiveWork(gid,turnId,{handoff}){if(checkpointError)throw Error('fixture write failure');return {historyRevision:1,historyHash:'verified',handoff};},
  async readWork(){if(readError)throw Error('fixture read failure');return {hash:badHash?'wrong':'verified',source_refs:['analysis:turn']};},
  async backup(){calls.backups++;if(changeAccess)accessRevision++;if(abortOnBackup)abort.abort();if(backupError)throw Error('fixture backup failure');}
 };
 const record={sessionId:'session',analysis:{goal:'Inspect the project'}};
 const continuation=createCoreContinuation({
  store:{autoRolloverSettings:()=>({enabled:true,thresholdPercent:85}),getWorkspace:()=>({revision:1}),getPluginAccess:()=>({revision:accessRevision})},
  memory,life:{view:()=>({current:record}),rolloverEvidence:()=>unsettled?null:receipts},
  modelBackend:{activeContextWindow:async()=>windowTokens},gid:'group',turnId:'turn',model:'fixture',
  signal:abort.signal,currentSession:()=> 'session',canMove:()=>true,
  onMove:data=>calls.moves.push(data),onPressure:data=>calls.pressures.push(data),compactContext,basePromptUsage
 });
 const recentResults=trace.map((x,i)=>({actionId:x.actionId,toolName:'inspect',excerpt:'detail-'+i+' '+('x'.repeat(1050))}));
 const input={usage:{promptTokens:windowTokens-200,completionTokens:100},trace,recentResults,roundsCompleted:1,
  requested:true,request:{progress:'Verified inspection',nextStep:'Inspect remaining files'},tools:[{function:{name:'inspect',description:'Read files'}}]};
 return {continuation,calls,input,trace,receipts};
}

test('Renewal adapts optional result excerpts to fit without shortening original Understanding or receipt identities',async()=>{
 const {continuation,calls,input}=fixture();
 const system='Original Understanding: '+ 'u'.repeat(16100);
 const original=[{role:'system',content:system},{role:'user',content:'Inspect the project; do not write files.'}];
 const result=await continuation({...input,baseMessages:original});
 assert.ok(result&&!result.pause,'An optional excerpt must not force a pause if preserved base fits');
 assert.ok(result.messages[0].content.startsWith(system));
 assert.deepEqual(result.messages[1],original[1]);
 assert.match(result.messages[0].content,/receipt-1/);
 assert.match(result.messages[0].content,/receipt-2/);
 assert.match(result.messages[0].content,/Inspect remaining files/);
 assert.match(result.messages[0].content,/omitted.*excerpt|excerpt.*omitted/i);
 assert.equal(calls.moves.length,1);assert.equal(calls.backups,1);assert.equal(calls.pressures.length,0);
 assert.ok(createContextTelemetry({messages:result.messages,tools:input.tools,windowTokens:8192}).snapshot().promptTokens<8192*.75);
});

test('Renewal omits prior Session transcript while preserving the exact current request and its attachments',async()=>{
 const {continuation,calls,input}=fixture({windowTokens:32768});
 const current={role:'user',content:'Continue using this newly attached source',attachments:[{id:'current-file',name:'source.txt',kind:'document',size:1200}]};
 const original=[{role:'system',content:'Synthesized Group Understanding and Core instructions'},
  {role:'user',content:'An old request from this Session'},
  {role:'assistant',content:'A long prior answer that is already stored in Session history'},current];
 const result=await continuation({...input,baseMessages:original});
 assert.ok(result&&!result.pause);
 assert.equal(result.sessionId,'session');
 assert.equal(result.messages.length,2);
 assert.deepEqual(result.messages[1],current);
 assert.doesNotMatch(JSON.stringify(result.messages),/An old request from this Session|A long prior answer/);
 assert.match(result.messages[0].content,/Session history remains durably stored/);
 assert.match(result.messages[0].content,/Core Understanding Analysis for the current request/);
 assert.match(result.messages[0].content,/Inspect the project/);
 assert.equal(calls.moves.length,1);
 assert.equal(calls.pressures.length,0);
});

test('Irreducible base pressure still pauses without deleting Understanding or original input',async()=>{
 const {continuation,calls,input}=fixture();
 const original=[{role:'system',content:'Understanding '+ 'u'.repeat(24000)},{role:'user',content:'Retain this request'}];
 const copy=structuredClone(original);
 const result=await continuation({...input,baseMessages:original});
 assert.equal(result.pause,true);
 assert.equal(calls.pressures[0].reason,'fresh_context_pressure');
 assert.deepEqual(original,copy);assert.equal(calls.moves.length,0);
});

test('Renewal retains both optional result excerpts when the full prompt fits',async()=>{
 const {continuation,calls,input}=fixture({windowTokens:32768});
 const original=[{role:'system',content:'Original Understanding'},{role:'user',content:'Inspect files'}];
 const result=await continuation({...input,baseMessages:original});
 assert.ok(result&&!result.pause);
 assert.match(result.messages[0].content,/detail-0/);
 assert.match(result.messages[0].content,/detail-1/);
 assert.doesNotMatch(result.messages[0].content,/optional result excerpts omitted/);
 assert.equal(calls.moves.length,1);assert.equal(calls.backups,1);
});

const baseMessages=[{role:'system',content:'Original Understanding'},{role:'user',content:'Inspect the project'}];
for(const [label,settings,reason] of [
 ['checkpoint write failure',{checkpointError:true},'checkpoint_write'],
 ['checkpoint read failure',{readError:true},'checkpoint_integrity'],
 ['checkpoint hash mismatch',{badHash:true},'checkpoint_integrity'],
 ['backup failure',{backupError:true},'checkpoint_backup'],
 ['permissions changed during backup',{changeAccess:true},'state_changed'],
 ['unsettled effect',{unsettled:true},'unsettled_evidence'],
 ['explicit renewal with unknown window',{windowTokens:null},'unknown_context_window']
]){
 test('Renewal fails closed: '+label,async()=>{
  const {continuation,calls,input}=fixture({windowTokens:32768,...settings});
  const result=await continuation({...input,baseMessages});
  assert.equal(result.pause,true);
  assert.equal(calls.pressures.at(-1).reason,reason);
  assert.equal(calls.moves.length,0);
 });
}
test('Stop during backup never publishes a new execution round',async()=>{
 const {continuation,calls,input}=fixture({windowTokens:32768,abortOnBackup:true});
 assert.equal(await continuation({...input,baseMessages}),null);
 assert.equal(calls.moves.length,0);
});
test('A second renewal under context pressure adapts instead of terminating for lack of settled work',async()=>{
 const {continuation,calls,input}=fixture({windowTokens:32768});
 assert.ok(!(await continuation({...input,baseMessages})).pause);
 const second=await continuation({...input,roundsCompleted:2,baseMessages});
 assert.equal(second.pause,undefined);
 assert.match(second.messages[0].content,/No new settled evidence/);
 assert.equal(calls.pressures.length,0);
 assert.equal(calls.moves.length,2);
});

test('Repeated identical read-only failures allow adaptive renewal without claiming progress',async()=>{
 const {continuation,calls,input,trace,receipts}=fixture({windowTokens:32768});
 const failure={pluginId:'LocalComputer',toolName:'read_text_file',readOnly:true,status:'tool_error'};
 trace.push({...failure,actionId:'failed-1'});
 receipts.push({...failure,externalActionId:'failed-1'});
 assert.ok(!(await continuation({...input,baseMessages})).pause);
 trace.push({...failure,actionId:'failed-2'});
 receipts.push({...failure,externalActionId:'failed-2'});
 const second=await continuation({...input,roundsCompleted:2,baseMessages});
 assert.equal(second.pause,undefined);
 assert.match(second.messages[0].content,/not verified progress/);
 assert.equal(calls.pressures.length,0);
 assert.equal(calls.moves.length,2);
});
test('Novel research strategies can renew the same Session repeatedly without new settled tool receipts',async()=>{
 const {continuation,calls,input}=fixture({windowTokens:32768});
 assert.ok(!(await continuation({...input,baseMessages})).pause);
 for(let i=0;i<15;i++){
  const result=await continuation({...input,roundsCompleted:i+2,baseMessages,request:{strategyChange:{method:'experiment',reason:'Prior hypothesis did not explain the evidence',experiment:'Compare experiment fixture '+i+' under a different input'}}});
  assert.equal(result.pause,undefined);
  assert.match(result.messages[0].content,/A different strategy was checkpointed, not verified as successful/);
  assert.match(result.messages[0].content,new RegExp('experiment fixture '+i));
 }
 assert.equal(calls.moves.length,16);
 const duplicate=await continuation({...input,roundsCompleted:17,baseMessages,request:{strategyChange:{method:'research',reason:'Different wording',experiment:'Compare experiment fixture 0 under a different input!'}}});
 assert.equal(duplicate.pause,undefined);
 assert.match(duplicate.messages[0].content,/No new settled evidence/);
 assert.doesNotMatch(duplicate.messages[0].content,/A different strategy was checkpointed/);
 assert.equal(calls.moves.length,17);
});
test('Strategy requests never bypass unresolved tool effects or context fit',async()=>{
 for(const [settings,reason] of [[{unsettled:true},'unsettled_evidence'],[{windowTokens:1024},'fresh_context_pressure']]){
  const {continuation,calls,input}=fixture({windowTokens:32768,...settings});
  const original=settings.windowTokens===1024?[{role:'system',content:'Original Understanding '+ 'u'.repeat(6000)},baseMessages[1]]:baseMessages;
  const result=await continuation({...input,baseMessages:original,request:{strategyChange:{method:'diagnosis',reason:'Reconsider the cause',experiment:'Inspect an independent fixture'}}});
  assert.equal(result.pause,true);assert.equal(calls.pressures.at(-1).reason,reason);assert.equal(calls.moves.length,0);
 }
});


test('Compact renewal uses observed original prompt plus conservative new handoff allowance, not byte proxy alone',async()=>{
 const {continuation,calls,input}=fixture({compactContext:true,basePromptUsage:()=>({promptTokens:3900,windowTokens:8192})});
 const base=[{role:'system',content:'Original compact instructions '+ 'x'.repeat(18500)},{role:'user',content:'Keep exact request'}];
 const result=await continuation({...input,baseMessages:base});
 assert.ok(result&&!result.pause,'measured original prompt leaves room for checkpoint handoff');
 assert.deepEqual(result.messages[1],base[1]);assert.match(result.messages[0].content,/receipt-1/);assert.match(result.messages[0].content,/receipt-2/);
 assert.equal(calls.moves.length,1);assert.equal(calls.backups,1);
});
test('Compact renewal with no valid measured original prompt retains conservative pressure guard',async()=>{
 const {continuation,calls,input}=fixture({compactContext:true,basePromptUsage:()=>({promptTokens:3900,windowTokens:16384})});
 const base=[{role:'system',content:'Original instructions '+ 'x'.repeat(24000)},{role:'user',content:'Keep exact request'}];
 const result=await continuation({...input,baseMessages:base});
 assert.equal(result.pause,true);assert.equal(calls.pressures[0].reason,'fresh_context_pressure');assert.equal(calls.moves.length,0);
});
