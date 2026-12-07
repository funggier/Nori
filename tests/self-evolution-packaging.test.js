import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const file=name=>fs.readFileSync(path.join(root,name),'utf8');

test('SelfEvolution plugin and scripts are included by both portable build paths',()=>{
 const plugin=JSON.parse(file('Plugins/SelfEvolution/plugin.json'));
 assert.equal(plugin.id,'SelfEvolution');
 assert.equal(plugin.capabilities.skill,true);
 assert.equal(plugin.capabilities.tools,false);
 assert.match(file('Plugins/SelfEvolution/skill.md'),/isolated/i);
 assert.match(file('scripts/self-evolution.mjs'),/sourceItems/);
 assert.match(file('scripts/self-evolution-supervisor.mjs'),/switchTo/);
 const original=file('Build-Portable.ps1');
 assert.match(original,/\$items\s*=\s*@\([^\n]*'Plugins'/);
 const overlay=file('scripts/Build-Portable-From-Base.ps1');
 for(const item of [
  'Plugins\\SelfEvolution','Plugins/SelfEvolution/plugin.json',
  'scripts/self-evolution.mjs','scripts/self-evolution-supervisor.mjs',
  'scripts/self-evolution-manager.mjs','scripts/self-evolution-backup.mjs',
  'src/core/upgrade-quiesce.js','src/core/upgrade-ipc.js',
  'tests/upgrade-quiesce.test.js','tests/upgrade-ipc.test.js','tests/self-evolution-real-core.test.js',
  'docs/SELF_EVOLUTION_SUPERVISOR_TH.md']){
  assert.ok(overlay.includes(item),'Missing portable overlay entry: '+item);
 }
 for(const privateName of ['Backups','Manager','Development']){
  assert.ok(overlay.includes("'"+privateName+"'"),'Overlay builder must exclude private state: '+privateName);
  assert.ok(file('.gitignore').includes(privateName+'/'),'Git must ignore private runtime state: '+privateName);
 }
 assert.match(overlay,/Staged package contains private Self-Evolution state/);
});
