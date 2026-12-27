import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import * as aliasModule from '../Plugins/WebAccess/vendor/browser-profile-alias.mjs';
const {createProfileAliasManager,releaseStaleProfileAlias}=aliasModule;
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-alias-test-'));
const fixture=()=>{const dataDir=tmp(),mapping=new Map(),occupied=new Set(['Z:']);const ops={list:()=>new Map(mapping),occupied:d=>occupied.has(d)||mapping.has(d),map:(d,t)=>{assert.ok(!occupied.has(d)&&!mapping.has(d));mapping.set(d,t)},unmap:d=>mapping.delete(d),alive:()=>false,consumers:()=>false};return{dataDir,mapping,occupied,ops,clean:()=>fs.rmSync(dataDir,{recursive:true,force:true})}};
test('short alias preflight is read-only, reserves a free drive on use, and removes only its exact owned mapping',{skip:process.platform!=='win32'},()=>{
 const f=fixture();try{const a=createProfileAliasManager({dataDir:f.dataDir,ops:f.ops});assert.equal(a.inspect().ready,true);assert.equal(f.mapping.size,0);assert.equal(fs.existsSync(path.join(f.dataDir,'Runtime')),false);const root=a.acquire();assert.equal(root,'Y:\\');assert.equal(f.mapping.get('Y:'),f.dataDir);assert.equal(a.acquire(),root);assert.equal(a.inspect().inUse,true);f.mapping.set('X:','T:\\other');a.release();assert.deepEqual([...f.mapping],[['X:','T:\\other']]);assert.equal(fs.existsSync(path.join(f.dataDir,'Runtime','browser-profile-drive.json')),false)}finally{f.clean()}
});
test('foreign replacement is preserved and stale recovery refuses live owner or consumers',{skip:process.platform!=='win32'},()=>{
 const f=fixture();try{let a=createProfileAliasManager({dataDir:f.dataDir,ops:f.ops});a.acquire();f.mapping.set('Y:','T:\\foreign');a.release();assert.equal(f.mapping.get('Y:'),'T:\\foreign');f.mapping.delete('Y:');
 a=createProfileAliasManager({dataDir:f.dataDir,ops:f.ops});a.acquire();assert.throws(()=>releaseStaleProfileAlias({dataDir:f.dataDir,ops:{...f.ops,alive:()=>true}}),/live|owner/i);assert.throws(()=>releaseStaleProfileAlias({dataDir:f.dataDir,ops:{...f.ops,consumers:()=>true}}),/consumer|browser/i);assert.equal(f.mapping.get('Y:'),f.dataDir);releaseStaleProfileAlias({dataDir:f.dataDir,ops:f.ops});assert.equal(f.mapping.size,0)
 }finally{f.clean()}
});
test('fully occupied drive set cannot map or create a record',{skip:process.platform!=='win32'},()=>{const f=fixture();try{const a=createProfileAliasManager({dataDir:f.dataDir,ops:{...f.ops,occupied:()=>true}});assert.equal(a.inspect().ready,false);assert.throws(()=>a.acquire(),/free.*drive/i);assert.equal(f.mapping.size,0);assert.equal(fs.existsSync(path.join(f.dataDir,'Runtime')),false)}finally{f.clean()}});
