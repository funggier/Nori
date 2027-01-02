import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createAliasManager} from '../src/core/voice-input/localpython-host/drive-alias.mjs';
test('LocalPython does not reuse an unmapped drive still referenced by another live model', {skip:process.platform!=='win32'},()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-alias-live-consumer-')),mapped=new Map(),attempts=[];
 const ops={list:()=>new Map(mapped),occupied:()=>false,alive:()=>false,consumers:d=>d==='Z:',map:(d,t)=>{attempts.push(d);mapped.set(d,t);},unmap:d=>mapped.delete(d)};
 try{const a=createAliasManager({dataDir:root,ops});assert.equal(a.acquire(),'Y:\\');assert.deepEqual(attempts,['Y:']);assert.equal(a.release(),true);assert.equal(mapped.size,0);}finally{fs.rmSync(root,{recursive:true,force:true});}
});