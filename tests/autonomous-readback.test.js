
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {createUnderstandingLifecycle} from '../src/core/understanding/lifecycle.js';
import {reconcilePendingEffects} from '../src/core/understanding/auto-readback.js';
import {withRuntimeEnvironment,runtimeEnvironment} from '../src/core/runtime-environment.js';

const analysis={interpretation:'Resume known work',goal:'Complete website',approach:'Inspect existing files',continuation:true};
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-readback-')),db=new DatabaseSync(path.join(dir,'life.sqlite'));
 t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
 const life=createUnderstandingLifecycle({db,transact(fn){db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}});
 const turnId=randomUUID(),sessionId=randomUUID();
 life.begin({turnId,sessionId,baseRevision:0});life.update(turnId,{phase:'acting',analysis});
 return {life,turnId,sessionId,dir,db};
}
function dispatch(f,toolName,args){
 const action={pluginId:'LocalComputer',toolName,args,risk:'file-write'};
 const {id}=f.life.beforeEffect(f.turnId,action);f.life.effectState(f.turnId,id,'dispatching');f.life.effectState(f.turnId,id,'uncertain',{externalActionId:randomUUID()});return {id,action};
}
function broker({ask=false,wrongPath=false,unstable=false}={}){
 let calls=0,discards=0,probe;
 return {get calls(){return calls;},get discards(){return discards;},async prepare(gid,name,args){probe={name,args};return {ticketId:randomUUID(),risk:'read-only',requiresConfirmation:ask};},
  discard(){discards++;},async execute(gid,id,confirmed){assert.equal(confirmed,false);calls++;const p=probe.args.path;
   if(!fs.existsSync(p))return {success:false,toolName:probe.name,actionId:randomUUID(),result:{isError:true}};
   const result=probe.name==='get_file_info'?{path:p,type:fs.statSync(p).isDirectory()?'directory':'file'}:{algorithm:'sha256',path:wrongPath?p+'.other':p,digest:createHash('sha256').update(fs.readFileSync(p)).digest('hex'),stability:{stable_observed:!unstable,path_identity_stable:true}};
   return {success:true,toolName:probe.name,actionId:randomUUID(),result:{structuredContent:result}};
  }};
}
test('Uncertain write is reconciled by actual hash, no mutation re-dispatch and private locator removed',async t=>{
 const f=fixture(t),file=path.join(f.dir,'index.html'),content='<h1>Actual fixture</h1>';
 const {id,action}=dispatch(f,'write_file',{path:file,content});fs.writeFileSync(file,content);
 const b=broker(),result=await reconcilePendingEffects({life:f.life,broker:b,groupId:'fixture'});
 assert.deepEqual(result[0].matched,[id]);assert.equal(b.calls,1);
 assert.equal(f.life.effects().unresolved.length,0);assert.equal(f.life.effects().recent[0].status,'succeeded');
 assert.equal(f.life.pendingReadbacks().length,0);assert.throws(()=>f.life.beforeEffect(f.turnId,action),/already recorded/);
});
for(const mode of ['missing','mismatch','wrongPath','unstable','ask'])test('Readback does not invent success: '+mode,async t=>{
 const f=fixture(t),file=path.join(f.dir,'index.html');dispatch(f,'write_file',{path:file,content:'expected'});
 if(mode!=='missing')fs.writeFileSync(file,mode==='mismatch'?'different':'expected');
 const b=broker({ask:mode==='ask',wrongPath:mode==='wrongPath',unstable:mode==='unstable'});
 await reconcilePendingEffects({life:f.life,broker:b,groupId:'fixture'});
 assert.equal(f.life.effects().unresolved.length,1);if(mode==='ask'){assert.equal(b.calls,0);assert.equal(b.discards,1);}
});
test('Uncertainty blocks the same resource but permits an independently identified file',t=>{
 const f=fixture(t),first=path.join(f.dir,'index.html'),other=path.join(f.dir,'styles.css');
 dispatch(f,'write_file',{path:first,content:'expected'});
 const independent={pluginId:'LocalComputer',toolName:'write_file',args:{path:other,content:'independent'},risk:'file-write'};
 const {id}=f.life.beforeEffect(f.turnId,independent);
 assert.ok(id,'an unrelated file write can be journaled');
 assert.equal(f.life.effectState(f.turnId,id,'dispatching').status,'dispatching');
 const conflicting={...independent,args:{path:first,content:'replacement'}};
 assert.throws(()=>f.life.beforeEffect(f.turnId,conflicting),/this resource remains uncertain/i);
});
test('Directory ready proof is a separate independent check',async t=>{
 const f=fixture(t),dir=path.join(f.dir,'css');const {id}=dispatch(f,'create_directory',{path:dir});fs.mkdirSync(dir);
 assert.deepEqual((await reconcilePendingEffects({life:f.life,broker:broker(),groupId:'fixture'}))[0].matched,[id]);
});
test('Recovery target survives interruption and retries on next permitted chat',async t=>{
 const f=fixture(t),file=path.join(f.dir,'main.js');const {id}=dispatch(f,'write_file',{path:file,content:'hello'});
 f.life.recover();fs.writeFileSync(file,'hello');
 const fresh=createUnderstandingLifecycle({db:f.db,transact(fn){f.db.exec('BEGIN');try{const v=fn();f.db.exec('COMMIT');return v}catch(e){f.db.exec('ROLLBACK');throw e}}});
 assert.deepEqual((await reconcilePendingEffects({life:fresh,broker:broker(),groupId:'fixture'}))[0].matched,[id]);
});
test('Historic no-descriptor file outcome can be superseded without claiming success or replay',t=>{
 const f=fixture(t),{id,action}=dispatch(f,'write_file',{path:'relative-path',content:'old'});
 assert.throws(()=>f.life.supersedeHistoricalFileEffect(f.turnId,id,{receiptId:randomUUID(),note:'inspected'}));
 f.life.update(f.turnId,{phase:'interrupted'});const next=randomUUID();f.life.begin({turnId:next,sessionId:f.sessionId,baseRevision:0});f.life.update(next,{phase:'acting',analysis});
 const result=f.life.supersedeHistoricalFileEffect(next,id,{receiptId:randomUUID(),note:'Inspected actual existing project files'});
 assert.equal(result.status,'superseded_unverified');assert.match(result.resolution,/UNKNOWN/);
 assert.equal(f.life.effects().unresolved.length,0);assert.equal(f.life.effects().dismissed[0].id,id);
 assert.throws(()=>f.life.beforeEffect(next,action),/already recorded/);
 assert.ok(f.life.beforeEffect(next,{...action,args:{path:path.join(f.dir,'new.js'),content:'independent'}}));
});
test('Runtime host clock is current and injected without mutating source history',()=>{
 const date=new Date('2026-12-18T10:05:05.000Z'),source={messages:[{role:'system',content:'Existing instructions'},{role:'user',content:'today?'}]};
 const actual=withRuntimeEnvironment(source,date);assert.match(actual.messages[0].content,/2026-12-18T10:05:05.000Z/);
 assert.match(actual.messages[0].content,/timeZone/);assert.equal(source.messages[0].content,'Existing instructions');assert.equal(runtimeEnvironment(date).platform,process.platform);
 assert.match(withRuntimeEnvironment(source,new Date('2026-12-19T00:00:00.000Z')).messages[0].content,/2026-12-19/);
});
