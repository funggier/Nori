import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {runDocumentTool} from '../Plugins/LocalComputer/vendor/modules/document-tools.mjs';
const range=(sl,sc,el,ec)=>({start:{line:sl,column:sc},end:{line:el,column:ec}});
test('document tools read only requested ranges, edit atomically and reject stale revision',async()=>{
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-doc-'));try{
const file=path.join(dir,'test.cs');await fs.writeFile(file,'a\r\nภาษาไทย 🍃\r\nb\r\n');
const options={resolveExisting:async p=>({real:await fs.realpath(p)})};
const call=async(name,args={})=>{let x=await runDocumentTool('document_'+name,{path:file,...args},options);return{...JSON.parse(x.content[0].text),isError:x.isError===true};};
const meta=await call('inspect');assert.equal(meta.lineCount,4);assert.equal(meta.eol,'CRLF');assert.equal(meta.text,undefined);
const read=await call('read_range',{start:{line:2,column:1},end:{line:3,column:1}});assert.equal(read.text,'ภาษาไทย 🍃\n');assert.equal(read.revision,meta.revision);
const found=await call('find',{query:'🍃'});const edits=[{range:found.matches[0].range,text:'🌿'},{range:range(3,1,3,2),text:'done'}];
const preview=await call('apply_edits',{expectedSha256:meta.revision,edits,dryRun:true});
assert.equal(preview.status,'preview');assert.equal(preview.writeAttempted,false);
assert.match(await fs.readFile(file,'utf8'),/🍃/);
const applied=await call('apply_edits',{expectedSha256:meta.revision,expectedTargetSha256:preview.targetSha256,edits});
assert.equal(applied.status,'applied');assert.equal(applied.observedSha256,preview.targetSha256);
assert.equal(await fs.readFile(file,'utf8'),'a\r\nภาษาไทย 🌿\r\ndone\r\n');
const stale=await call('apply_edits',{expectedSha256:meta.revision,edits});
assert.equal(stale.isError,true);assert.equal(stale.code,'STALE_FILE');assert.equal(stale.writeAttempted,false);
assert.deepEqual(await fs.readdir(dir),['test.cs']);
}finally{await fs.rm(dir,{force:true,recursive:true})}
});
test('path policy and binary guard reject without mutation',async()=>{
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nori-doc-'));try{
const file=path.join(dir,'binary');await fs.writeFile(file,Buffer.from([1,2,0,255]));
const deny=await runDocumentTool('document_inspect',{path:file},{resolveExisting:async()=>{throw Error('Access denied - path outside allowed directories')}});
assert.equal(deny.isError,true);
const read=await runDocumentTool('document_inspect',{path:file},{resolveExisting:async p=>({real:p})});
assert.equal(read.isError,true);assert.equal(JSON.parse(read.content[0].text).code,'INVALID_TEXT');
}finally{await fs.rm(dir,{force:true,recursive:true})}
});

import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {inspectToolOutcome} from '../src/core/tool-outcome.js';
test('actual Nori broker keeps one file tool family with document modes and verified effect receipt',async t=>{
 const base=path.join(process.cwd(),'dist');await fs.mkdir(base,{recursive:true});
 const dir=await fs.mkdtemp(path.join(base,'document-broker-')),store=createStore(path.join(dir,'Data'));
 const group=store.createGroup('Document fixture'),sid=store.createSession(group.id,'Work').id;
 const file=path.join(dir,'Source.cs');await fs.writeFile(file,'// a\r\npublic class Old {}\r\n');
 store.setPluginAccess(group.id,'LocalComputer',true,0);store.setPluginPermission(group.id,'LocalComputer','ask',1,true);
 const broker=createToolBroker({pluginDir:path.resolve('Plugins'),store});
 t.after(async()=>{await broker.close();await fs.rm(dir,{force:true,recursive:true,maxRetries:6,retryDelay:50});});
 const catalog=await broker.tools(group.id,'');
 assert.ok(catalog.some(x=>x.name==='edit_file'));assert.ok(catalog.some(x=>x.name==='read_text_file'));assert.ok(!catalog.some(x=>x.name.startsWith('document_')));
 const readMeta=catalog.find(x=>x.name==='read_text_file');assert.ok(readMeta.inputSchema.properties.mode);
 const prepare=(name,args)=>broker.prepare(group.id,name,{path:file,...args},{sessionId:sid});
 const read=await prepare('read_text_file',{mode:'find',query:'Old'});assert.equal(read.risk,'read-only');
 await assert.rejects(()=>broker.execute(group.id,read.ticketId,false),e=>e.status===403);
 const found=await broker.execute(group.id,read.ticketId,true);assert.equal(found.success,true,JSON.stringify(found));
 const record=JSON.parse(found.result.content[0].text);assert.equal(record.matches.length,1);
 const apply=await prepare('edit_file',{expectedSha256:record.revision,edits:[{range:record.matches[0].range,text:'New'}]});
 assert.notEqual(apply.risk,'read-only');const executed=await broker.execute(group.id,apply.ticketId,true);
 assert.equal(executed.success,true,JSON.stringify(executed));assert.match(await fs.readFile(file,'utf8'),/class New/);
 const outcome=inspectToolOutcome({pluginId:'LocalComputer',toolName:'edit_file',execution:executed}).outcome;
 assert.equal(outcome.effectState,'applied');assert.equal(outcome.verification.matchesTarget,true);
 await assert.rejects(()=>broker.execute(group.id,apply.ticketId,true),e=>e.status===404);
 const newFile=path.join(dir,'new','nested','New.cs');
 const write=await broker.prepare(group.id,'write_file',{path:newFile,content:'\ufeff// ไทย 🍃\r\n'},{sessionId:sid});
 const written=await broker.execute(group.id,write.ticketId,true);
 assert.equal(written.success,true,JSON.stringify(written));assert.equal(await fs.readFile(newFile,'utf8'),'\ufeff// ไทย 🍃\r\n');
 assert.equal(written.result.structuredContent.contract,'nori.document-write.v1');assert.equal(written.result.structuredContent.matchesTarget,true);assert.equal(inspectToolOutcome({pluginId:'LocalComputer',toolName:'write_file',execution:written}).outcome.effectState,'applied');
 const lookup=await broker.prepare(group.id,'read_text_file',{path:newFile,mode:'inspect'},{sessionId:sid});
 const meta=JSON.parse((await broker.execute(group.id,lookup.ticketId,true)).result.content[0].text);assert.equal(meta.encoding,'utf8-bom');assert.equal(meta.revision,written.result.structuredContent.observedSha256);
});