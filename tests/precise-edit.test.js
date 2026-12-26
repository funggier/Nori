import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {registerFilesystemTools} from '../Plugins/LocalComputer/vendor/modules/filesystem.mjs';
import {runAgentTurn} from '../src/core/agent.js';

function fixture(t){
  const dir=fs.mkdtempSync(path.resolve('.edit-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'example.js');
  const original='\ufeff// \u0e01\r\nfoo\r\nfoo\r\n';
  fs.writeFileSync(file,original);
  let edit;
  registerFilesystemTools({tool(name,description,schema,handler){
    if(name==='edit_file')edit=handler;
  }},{allowedDirectories:[dir],fullMachineAccess:false});
  const invoke=(edits,extra)=>edit({path:file,edits,...extra});
  return {file,original,invoke,read:()=>fs.readFileSync(file,'utf8'),
    run:async(...args)=>JSON.parse((await invoke(...args)).content[0].text)};
}
const change={oldText:'foo',newText:'bar'};
test('edit preview selects the second occurrence and verifies exact UTF-8 bytes',async t=>{
  const {run,read,original}=fixture(t);
  const edits=[{...change,occurrence:2}];
  const preview=await run(edits,{dryRun:true});
  assert.equal(preview.status,'preview');
  assert.equal(preview.changes[0].line,3);
  assert.equal(read(),original);
  const result=await run(edits,{expectedSha256:preview.beforeSha256});
  assert.equal(result.status,'applied');
  assert.equal(result.observedSha256,preview.targetSha256);
  assert.equal(read(),'\ufeff// \u0e01\r\nfoo\r\nbar\r\n');
});
test('failed batch and stale preview leave all edits untouched',async t=>{
  const {file,run,read,original}=fixture(t);
  const edits=[{...change,occurrence:1}];
  assert.equal((await run([...edits,{...change,occurrence:3}])).code,'MATCH_NOT_FOUND');
  assert.equal(read(),original);
  const preview=await run(edits,{dryRun:true});
  fs.appendFileSync(file,'other');
  assert.equal((await run(edits,{expectedSha256:preview.beforeSha256})).code,'STALE_FILE');
  assert.equal(read(),original+'other');
});
test('invalid UTF-8 bytes are preserved',async t=>{
  const {file,run}=fixture(t);
  const data=Buffer.from([255,102,111,111]);
  fs.writeFileSync(file,data);
  assert.equal((await run([change])).code,'INVALID_TEXT');
  assert.deepEqual(fs.readFileSync(file),data);
});
test('ambiguous edit reaches model as rejected and journal settles blocked',async t=>{
  const {invoke,file,read,original}=fixture(t);
  const states=[];
  const plugin={id:'LocalComputer',capabilities:{tools:true,skill:true}};
  const name='edit_file',args={path:file,edits:[change]};
  const call=(name,args)=>({role:'assistant',tool_calls:[{function:{name,arguments:args}}]});
  const broker={tools:async()=>[{name,description:'Edit',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'local-mutation'}}],
    prepare:async()=>({toolName:name,arguments:args,risk:'local-mutation',ticketId:'t'}),
    execute:async()=>{const result=await invoke(args.edits);return {result,success:!result.isError,actionId:'a',toolName:name}}};
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool');
    if(!results.length)return call('nori_find_tools',{pluginId:plugin.id,query:name});
    if(results.length===1)return call('nori_use_tool',{pluginId:plugin.id,name,arguments:args});
    const reply=JSON.parse(results.at(-1).content);
    assert.equal(reply.operation,'rejected');
    assert.equal(reply.output.code,'AMBIGUOUS_MATCH');
    assert.equal(reply.output.writeAttempted,false);
    return {role:'assistant',content:'done',tool_calls:[]};
  }};
  await runAgentTurn({broker,modelBackend,groupId:'g',messages:[],registry:{discover:()=>[plugin],readSkill:()=>({content:'help'})},
    toolJournal:{beforeAction:async()=>({id:'j'}),actionState:async(id,state)=>states.push(state)}});
  assert.deepEqual(states,['dispatching','blocked']);
  assert.equal(read(),original);
});
test('process launch reports running and status lookup distinguishes a nonzero exit',async()=>{
  const plugin={id:'LocalComputer',capabilities:{tools:true,skill:true}};
  const session_id='proc-100-1';
  const names=['start_process','session_status'];
  const call=(name,args)=>({role:'assistant',tool_calls:[{function:{name,arguments:args}}]});
  const broker={tools:async()=>names.map(name=>({name,description:name,inputSchema:{type:'object'},metadata:{family:'system',safety:name==='session_status'?'read-only':'local-mutation'}})),
    prepare:async(_,name,args)=>({toolName:name,arguments:args,risk:name==='session_status'?'read-only':'local-mutation',ticketId:name}),
    execute:async(_,name)=>({success:true,actionId:name,toolName:name,result:{structuredContent:name==='start_process'
      ?{session_id,running:true}:{session_id,running:false,completed:true,exit_code:1}}})};
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool');
    if(!results.length)return call('nori_find_tools',{pluginId:plugin.id,query:''});
    if(results.length===1)return call('nori_use_tool',{name:names[0],arguments:{program:'fixture'}});
    const reply=JSON.parse(results.at(-1).content);
    assert.equal(reply.sessionId,session_id);
    if(results.length===2){
      assert.equal(reply.operation,'running');
      assert.equal(reply.observeWith,names[1]);
      return call('nori_use_tool',{name:reply.observeWith,arguments:{session_id}});
    }
    assert.equal(reply.operation,'completed');
    assert.equal(reply.exitCode,1);
    return {role:'assistant',content:'done',tool_calls:[]};
  }};
  const result=await runAgentTurn({broker,modelBackend,groupId:'g',messages:[],registry:{discover:()=>[plugin],readSkill:()=>({content:'help'})}});
  assert.equal(result.content,'done');
});
