import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {canonicalScopeRoot,withinScope} from '../Plugins/LocalComputer/vendor/modules/scoped-filesystem.mjs';

test('Windows extended-length paths compare against canonical drive paths',async t=>{
  if(process.platform!=='win32'){t.skip('Windows path semantics');return;}
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nori-scope-prefix-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const real=await fs.realpath(root);
  const canonical=await canonicalScopeRoot(real);
  assert.equal(withinScope(real,canonical),true);
  assert.equal(withinScope(path.join(canonical,'child.txt'),canonical),true);
  const extended=canonical.startsWith('\\\\?\\')?canonical:'\\\\?\\'+canonical;
  assert.equal(withinScope(path.join(extended,'child.txt'),canonical),true);
  assert.equal(withinScope(path.win32.join(path.parse(canonical).root,'outside.txt'),canonical),false);
});
