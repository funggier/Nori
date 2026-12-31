import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
test('ProviderImages metadata is copied and required in both Portable build paths',()=>{
 const plugin=JSON.parse(read('Plugins/ProviderImages/plugin.json'));
 assert.equal(plugin.id,'ProviderImages');assert.equal(plugin.capabilities.tools,true);
 const base=read('scripts/Build-Portable-From-Base.ps1'),full=read('Build-Portable.ps1');
 assert.match(base,/foreach\(\$name in @\([^\r\n]*'ProviderImages'/,'Overlay must copy new ProviderImages even from older base');
 for(const script of [base,full]){
  for(const entry of ['Plugins\\ProviderImages\\plugin.json','Plugins\\ProviderImages\\skill.md','src\\core\\provider-images.js','tests\\provider-image-http.test.js'])assert.ok(script.includes(entry),'Missing required Portable entry: '+entry);
  assert.match(script,/provider-images\.test\.js.*provider-image-http\.test\.js/,'Packaged source must exercise provider image transport and exact file lifecycle');
 }
 assert.ok(base.includes('Plugins/ProviderImages/plugin.json'));assert.ok(base.includes('Plugins/ProviderImages/skill.md'));
});
