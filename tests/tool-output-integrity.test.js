import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {runProcess,formatRunResult} from '../Plugins/LocalComputer/vendor/modules/runtime.mjs';
import {registerShellTools} from '../Plugins/LocalComputer/vendor/modules/shell.mjs';
import {createToolResultCache} from '../src/core/tool-result-delivery.js';

const scope={groupId:'g',sessionId:'s',actionId:'a',accessRevision:1};
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');

test('Synchronous process tail reports exact observed and omitted output, preserves split UTF-8',async()=>{
 const payload='prefix|'+('ไทย🌤️'.repeat(120))+'|TAIL';
 const bytes=Buffer.from(payload);
 const script=`const b=Buffer.from(${JSON.stringify(bytes.toString('base64'))},'base64');process.stdout.write(b.subarray(0,9));setTimeout(()=>{process.stdout.write(b.subarray(9));process.stderr.write('e'.repeat(140));},30);`;
 const result=await runProcess(process.execPath,['-e',script],{maxOutputChars:64,timeoutSeconds:10});
 assert.equal(result.code,0);
 assert.equal(result.outputCapture.complete,true);
 assert.equal(result.outputCapture.stdout.observedBytes,bytes.length);
 assert.equal(result.outputCapture.stdout.observedCodeUnits,payload.length);
 assert.equal(result.outputCapture.stdout.truncated,true);
 assert.equal(result.outputCapture.stdout.omittedCodeUnits,payload.length-result.stdout.length);
 assert.equal(result.outputCapture.stderr.observedCodeUnits,140);
 assert.equal(result.outputCapture.stderr.omittedCodeUnits,76);
 assert.ok(result.stdout.endsWith('|TAIL'));
 assert.ok(!result.stdout.includes('\uFFFD'),'split UTF-8 must not add replacement chars');
 assert.match(formatRunResult(result),/output_capture:.*truncated=true/);
});

test('Shell tool distinguishes a successful process from incomplete tail evidence',async()=>{
 const methods=new Map();
 const config={shell:{enabled:true,defaultTimeoutSeconds:10,maxTimeoutSeconds:15,maxOutputChars:64}};
 registerShellTools({tool:(name,_description,_schema,handler)=>methods.set(name,handler)},config);
 const invoke=methods.get('command_run');
 const r=await invoke({program:process.execPath,args:['-e','process.stdout.write("X".repeat(220)+"END")']});
 assert.notEqual(r.isError,true);
 assert.equal(r.structuredContent.contract,'nori.shell-output.v1');
 assert.equal(r.structuredContent.exitCode,0);
 assert.equal(r.structuredContent.complete,true);
 assert.equal(r.structuredContent.stdout.truncated,true);
 assert.equal(r.structuredContent.stdout.observedCodeUnits,223);
 assert.match(r.content[0].text,/output_capture:.*truncated=true/);
 const ordinary=await invoke({program:process.execPath,args:['-e','process.stdout.write("OK")']});
 assert.notEqual(ordinary.isError,true);
 assert.equal(ordinary.structuredContent,undefined,'no extra prompt payload for ordinary complete results');
});

test('Large external pages use bounded escaped wire envelopes, exact reconstruction and fewer calls',()=>{
 const raw={content:[{type:'text',text:('abcภาษาไทย🌈"\\\n'.repeat(4200))}]};
 const cache=createToolResultCache();const envelope=cache.deliver(raw,scope);
 assert.equal(envelope.delivery.available,true);
 let offset=0,joined='',count=0;
 while(offset!==null){
  const p=cache.read(scope.groupId,scope.sessionId,scope.actionId,{offset,limit:24000,accessRevision:1});
  assert.ok(p.chunk.length<=24000);
  assert.ok(Buffer.byteLength(JSON.stringify({content:[{type:'text',text:JSON.stringify(p)}]}),'utf8')<=44000,'escaped MCP response must be bounded');
  assert.equal(p.offset,offset);joined+=p.chunk;offset=p.nextOffset;count++;
 }
 assert.deepEqual(JSON.parse(joined),raw);assert.equal(hash(joined),envelope.delivery.sha256);
 assert.ok(count<Math.ceil(joined.length/6000),'wide pages should require fewer calls');
 assert.throws(()=>cache.read('g','s','a',{offset:0,limit:24001,accessRevision:1}),e=>e.status===400);
});

test('Large incomplete shell output stays explicitly incomplete even after cache paging',()=>{
 const cache=createToolResultCache();const result={content:[{type:'text',text:'tail: '+ 'z'.repeat(70000)}],structuredContent:{contract:'nori.shell-output.v1',exitCode:0,complete:true,stdout:{truncated:true},stderr:{truncated:false}}};
 const delivered=cache.deliver(result,scope);
 assert.equal(delivered.delivery.available,true);
 assert.equal(delivered.delivery.sourceOutputComplete,false);
 assert.equal(delivered.delivery.sourceOutputTruncated,true);
 assert.match(delivered.delivery.notice,/discarded|truncated/i);
});


test('Timed out sync command has incomplete capture distinct from retained tail truncation',async()=>{
 const result=await runProcess(process.execPath,['-e','process.stdout.write("START");setTimeout(()=>{},10000)'],{maxOutputChars:64,timeoutSeconds:1});
 assert.equal(result.timedOut,true);assert.equal(result.outputCapture.complete,false);
 assert.equal(result.outputCapture.stdout.truncated,false);
 assert.match(formatRunResult(result),/output_capture: complete=false truncated=false/);
});
