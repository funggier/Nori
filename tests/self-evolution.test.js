import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {prepareWorkspace,inspectWorkspace,verifyWorkspace} from '../scripts/self-evolution.mjs';

test('Self-Evolution development copy is isolated, contains no Data/Config secrets, and supports offline verification',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-self-evo-test-'));
 const write=(relative,content)=>{
  const file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,content,'utf8');
 };
 try{
  write('package.json',JSON.stringify({version:'9.9.9',type:'module'}));
  write('src/server.js','export const answer = 42;\n');
  write('tests/fixture.test.js',"import test from 'node:test'; import assert from 'node:assert/strict'; test('fixture works',()=>assert.equal(2+2,4));\n");
  write('Config/Local.example.cmd','rem default only');
  write('Config/Local.cmd','set SECRET_KEY=SHOULD_NOT_COPY');
  write('Data/SessionGroups/secrets.txt','DO_NOT_COPY_USER_DATA');
  write('Plugins/LocalComputer/vendor/local-secrets/my.key','DO_NOT_COPY_PRIVATE_KEY');
  write('Plugins/LocalComputer/vendor/Data/credentials.json','DO_NOT_COPY_NESTED_DATA');
  write('Plugins/LocalComputer/vendor/module.js','export const copy = true;');
  write('Plugins/LocalComputer/vendor/node_modules/dependency/dist/main.js','export const required = true;');
  write('docs/ROADMAP_TH.md','Initial docs');
  write('.git/config','sensitive Git remote credential');
  write('Development/SelfEvolution/old-workspace/private.txt','DO_NOT_RECURSE');
  const expected=prepareWorkspace({sourceRoot:root,name:'workspace-01'});
  const copy=expected.workspace;
  assert.equal(expected.manifest.sourceVersion,'9.9.9');
  assert.equal(expected.manifest.liveDeployment,false);
  assert.equal(fs.readFileSync(path.join(copy,'src','server.js'),'utf8'),'export const answer = 42;\n');
  assert.equal(fs.existsSync(path.join(copy,'Data','SessionGroups')),false);
  assert.equal(fs.existsSync(path.join(copy,'Config','Local.cmd')),false);
  assert.equal(fs.existsSync(path.join(copy,'Plugins','LocalComputer','vendor','local-secrets')),false);
  assert.equal(fs.existsSync(path.join(copy,'Plugins','LocalComputer','vendor','Data')),false);
  assert.equal(fs.existsSync(path.join(copy,'Plugins','LocalComputer','vendor','node_modules','dependency','dist','main.js')),true,'vendored MCP dist is executable code, not build junk');
  assert.equal(fs.existsSync(path.join(copy,'.git')),false);
  assert.equal(fs.existsSync(path.join(copy,'Development')),false);
  assert.throws(()=>prepareWorkspace({sourceRoot:root,name:'../oops'}),/Workspace ID/);
  assert.throws(()=>prepareWorkspace({sourceRoot:root,name:'workspace-01'}),/EEXIST/);
  const result=verifyWorkspace({sourceRoot:root,name:'workspace-01',testFiles:['tests/fixture.test.js']});
  assert.equal(result.success,true,result.stderr);
  assert.equal(result.checks[1].exitCode,0);
  assert.equal(inspectWorkspace({sourceRoot:root,name:'workspace-01'}).verification.success,true);
  fs.writeFileSync(path.join(copy,'src','server.js'),'export const answer = 7;');
  assert.equal(fs.readFileSync(path.join(root,'src','server.js'),'utf8'),'export const answer = 42;\n',
   'changing a candidate must not mutate live source');
  assert.throws(()=>verifyWorkspace({sourceRoot:root,name:'workspace-01',
    testFiles:['../Data/private.test.js']}),/Invalid or missing test/);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
