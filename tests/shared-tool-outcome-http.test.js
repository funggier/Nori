import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createApp} from '../src/server.js';
import {registerFilesystemTools} from '../Plugins/LocalComputer/vendor/modules/filesystem.mjs';
import {registerFileIntegrityTools} from '../Plugins/LocalComputer/vendor/modules/file-integrity.mjs';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

async function fixture(t,mode,{loseApplied=false,editError=null}={}){
  // Windows runners may expose TEMP through a junction or short-name alias.
  // Scoped read and effect readback intentionally require canonical target identity.
  const root=await fs.promises.realpath(fs.mkdtempSync(path.join(os.tmpdir(),'nori-outcome-http-')));
  const file=path.join(root,'fixture.js');
  fs.writeFileSync(file,'foo\nfoo\n');
  let edit,read,fileHash;
  registerFilesystemTools({tool(name,description,schema,handler){
    if(name==='edit_file')edit=handler;
    if(name==='read_text_file')read=handler;
  }},{allowedDirectories:[root],fullMachineAccess:false});
  registerFileIntegrityTools({tool(name,description,schema,handler){if(name==='file_hash')fileHash=handler;}},{allowedDirectories:[root],fullMachineAccess:false});
  const toolAdapter={
    listLocalComputerTools:async()=>[
      {name:'edit_file',description:'Fixture edit',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'local-mutation'}},
      {name:'read_text_file',description:'Fixture read',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'read-only'}},
      {name:'file_hash',description:'Fixture hash',inputSchema:{type:'object'},metadata:{family:'filesystem',safety:'read-only'}}
    ],
    invokeLocalComputer:async(name,args)=>{
      if(name==='file_hash')return fileHash(args);
      if(name!=='edit_file')return read(args);
      if(editError)return editError;
      const result=await edit(args);
      if(loseApplied&&!result.isError&&JSON.parse(result.content[0].text).status==='applied')return {isError:true,content:[{type:'text',text:'Simulated lost edit receipt after actual write'}]};
      return result;
    }
  };
  const backend={base:'mock://no-model',models:async()=>[],chat:async()=>{throw new Error('Direct tools must not invoke the model')}};
  const app=createApp({dataDir:path.join(root,'Data'),toolAdapter,modelBackend:backend,enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:mode==='mcp'});
  const group=app.store.createGroup('Shared outcome fixture');
  if(mode==='mcp')app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
  const sid=app.store.createSession(group.id,'Coding fixture').id;
  app.store.setPluginAccess(group.id,'LocalComputer',true,0);
  app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  const headers={'content-type':'application/json',accept:'application/json, text/event-stream'};
  const post=async(url,payload)=>{
    const response=await fetch(base+url,{method:'POST',headers,body:JSON.stringify(payload)});
    const body=await response.json();
    assert.equal(response.status,200,JSON.stringify(body));
    return body;
  };
  const call=async(name,args)=>{
    const reply=(await post('/mcp/chatgpt',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).result;
    assert.notEqual(reply.isError,true,JSON.stringify(reply));
    return JSON.parse(reply.content[0].text);
  };
  const via=async(toolName,args)=>{
    const common={groupId:group.id,sessionId:sid,pluginId:'LocalComputer'};
    if(mode==='mcp'){
      const {approval}=await call('nori_prepare_tool',{...common,toolName,arguments:args});
      return (await call('nori_execute_tool',{...common,ticketId:approval.ticketId,confirmed:false})).execution;
    }
    const route='/api/groups/'+group.id+'/plugins/LocalComputer';
    const {approval}=await post(route+'/prepare',{toolName,arguments:args});
    return (await post(route+'/execute',{ticketId:approval.ticketId,confirmed:false})).execution;
  };
  t.after(async()=>{
    if(app.server.listening)await new Promise(done=>app.server.close(done));
    if(app.mcpServer?.listening)await new Promise(done=>app.mcpServer.close(done));
    for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
    fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  });
  return {app,group,sid,root,file,via,call};
}
for(const mode of ['manual','mcp']){
  test(mode+': ambiguous exact edit has no effect and does not create uncertain recovery work',async t=>{
    const f=await fixture(t,mode);
    const execution=await f.via('edit_file',{path:f.file,edits:[{oldText:'foo',newText:'bar'}]});
    assert.equal(execution.success,false);
    assert.equal(fs.readFileSync(f.file,'utf8'),'foo\nfoo\n');
    const life=await f.app.memory.lifecycle(f.group.id);
    assert.equal(life.countUnresolved(),0,'rejected-before-write must not become an uncertain mutation');
    const effect=life.effects().recent.find(e=>e.externalActionId===execution.actionId);
    assert.equal(effect?.status,'blocked');
    assert.equal(execution.outcome?.operation,'rejected');
    assert.equal(execution.outcome?.effectState,'none');
    if(mode==='mcp')assert.ok(f.app.store.activityPage(f.group.id,f.sid).events.some(e=>e.actionId===execution.actionId&&e.status==='blocked'));
  });
  test(mode+': preview is successful observation but not an applied effect',async t=>{
    const f=await fixture(t,mode);
    const execution=await f.via('edit_file',{path:f.file,edits:[{oldText:'foo',newText:'bar',occurrence:1}],dryRun:true});
    assert.equal(execution.success,true);
    assert.equal(fs.readFileSync(f.file,'utf8'),'foo\nfoo\n');
    assert.equal(execution.outcome?.operation,'preview');
    assert.equal(execution.outcome?.effectState,'preview');
    const life=await f.app.memory.lifecycle(f.group.id);
    const effect=life.effects().recent.find(e=>e.externalActionId===execution.actionId);
    assert.equal(effect?.status,'blocked','legacy no-effect journal state must not claim mutation succeeded');
    assert.equal(effect?.outcome?.operation,'preview');
    assert.equal(life.countUnresolved(),0);
  });
}

