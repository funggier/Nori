import test from 'node:test';
import assert from 'node:assert/strict';
import {openDocument,readDocumentRange,findDocumentText,planDocumentEdit} from '../Plugins/LocalComputer/vendor/modules/document-engine.mjs';
const p=(line,column)=>({line,column});
const range=(sl,sc,el,ec)=>({start:p(sl,sc),end:p(el,ec)});
test('document metadata and targeted ranges preserve BOM CRLF and Unicode editor coordinates',()=>{
const d=openDocument(Buffer.from('\ufeffclass A {\r\n  string ชื่อ = "🍃";\r\n}\r\n'));
assert.equal(d.meta.encoding,'utf8-bom');assert.equal(d.meta.eol,'CRLF');assert.equal(d.meta.lineCount,4);
const result=readDocumentRange(d,{start:p(2,1),end:p(3,1),maxChars:100});
assert.equal(result.text,'  string ชื่อ = "🍃";\n');assert.equal(result.revision,d.meta.revision);
const hit=findDocumentText(d,{query:'🍃'}).matches[0];assert.equal(hit.range.end.column-hit.range.start.column,2);
const plan=planDocumentEdit(d,{expectedSha256:d.meta.revision,edits:[{range:hit.range,text:'🌿'},{range:range(3,1,3,1),text:'  // comment\n'}]});
assert.equal(plan.target.toString(),'\ufeffclass A {\r\n  string ชื่อ = "🌿";\r\n  // comment\r\n}\r\n');
assert.equal(plan.beforeSha256,d.meta.revision);assert.equal(plan.edits.length,2);
});
test('stale, overlapping and surrogate-splitting edits fail before producing target bytes',()=>{
 const d=openDocument(Buffer.from('a🍃z\nnext\n'));
 assert.throws(()=>planDocumentEdit(d,{expectedSha256:'0'.repeat(64),edits:[]}),e=>e.code==='STALE_FILE');
 assert.throws(()=>planDocumentEdit(d,{expectedSha256:d.meta.revision,edits:[{range:range(1,3,1,4),text:'x'}]}),e=>e.code==='INVALID_POSITION');
 assert.throws(()=>planDocumentEdit(d,{expectedSha256:d.meta.revision,edits:[{range:range(1,1,1,4),text:'x'},{range:range(1,2,1,5),text:'z'}]}),e=>e.code==='OVERLAPPING_EDITS');
 assert.throws(()=>openDocument(Buffer.from([255,0,1])),e=>e.code==='INVALID_TEXT');
});
test('large lines are paged with valid editor coordinates, exact find can page independently',()=>{
 const d=openDocument(Buffer.from('A'.repeat(100)+'🍃'+'B'.repeat(100)+'\nrepeat repeat'));
 const read=readDocumentRange(d,{start:p(1,1),end:p(2,14),maxChars:101});
 assert.equal(read.text.length,100);assert.equal(read.truncated,true);assert.deepEqual(read.nextStart,p(1,101));
 const next=readDocumentRange(d,{start:read.nextStart,end:p(2,14),maxChars:500});
 assert.equal(next.text.slice(0,2),'🍃');assert.equal(next.truncated,false);
 assert.equal(findDocumentText(d,{query:'repeat',limit:1}).matches.length,1);
 const all=findDocumentText(d,{query:'repeat'});assert.deepEqual(all.matches.map(m=>m.range.start.column),[1,8]);
});
test('mixed line endings stay unchanged except for explicitly inserted multiline text',()=>{
 const d=openDocument(Buffer.from('a\r\nb\nc\rd'));
 assert.equal(d.meta.eol,'mixed');
 const out=planDocumentEdit(d,{expectedSha256:d.meta.revision,edits:[{range:range(2,1,2,2),text:'B\nB'}]});
 assert.equal(out.target.toString(),'a\r\nB\r\nB\nc\rd');
});

test('range replacement reaches identical bytes without echoing a large old anchor in arguments',()=>{
 const oldBlock='    // old implementation\n'.repeat(200),source='class X {\n'+oldBlock+'}\n',d=openDocument(Buffer.from(source));
 const newText='    // new implementation\n';
 const expected=Buffer.from(source.replace(oldBlock,newText));
 const legacy={path:'X.cs',edits:[{oldText:oldBlock,newText}],expectedSha256:d.meta.revision};
 const modern={path:'X.cs',edits:[{range:range(2,1,202,1),text:newText}],expectedSha256:d.meta.revision};
 const plan=planDocumentEdit(d,modern);assert.deepEqual(plan.target,expected);
 const before=Buffer.byteLength(JSON.stringify(legacy)),after=Buffer.byteLength(JSON.stringify(modern));assert.ok(after<before/10);
 console.log('DOCUMENT_ARGUMENT_BYTES',before,after);
});