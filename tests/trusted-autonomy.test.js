import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const restore=(key,previous)=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous};

test('trusted Agent opt-in applies to new Groups, persists, and respects explicit opt-outs',async()=>{
 const previous=process.env.NORI_TRUSTED_AGENT;
 process.env.NORI_TRUSTED_AGENT='1';
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-trusted-groups-'));
 try{
  // Dynamic import ensures this isolated test process reads the opt-in first.
  const {createStore}=await import('../src/core/storage.js');
  const store=createStore(path.join(folder,'Data'));
  const group=store.createGroup('Trusted Self Development');
  const initial=store.getPluginAccess(group.id);
  for(const plugin of ['LocalComputer','CreativeApps','WebAccess']){
   assert.equal(initial.enabled[plugin],true,plugin+' enabled');
   assert.equal(initial.permissions[plugin],'allow',plugin+' allows tool calls');
  }
  let state=store.setPluginMode(group.id,'LocalComputer','off',0);
  assert.equal(state.enabled.LocalComputer,false);
  state=store.setPluginMode(group.id,'CreativeApps','ask',1);
  assert.equal(state.permissions.CreativeApps,'ask');
  const reopened=createStore(path.join(folder,'Data')).getPluginAccess(group.id);
  assert.equal(reopened.enabled.LocalComputer,false,'explicit off wins over trusted defaults');
  assert.equal(reopened.permissions.CreativeApps,'ask','explicit ask wins over trusted defaults');
  assert.equal(reopened.enabled.WebAccess,true);
 }finally{restore('NORI_TRUSTED_AGENT',previous);fs.rmSync(folder,{recursive:true,force:true})}
});

test('full-machine access is enabled only with trusted mode or explicit host override',async(t)=>{
 if(process.platform!=='win32'){t.skip('Windows-specific LConnect execution');return}
 const previousTrusted=process.env.NORI_TRUSTED_AGENT;
 const previousFull=process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS;
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-trusted-host-'));
 const outside=path.join(folder,'outside.txt');
 fs.writeFileSync(outside,'NORI_HOST_SCOPE_TEST','utf8');
 const runtime=await import('../Plugins/LocalComputer/vendor/nori-client.mjs');
 const read=async()=>runtime.invokeLocalComputer('read_text_file',{path:outside},10000);
 try{
  process.env.NORI_TRUSTED_AGENT='1';
  delete process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS;
  const enabled=await read();
  assert.notEqual(enabled.isError,true,JSON.stringify(enabled).slice(0,600));
  assert.match(JSON.stringify(enabled),/NORI_HOST_SCOPE_TEST/);
  await runtime.closeLocalComputer();

  process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS='false';
  const denied=await read();
  assert.equal(denied.isError,true,'explicit off must override trusted mode');
  await runtime.closeLocalComputer();

  process.env.NORI_TRUSTED_AGENT='0';
  process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS='true';
  const standalone=await read();
  assert.notEqual(standalone.isError,true,'explicit on permits host access independently');
 }finally{
  await runtime.closeLocalComputer();
  restore('NORI_TRUSTED_AGENT',previousTrusted);
  restore('NORI_LOCAL_COMPUTER_FULL_ACCESS',previousFull);
  fs.rmSync(folder,{recursive:true,force:true});
 }
});