for(const mode of ['manual','mcp']){
  test(mode+': connector validation report is durable without claiming the handler definitely did not write',async t=>{
    const sensitive='PRIVATE_PAYLOAD_SHOULD_NOT_BE_STORED';
    const f=await fixture(t,mode,{editError:{isError:true,content:[{type:'text',text:'MCP error -32602: Input validation error: Invalid arguments for tool edit_file: '+sensitive}]}});
    const execution=await f.via('edit_file',{path:f.file,edits:[{oldText:'foo',newText:'bar',occurrence:1}]});
    assert.equal(execution.success,false);
    assert.equal(execution.outcome.reasonCode,'MCP_INPUT_VALIDATION_REPORTED');
    assert.equal(execution.outcome.effectState,'unknown');
    const life=await f.app.memory.lifecycle(f.group.id);
    const effect=life.effectReceipt(execution.actionId);
    assert.equal(effect.outcome.reasonCode,'MCP_INPUT_VALIDATION_REPORTED');
    assert.equal(effect.status,'uncertain');
    assert.equal(JSON.stringify(effect).includes(sensitive),false);
    assert.equal(fs.readFileSync(f.file,'utf8'),'foo\nfoo\n');
  });
}
for(const mode of ['manual','mcp']){
  test(mode+': target hash precondition and lost edit receipt reconcile by independent hash',async t=>{
    const f=await fixture(t,mode,{loseApplied:true});
    const args={path:f.file,edits:[{oldText:'foo',newText:'bar',occurrence:1}]};
    const preview=await f.via('edit_file',{...args,dryRun:true});
    const {beforeSha256,targetSha256}=JSON.parse(preview.result.content[0].text);
    const mismatch=await f.via('edit_file',{...args,expectedSha256:beforeSha256,expectedTargetSha256:'0'.repeat(64)});
    assert.equal(mismatch.success,false);
    assert.equal(fs.readFileSync(f.file,'utf8'),'foo\nfoo\n','wrong expected target digest must reject before write');
    assert.equal(JSON.parse(mismatch.result.content[0].text).code,'TARGET_HASH_MISMATCH');
    const lost=await f.via('edit_file',{...args,expectedSha256:beforeSha256,expectedTargetSha256:targetSha256});
    assert.equal(lost.success,false);
    assert.equal(fs.readFileSync(f.file,'utf8'),'bar\nfoo\n');
    const life=await f.app.memory.lifecycle(f.group.id);
    assert.equal(life.countUnresolved(),1);
    assert.equal(life.pendingReadbacks()[0].name,'file_hash');
    const observed=await f.via('file_hash',{path:f.file,algorithm:'sha256'});
    assert.equal(observed.success,true);
    const hashEvidence=JSON.parse(observed.result.content[0].text);
    assert.equal(life.countUnresolved(),0,'independent stable file hash must reconcile exact expected edit bytes: '+JSON.stringify({requested:f.file,canonical:await fs.promises.realpath(f.file),observed:hashEvidence.path,algorithm:hashEvidence.algorithm,stable:hashEvidence.stability?.stable_observed,identity:hashEvidence.stability?.path_identity_stable,digestMatches:hashEvidence.digest===targetSha256}));
    assert.equal(life.effects().recent.find(e=>e.externalActionId===lost.actionId)?.status,'succeeded');
  });
}
test('MCP read error has no uncertain mutation status',async t=>{
  const f=await fixture(t,'mcp');
  const execution=await f.via('read_text_file',{path:path.join(f.root,'not-present.txt')});
  assert.equal(execution.success,false);
  const life=await f.app.memory.lifecycle(f.group.id);
  assert.equal(life.countUnresolved(),0);
  assert.equal(execution.outcome?.effectState,'none');
  assert.ok(f.app.store.activityPage(f.group.id,f.sid).events.some(e=>e.actionId===execution.actionId&&e.status==='blocked'));
});

for(const mode of ['manual','mcp']){
  test(mode+': exact observed byte digest remains retrievable by durable effect or action receipt',async t=>{
    const f=await fixture(t,mode);
    const args={path:f.file,edits:[{oldText:'foo',newText:'bar',occurrence:1}]};
    const preview=await f.via('edit_file',{...args,dryRun:true});
    const {beforeSha256,targetSha256}=JSON.parse(preview.result.content[0].text);
    const applied=await f.via('edit_file',{...args,expectedSha256:beforeSha256,expectedTargetSha256:targetSha256});
    assert.equal(applied.success,true);
    const life=await f.app.memory.lifecycle(f.group.id);
    const stored=life.effectReceipt(applied.actionId);
    assert.equal(stored.externalActionId,applied.actionId);
    assert.deepEqual(stored.outcome.verification,{kind:'file_sha256',beforeSha256,targetSha256,observedSha256:targetSha256,matchesTarget:true});
    assert.deepEqual(life.effectReceipt(stored.id),stored);
    assert.equal(life.effectReceipt('33333333-3333-4333-8333-333333333333'),null);
    assert.equal(JSON.stringify(stored).includes(f.file),false,'Receipt lookup must not expose raw input paths or content');
    if(mode==='mcp'){
      const result=await f.call('nori_read_effect_receipt',{groupId:f.group.id,sessionId:f.sid,receiptId:applied.actionId});
      assert.deepEqual(result.receipt,stored);
    }
    assert.equal(fs.readFileSync(f.file,'utf8'),'bar\nfoo\n');
    assert.equal(life.countUnresolved(),0);
  });
}
