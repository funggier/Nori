import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs';import os from 'node:os';
import {createWebBrowser} from '../Plugins/WebAccess/vendor/browser.mjs';
import {resolveGroupBrowserProfile,inspectGroupBrowserProfile,inspectBrowserProfileAccess} from '../Plugins/WebAccess/vendor/browser-profile.mjs';
const p=path.win32,g='c5e2f56a-36b1-41a8-bb16-70c92851533b';
const resolve=(dataDir,extra={})=>resolveGroupBrowserProfile({dataDir,groupId:g,engine:'chromium',platform:'win32',nativeMode:true,exists:()=>false,...extra});
test('new Chromium profiles use a compact Group-owned relocatable path',()=>{
 const base='T:\\Space\\Projects\\ProjectsAI\\Nori\\dist\\Portable Acceptance 5020e379ba04458f97e33bdd6035a9c3\\Moved Nori With Spaces\\Data';
 const result=resolve(base);
 assert.equal(result,p.join(base,'SessionGroups',g,'B','c'));
 assert.ok(result.length<=185);assert.ok(!result.includes('WebAccess\\BrowserProfile'));
 assert.notEqual(result,resolve(base,{groupId:'other-group'}));
});
test('existing profile path is never silently changed or merged',()=>{
 const base='T:\\Nori\\Data',legacy=p.join(base,'SessionGroups',g,'WebAccess','BrowserProfile','chromium');
 assert.equal(resolve(base,{exists:q=>q===legacy}),legacy);
 assert.throws(()=>resolve(base,{exists:()=>true}),/both.*profile/i);
});
test('native mode rejects a too-long Windows profile before Chrome opens, and never relocates old profile data',()=>{
 const deep='T:\\'+('a'.repeat(165))+'\\Data';
 assert.throws(()=>resolve(deep),/profile path.*long/i);
 const base='T:\\'+('b'.repeat(100))+'\\Data',legacy=p.join(base,'SessionGroups',g,'WebAccess','BrowserProfile','chromium');
 assert.ok(legacy.length>185);assert.throws(()=>resolve(base,{exists:q=>q===legacy}),/existing.*profile.*long/i);
 assert.equal(resolve(base,{exists:q=>q===legacy,nativeMode:false}),legacy);
 assert.throws(()=>resolve('T:\\Nori\\Data',{groupId:'..\\escaped'}),/invalid/i);
});

test('preflight exposes numeric ready/blocked state without creating or moving a profile',()=>{
 const ready=inspectGroupBrowserProfile({dataDir:'T:\\Nori\\Data',groupId:g,engine:'chromium',platform:'win32',nativeMode:true,exists:()=>false});
 assert.equal(ready.ready,true);assert.equal(ready.storage,'compact');assert.equal(ready.pathLength,ready.directory.length);assert.equal(ready.budget,185);
 const blocked=inspectGroupBrowserProfile({dataDir:'T:\\'+('z'.repeat(165))+'\\Data',groupId:g,engine:'chromium',platform:'win32',nativeMode:true,exists:()=>false});
 assert.equal(blocked.ready,false);assert.ok(blocked.pathLength>blocked.budget);assert.match(blocked.reason,/too long/i);
});

test('real adapter reports blocked Windows native profile before loading Chromium or creating directories',{skip:process.platform!=='win32'},async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-profile-check-')),helper=path.join(temp,'fixture.exe'),dataDir=path.join(temp,'x'.repeat(150),'Data');
 fs.writeFileSync(helper,'marker only; never executable');
 const browser=createWebBrowser({dataDir,headless:false,nativeWindowHelper:helper,profileAliasManager:{inspect:()=>({ready:false,reason:'No free drive'}),acquire:()=>{throw Error('Unexpected acquire')},release:()=>false}});
 try{const state=await browser.operatorStatus(g);assert.equal(state.open,false);assert.equal(state.displayMode,'native-window');assert.equal(state.profileStatus.ready,false);assert.ok(state.profileStatus.pathLength>state.profileStatus.budget);assert.equal(Object.hasOwn(state.profileStatus,'directory'),false);
   await assert.rejects(browser.operatorStart(g),/profile path.*long/i);assert.equal(fs.existsSync(dataDir),false);
 }finally{await browser.closeAll();fs.rmSync(temp,{recursive:true,force:true})}
});

test('physical path too long explicitly reports alias availability and effective length',()=>{
 const base='T:\\'+('t'.repeat(165))+'\\Data';
 const args={dataDir:base,groupId:g,engine:'chromium',platform:'win32',nativeMode:true,exists:()=>false};
 const raw=inspectGroupBrowserProfile(args);
 let checked=0;const manager={inspect:()=>{checked++;return{ready:true,inUse:false,root:'Z:\\'}}};
 const a=inspectBrowserProfileAccess(args,manager);
 assert.equal(a.ready,true);assert.equal(a.mode,'alias-available');assert.equal(a.pathLength,raw.pathLength);assert.ok(a.effectivePathLength<185);assert.equal(a.directory,raw.directory);assert.equal(checked,1);
 const b=inspectBrowserProfileAccess(args,{inspect:()=>({ready:false,reason:'No free drive'})});
 assert.equal(b.ready,false);assert.equal(b.mode,'path-too-long');assert.match(b.reason,/path.*too long.*No free drive/i);
 const c=inspectBrowserProfileAccess({...args,dataDir:'T:\\Nori\\Data'},manager);assert.equal(c.mode,'direct');assert.equal(c.ready,true);assert.equal(checked,1);
 const d=inspectBrowserProfileAccess({...args,exists:()=>true},manager);assert.equal(d.mode,'conflict');assert.equal(d.ready,false);assert.equal(checked,1);
});