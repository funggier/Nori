import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {registerFilesystemTools,invokeScopedFilesystemTool} from '../Plugins/LocalComputer/vendor/modules/filesystem.mjs';
import {runAgentTurn} from '../src/core/agent.js';

const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
function fixture(t){
  // Windows runners may expose TEMP through a junction or short-name alias.
  // Scoped read and effect readback intentionally require canonical target identity.
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'nori-range-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'code.js');
  const original='\ufeffstart\r\nalpha\r\nสวัสดี😀\r\nend';
  fs.writeFileSync(file,original);
  let read,schema;
  registerFilesystemTools({tool(name,description,definition,handler){
    if(name==='read_text_file'){read=handler;schema=definition;}
  }},{allowedDirectories:[root],fullMachineAccess:false});
  return {root,file,original,read,schema};
}
test('Read supports exact inclusive middle line range with raw CRLF, Unicode and file hash',async t=>{
  const f=fixture(t);
  assert.ok(f.schema.startLine&&f.schema.endLine,'range must be advertised by the actual tool schema');
  const result=await f.read({path:f.file,startLine:2,endLine:3});
  assert.equal(result.isError,undefined);
  const range=result.structuredContent;
  assert.equal(range.contract,'nori.file-range.v1');
  assert.equal(range.text,'alpha\r\nสวัสดี😀\r\n');
  assert.equal(result.content[0].text,range.text);
  assert.equal(range.requestedStartLine,2);
  assert.equal(range.requestedEndLine,3);
  assert.equal(range.returnedStartLine,2);
  assert.equal(range.returnedEndLine,3);
  assert.equal(range.totalLines,4);
  assert.equal(range.sha256,digest(Buffer.from(f.original)));
  assert.equal(range.truncated,false);
});
test('range caps output visibly and rejects invalid mode and beyond-file requests',async t=>{
  const f=fixture(t);
  const a=await f.read({path:f.file,startLine:2,endLine:3,max_chars:5});
  assert.equal(a.structuredContent.text,'alpha');
  assert.equal(a.structuredContent.truncated,true);
  assert.equal(a.structuredContent.lastLinePartial,true);
  assert.equal(a.structuredContent.sha256,digest(Buffer.from(f.original)));
  assert.equal((await f.read({path:f.file,startLine:3,endLine:2})).isError,true);
  assert.equal((await f.read({path:f.file,startLine:2,head:1,endLine:3})).isError,true);
  assert.equal((await f.read({path:f.file,startLine:10,endLine:12})).isError,true);
  assert.equal((await f.read({path:f.file,head:2})).content[0].text,'\ufeffstart\nalpha','legacy head contract remains unchanged');
});
test('range works through scoped read and does not permit outside-scope files',async t=>{
  const f=fixture(t);
  const r=await invokeScopedFilesystemTool('read_text_file',{path:f.file,startLine:2,endLine:2},f.root);
  assert.equal(r.isError,undefined,JSON.stringify({scope:f.root,file:f.file,native:fs.realpathSync.native(f.root),async:await fs.promises.realpath(f.root),error:r.content}));
  assert.equal(r.structuredContent.text,'alpha\r\n');
  const denied=await invokeScopedFilesystemTool('read_text_file',{path:path.join(path.dirname(f.root),'outside.txt'),startLine:1,endLine:1},f.root);
  assert.equal(denied.isError,true);
});
test('large text range reads mid-file, rejects invalid UTF-8 and keeps characters unmodified',async t=>{
  const f=fixture(t);
  const lines=Array.from({length:15000},(_,i)=>'line-'+(i+1)+'\r\n').join('');
  fs.writeFileSync(f.file,lines);
  const r=await f.read({path:f.file,startLine:12000,endLine:12001});
  assert.equal(r.structuredContent.text,'line-12000\r\nline-12001\r\n');
  assert.equal(r.structuredContent.sha256,digest(Buffer.from(lines)));
  fs.writeFileSync(f.file,Buffer.from([255,10,65]));
  assert.equal((await f.read({path:f.file,startLine:1,endLine:1})).isError,true);
});
test('model receives structured range evidence while full file is not published',async t=>{
  const f=fixture(t);
  const name='read_text_file',args={path:f.file,startLine:2,endLine:2};
  const plugin={id:'LocalComputer',capabilities:{tools:true,skill:true}};
  const call=(name,arguments_)=>({role:'assistant',tool_calls:[{function:{name,arguments:arguments_}}]});
  const broker={tools:async()=>[{name,description:'Read a range',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'read-only'}}],
    prepare:async()=>({toolName:name,arguments:args,risk:'read-only',ticketId:'t'}),
    execute:async()=>{const result=await f.read(args);return {result,success:!result.isError,actionId:'a',toolName:name}}};
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool');
    if(!results.length)return call('nori_find_tools',{pluginId:'LocalComputer',query:name});
    if(results.length===1)return call('nori_use_tool',{pluginId:'LocalComputer',name,arguments:args});
    const reply=JSON.parse(results.at(-1).content);
    assert.equal(reply.outputFormat,'file_range');
    assert.equal(reply.output.text,'alpha\r\n');
    assert.equal(reply.output.sha256,digest(Buffer.from(f.original)));
    return {role:'assistant',content:'done',tool_calls:[]};
  }};
  await runAgentTurn({broker,modelBackend,groupId:'g',messages:[],registry:{discover:()=>[plugin],readSkill:()=>({content:'help'})}});
});

test('escaped large file text preserves valid bounded model JSON and actual outcome',async()=>{
  const name='read_text_file',args={path:'fixture.txt'};
  const plugin={id:'LocalComputer',capabilities:{tools:true,skill:true}};
  const payload=String.fromCharCode(34,92,10,0).repeat(4000);
  const call=(name,arguments_)=>({role:'assistant',tool_calls:[{function:{name,arguments:arguments_}}]});
  const broker={tools:async()=>[{name,description:'Read a file',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'read-only'}}],
    prepare:async()=>({toolName:name,arguments:args,risk:'read-only',ticketId:'t'}),
    execute:async()=>({result:{content:[{type:'text',text:payload}]},success:true,actionId:'large-file-action',toolName:name})};
  let checked=false;
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool');
    if(!results.length)return call('nori_find_tools',{pluginId:'LocalComputer',query:name});
    if(results.length===1)return call('nori_use_tool',{pluginId:'LocalComputer',name,arguments:args});
    const raw=results.at(-1).content;
    assert.ok(raw.length<=15000);
    const receipt=JSON.parse(raw);
    assert.equal(receipt.actionId,'large-file-action');
    assert.equal(receipt.status,'success');
    assert.equal(receipt.outcome.effectState,'none');
    assert.equal(receipt.outputFormat,'file_text');
    assert.equal(receipt.outputTruncated,true);
    assert.ok(receipt.output.length>0&&payload.startsWith(receipt.output));
    checked=true;
    return {role:'assistant',content:'done',tool_calls:[]};
  }};
  await runAgentTurn({broker,modelBackend,groupId:'g',messages:[],registry:{discover:()=>[plugin],readSkill:()=>({content:'help'})}});
  assert.equal(checked,true);
});
