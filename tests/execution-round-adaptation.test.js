import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoreContinuation} from '../src/core/understanding/continuation.js';
import {createContextTelemetry} from '../src/core/context-telemetry.js';

function fixture({windowTokens=8192}={}){
 const trace=[{actionId:'receipt-1',status:'success',readOnly:true},{actionId:'receipt-2',status:'success',readOnly:true}];
 const receipts=trace.map(x=>({externalActionId:x.actionId,toolName:'inspect',readOnly:true}));
 const calls={moves:[],pressures:[],backups:0};
 const memory={
  async checkpointActiveWork(gid,turnId,{handoff}){return {historyRevision:1,historyHash:'verified',handoff};},
  async readWork(){return {hash:'verified',source_refs:['analysis:turn']};},
  async backup(){calls.backups++;}
 };
 const record={sessionId:'session',analysis:{goal:'Inspect the project'}};
 const continuation=createCoreContinuation({
  store:{autoRolloverSettings:()=>({enabled:true,thresholdPercent:85}),getWorkspace:()=>({revision:1}),getPluginAccess:()=>({revision:1})},
  memory,life:{view:()=>({current:record}),rolloverEvidence:()=>receipts},
  modelBackend:{activeContextWindow:async()=>windowTokens},gid:'group',turnId:'turn',model:'fixture',
  signal:new AbortController().signal,currentSession:()=> 'session',canMove:()=>true,
  onMove:data=>calls.moves.push(data),onPressure:data=>calls.pressures.push(data)
 });
 const recentResults=trace.map((x,i)=>({actionId:x.actionId,toolName:'inspect',excerpt:'detail-'+i+' '+('x'.repeat(1050))}));
 const input={usage:{promptTokens:windowTokens-200,completionTokens:100},trace,recentResults,roundsCompleted:1,
  requested:true,request:{progress:'Verified inspection',nextStep:'Inspect remaining files'},tools:[{function:{name:'inspect',description:'Read files'}}]};
 return {continuation,calls,input,trace};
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
