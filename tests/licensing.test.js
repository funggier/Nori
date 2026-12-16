import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('Nori root includes complete official Apache-2.0 terms and attribution',()=>{
 const license=read('LICENSE');
 assert.match(license,/Apache License\s+Version 2\.0, January 2004/);
 assert.match(license,/TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
 assert.match(license,/END OF TERMS AND CONDITIONS/);
 assert(license.length>10000,'Root license must contain full terms');
 const pkg=JSON.parse(read('package.json'));
 assert.equal(pkg.license,'Apache-2.0');
 assert.match(read('NOTICE'),/Copyright 2026 funggier/);
 assert.match(read('THIRD_PARTY_LICENSES.md'),/Apache-2\.0/);
});

test('Preserve MIT licenses and attribution for copied upstream modules',()=>{
 for(const name of ['LocalComputer','CreativeApps','OngoingUnderstanding']){
  const license=read(name==='OngoingUnderstanding'?'src/core/understanding/LICENSE':'Plugins/'+name+'/vendor/LICENSE');
  assert.match(license,/MIT License/);
  assert.match(license,/Copyright \(c\) 2026 funggier/);
  const manifest=JSON.parse(read('Plugins/'+name+'/plugin.json'));
  assert.equal(manifest.provenance?.license,'MIT',name+' must retain upstream provenance');
 }
});

test('Node.js and npm licensing are documented and packaged reproducibly',()=>{
 const nodeText=read('third_party/nodejs/LICENSE');
 assert(nodeText.length>100000,'Full Node.js runtime attribution required, not only a short summary');
 assert.match(nodeText,/Node\.js/);
 const inventory=read('docs/DEPENDENCY_LICENSES.md');
 assert.match(inventory,/Local Computer \(copied LConnect\)/);
 assert.match(inventory,/Creative Apps \(copied VGate\)/);
 assert.match(read('THIRD_PARTY_LICENSES.md'),/Runtime\/LICENSE-Node\.js\.txt/);
 const build=read('Build-Portable.ps1');
 for(const filename of ["'LICENSE'","'NOTICE'","'THIRD_PARTY_LICENSES.md'","'third_party'","'LICENSE-Node.js.txt'"]){
   assert(build.includes(filename),'Portable build must include '+filename);
 }
 assert.match(read('docs/LICENSING_TH.md'),/Apache/);
 assert.match(read('docs/DEPENDENCY_LICENSES.md'),/Web Access \(Nori dependencies\)/);
 assert.match(read('third_party/chromium/LICENSE'),/Redistribution and use in source and binary forms/);
 assert.match(read('third_party/chrome-for-testing/LICENSE'),/Apache License/);
 const plugin=JSON.parse(read('Plugins/WebAccess/plugin.json'));
 assert.equal(plugin.provenance.license,'Apache-2.0');
 assert.match(read('THIRD_PARTY_LICENSES.md'),/Chrome for Testing/);
});
