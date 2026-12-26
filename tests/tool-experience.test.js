import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createToolExperience} from '../src/core/tool-experience.js';
import {runAgentTurn} from '../src/core/agent.js';
const skill={id:'LocalComputer',version:'1',content:'Inspect first.',capabilities:{skill:true,tools:true}};
const tool={name:'inspect',description:'Read a file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'},options:{type:'object'}},required:['path']}};
const result={success:true,toolName:'inspect',result:{content:[{type:'text',text:'secret-output-value'}]}};
const fixture=t=>{const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-tool-experience-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));return {dataDir,experience:createToolExperience({dataDir})}};
test('Procedural memory persists exact schema-bound parameter shapes and successful tool order without storing payloads',t=>{
 const {dataDir,experience}=fixture(t);
 const input={pluginId:'LocalComputer',skill,tool,execution:result,args:{path:'secret-path-value',options:{token:'secret-token-value'}},previous:{pluginId:'LocalComputer',toolName:'list_directory'}};
 experience.learn(input);experience.learn(input);
 const restarted=createToolExperience({dataDir});
 assert.deepEqual(restarted.recall(input),[{parameters:[{name:'options',type:'object'},{name:'path',type:'string'}],previousTool:'list_directory',brokerSuccesses:2}]);
 for(const file of fs.readdirSync(path.join(dataDir,'Global','ToolExperience'))){
  const bytes=fs.readFileSync(path.join(dataDir,'Global','ToolExperience',file));
  assert.doesNotMatch(bytes.toString('utf8'),/secret-path-value|secret-token-value|secret-output-value/);
 }
 assert.deepEqual(restarted.recall({...input,tool:{...tool,inputSchema:{...tool.inputSchema,required:['options']}}}),[]);
 assert.deepEqual(restarted.recall({...input,skill:{...skill,content:'Changed procedure'}}),[]);
 assert.deepEqual(restarted.recall({...input,tool:{...tool,description:'Changed operation semantics'}}),[]);
 assert.deepEqual(restarted.recall({...input,tool:{...tool,metadata:{safety:'filesystem-write'}}}),[]);
 experience.learn({...input,execution:{...result,success:false}});
 experience.learn({...input,execution:{...result,result:{isError:true}}});
 experience.learn({...input,args:{unknown:'secret'}});
 assert.equal(restarted.recall(input)[0].brokerSuccesses,2);
});
test('Dynamic CreativeApps tool experience is isolated by SessionGroup and does not store dynamic previous tool name',t=>{
 const {experience}=fixture(t);
 const input={pluginId:'CreativeApps',groupId:'group-a',skill:{...skill,id:'CreativeApps'},tool,execution:result,args:{path:'private'},previous:{pluginId:'CreativeApps',toolName:'private_project_tool'}};
 experience.learn(input);
 assert.equal(experience.recall(input)[0].previousTool,null);
 assert.deepEqual(experience.recall({...input,groupId:'group-b'}),[]);
});
test('Agent learns a successful tool call, recalls it in another Session, and still requires current approval',async t=>{
 const {dataDir,experience}=fixture(t);
 const registry={discover:()=>[skill],readSkill:()=>skill};
 const commands=[['nori_find_plugins',{query:'LocalComputer'}],['nori_read_skill',{pluginId:'LocalComputer'}],['nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}],['nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{path:'private-value'}}]];
 let executed=0,asked=0;
 const broker={tools:async()=>[tool],prepare:async()=>({plugin:'LocalComputer',toolName:'inspect',ticketId:'fixture',risk:'read-only',requiresConfirmation:true}),execute:async()=>{executed++;return result},discard(){}};
 async function turn(memory,sessionId,approve,enabled=true){
  let observed;const modelBackend={chat:async({messages})=>{
   const done=messages.filter(m=>m.role==='tool');
   if(done.length===3)observed=JSON.parse(done.at(-1).content);
   if(done.length<commands.length){const [name,args]=commands[done.length];return {content:'',tool_calls:[{function:{name,arguments:args}}]};}
   return {content:'Done',tool_calls:[]};
  }};
  await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Inspect'}],registry,broker,groupId:'group-a',sessionId,toolExperience:memory,isPluginEnabled:()=>enabled,requestApproval:async()=>{asked++;return approve}});
  return observed;
 }
 const first=await turn(experience,'session-a',true);assert.equal(first.tools[0].experience,undefined);
 const second=await turn(createToolExperience({dataDir}),'session-b',false);
 assert.deepEqual(second.tools[0].experience,[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
 assert.match(second.tools[0].experienceNotice,/permission/);assert.equal(executed,1);assert.equal(asked,2);
 const disabled=await turn(createToolExperience({dataDir}),'session-c',true,false);
 assert.equal(disabled.tools[0].name,'inspect');assert.equal(disabled.tools[0].experience,undefined);
 assert.equal(executed,1);assert.equal(asked,2);
});

test('Tool experience database survives a deep relocated portable Data path',t=>{
 const {dataDir,experience}=fixture(t);
 const input={pluginId:'LocalComputer',skill,tool,execution:result,args:{path:'old value'}};
 experience.learn(input);
 const target=path.join(dataDir,...Array.from({length:5},(_,i)=>('relocated folder '+i+'-').repeat(3)));
 fs.mkdirSync(target,{recursive:true});
 fs.renameSync(path.join(dataDir,'Global'),path.join(target,'Global'));
 assert.deepEqual(createToolExperience({dataDir:target}).recall(input),[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
});

test('Actual Windows LocalComputer read feeds procedural memory without exposing file data',async t=>{
 if(process.platform!=='win32'){t.skip('Windows LocalComputer runtime');return;}
 const {dataDir,experience}=fixture(t);
 const {createStore}=await import('../src/core/storage.js');
 const {createToolBroker}=await import('../src/core/plugin-tools.js');
 const {createPluginRegistry}=await import('../src/core/plugins.js');
 const store=createStore(path.join(dataDir,'Data')),g=store.createGroup('Isolated tool experience fixture');
 store.setPluginAccess(g.id,'LocalComputer',true,0);store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 const broker=createToolBroker({pluginDir:path.resolve('Plugins'),store,unifiedPermission:true});
 t.after(async()=>{await broker.close();});
 const file=path.join(dataDir,'private-fixture.txt');
 fs.writeFileSync(file,'secret-windows-fixture-value','utf8');
 const registry=createPluginRegistry(path.resolve('Plugins'));
 const commands=[['nori_find_plugins',{query:'local computer'}],['nori_read_skill',{pluginId:'LocalComputer'}],['nori_find_tools',{pluginId:'LocalComputer',query:'read_text_file'}],['nori_use_tool',{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:file}}]];
 const modelBackend={chat:async({messages})=>{
  const done=messages.filter(x=>x.role==='tool');
  if(done.length<commands.length){const [name,args]=commands[done.length];return {content:'',tool_calls:[{function:{name,arguments:args}}]};}
  const last=JSON.parse(done.at(-1).content);assert.equal(last.status,'success');assert.match(last.output,/secret-windows-fixture-value/);
  return {content:'Fixture inspected',tool_calls:[]};
 }};
 try{
  const turn=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Inspect the isolated fixture'}],registry,broker,groupId:g.id,toolExperience:experience,isPluginEnabled:()=>true});
  assert.equal(turn.trace.at(-1).status,'success');
  const live=(await broker.tools(g.id,'read_text_file')).find(x=>x.name==='read_text_file');
  const learned=experience.recall({pluginId:'LocalComputer',skill:registry.readSkill('LocalComputer'),tool:live,groupId:g.id});
  assert.deepEqual(learned,[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
  assert.doesNotMatch(JSON.stringify(learned),/private-fixture|secret-windows-fixture-value/);
 }finally{await broker.close();}
});


test('Patterns-only Tool Experience database migrates failure storage without losing learned success patterns',t=>{
 const {dataDir,experience}=fixture(t);
 const input={pluginId:'LocalComputer',skill,tool,execution:result,args:{path:'legacy-success-shape'}};
 experience.learn(input);
 const file=path.join(dataDir,'Global','ToolExperience','experience.sqlite');
 const legacy=new DatabaseSync(file);
 legacy.exec('DROP TABLE failures');
 legacy.close();
 const migrated=createToolExperience({dataDir});
 assert.deepEqual(migrated.recall(input),[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
 assert.deepEqual(migrated.recallFailures(input),[]);
 const failureDb=new DatabaseSync(file,{readOnly:true});
 try{
  const tables=failureDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name);
  assert.ok(tables.includes('patterns'));
  assert.ok(tables.includes('failures'));
 }finally{failureDb.close();}
 migrated.learnFailure({...input,args:{path:42},readOnly:true,execution:{success:false,toolName:'inspect',blocker:{kind:'invalid_arguments'}}});
 assert.deepEqual(migrated.recallFailures(input),[{parameters:[{name:'path',type:'number'}],failureKind:'invalid_arguments',observations:1}]);
 assert.deepEqual(migrated.recall(input),[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
});

test('canonical all-plugin tool discovery learns and recalls successful procedure across sessions',async t=>{
 const {dataDir,experience}=fixture(t);
 const registry={discover:()=>[skill],readSkill:()=>skill};
 const broker={tools:async()=>[tool],prepare:async()=>({toolName:'inspect',ticketId:'t',risk:'read-only'}),execute:async()=>result};
 async function turn(memory,sessionId){
  let observed;
  const modelBackend={chat:async({messages})=>{
   const done=messages.filter(m=>m.role==='tool');
   if(!done.length)return {content:'',tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'all',query:'inspect'}}}]};
   if(done.length===1){
    observed=JSON.parse(done[0].content);
    return {content:'',tool_calls:[{function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'inspect',arguments:{path:'private-value'}}}}]};
   }
   return {content:'Done',tool_calls:[]};
  }};
  await runAgentTurn({modelBackend,messages:[],registry,broker,groupId:'g',sessionId,toolExperience:memory,isPluginEnabled:()=>true});
  return observed.tools.find(t=>t.name==='inspect');
 }
 const first=await turn(experience,'a');assert.equal(first.experience,undefined);
 const second=await turn(createToolExperience({dataDir}),'b');
 assert.deepEqual(second.experience,[{parameters:[{name:'path',type:'string'}],previousTool:null,brokerSuccesses:1}]);
});
test('procedural memory recalls schema-declared nested array/object shapes without literal payloads',t=>{
 const {dataDir,experience}=fixture(t);
 const edit={name:'edit_file',description:'Edit exact text',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{
  path:{type:'string'},edits:{type:'array',items:{type:'object',properties:{oldText:{type:'string'},newText:{type:'string'}},required:['oldText','newText']}}
 }}};
 const input={pluginId:'LocalComputer',skill,tool:edit,execution:{success:true,toolName:'edit_file'},args:{path:'secret-edit-path',edits:[{oldText:'secret-old-code',newText:'secret-new-code'}]}};
 experience.learn(input);
 const recalled=createToolExperience({dataDir}).recall(input);
 assert.deepEqual(recalled[0].parameters,[{name:'edits',type:'array',items:[{type:'object',fields:[{name:'newText',type:'string'},{name:'oldText',type:'string'}]}]},{name:'path',type:'string'}]);
 assert.doesNotMatch(JSON.stringify(recalled),/secret-edit-path|secret-old-code|secret-new-code/);
 for(const entry of fs.readdirSync(path.join(dataDir,'Global','ToolExperience')))assert.doesNotMatch(fs.readFileSync(path.join(dataDir,'Global','ToolExperience',entry)).toString('utf8'),/secret-edit-path|secret-old-code|secret-new-code/);
});

test('broker rejects malformed nested edit arguments before dispatch and agent receives exact remediation',async t=>{
 const {dataDir,experience}=fixture(t);
 const {createStore}=await import('../src/core/storage.js');
 const {createToolBroker}=await import('../src/core/plugin-tools.js');
 const store=createStore(path.join(dataDir,'Data')),g=store.createGroup('Validation fixture');
 store.setPluginAccess(g.id,'LocalComputer',true,0);store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 const edit={name:'edit_file',description:'Edit file',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',required:['path','edits'],properties:{
  path:{type:'string'},edits:{type:'array',minItems:1,items:{type:'object',required:['oldText','newText'],properties:{oldText:{type:'string',minLength:1},newText:{type:'string'}}}}
 }}};
 let dispatched=0;
 const broker=createToolBroker({pluginDir:path.resolve('Plugins'),store,adapter:{listLocalComputerTools:async()=>[edit],invokeLocalComputer:async()=>{dispatched++;return {content:[{type:'text',text:'fixture success'}]}}}});
 t.after(()=>broker.close());
 const registry={discover:()=>[skill],readSkill:()=>skill};
 const bad={path:'fixture.txt',edits:[{oldText:'x',newText:42}]},good={path:'fixture.txt',edits:[{oldText:'x',newText:'y'}]};
 let checked=false;
 const modelBackend={chat:async({messages})=>{
  const done=messages.filter(m=>m.role==='tool');
  const call=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
  if(!done.length)return call('nori_find_tools',{pluginId:'LocalComputer',query:'edit_file'});
  if(done.length===1)return call('nori_use_tool',{pluginId:'LocalComputer',name:'edit_file',arguments:bad});
  if(done.length===2){
   const receipt=JSON.parse(done.at(-1).content);
   assert.equal(receipt.status,'blocked');
   assert.equal(receipt.validation.field,'edits[0].newText');
   assert.equal(receipt.validation.expected,'string');
   assert.equal(receipt.validation.actual,'number');
   assert.equal(receipt.validation.dispatched,false);
   assert.equal(dispatched,0);
   checked=true;
   return call('nori_use_tool',{pluginId:'LocalComputer',name:'edit_file',arguments:good});
  }
  return {content:'done',tool_calls:[]};
 }};
 await runAgentTurn({modelBackend,messages:[],registry,broker,groupId:g.id,toolExperience:experience,isPluginEnabled:()=>true});
 assert.equal(checked,true);
 assert.equal(dispatched,1);
 const learned=experience.recallFailures({pluginId:'LocalComputer',groupId:g.id,skill,tool:edit});
 assert.equal(learned[0]?.failureKind,'invalid_arguments');
 assert.equal(learned[0]?.parameters[0]?.items[0]?.fields.find(f=>f.name==='newText').type,'number');
});

test('edit schema pattern, exclusive bounds and undeclared fields are rejected before dispatch',async t=>{
 const {dataDir}=fixture(t);
 const {createStore}=await import('../src/core/storage.js');
 const {createToolBroker}=await import('../src/core/plugin-tools.js');
 const store=createStore(path.join(dataDir,'Data')),g=store.createGroup('Schema constraint fixture');
 store.setPluginAccess(g.id,'LocalComputer',true,0);store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 const edit={name:'edit_file',description:'Exact edit',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',required:['path','edits'],additionalProperties:false,properties:{
  path:{type:'string'},edits:{type:'array',minItems:1,items:{type:'object',required:['oldText','newText'],additionalProperties:false,properties:{oldText:{type:'string',minLength:1},newText:{type:'string'},occurrence:{type:'integer',exclusiveMinimum:0}}}},
  expectedSha256:{type:'string',pattern:'^[a-fA-F0-9]{64}$'},dryRun:{type:'boolean'}
 }}};
 let dispatched=0;
 const broker=createToolBroker({pluginDir:path.resolve('Plugins'),store,adapter:{listLocalComputerTools:async()=>[edit],invokeLocalComputer:async()=>{dispatched++;return {content:[{type:'text',text:'fixture success'}]}}}});
 t.after(()=>broker.close());
 const base={path:'fixture.txt',edits:[{oldText:'x',newText:'y'}]};
 for(const [args,field] of [
  [{...base,expectedSha256:'not-a-sha256'},'expectedSha256'],
  [{...base,edits:[{oldText:'x',newText:'y',occurrence:0}]},'edits[0].occurrence'],
  [{...base,edits:[{oldText:'x',newText:'y',unexpected:'private-data'}]},'edits[0].unexpected']
 ]){
  await assert.rejects(broker.prepare(g.id,'edit_file',args),err=>err.validation?.dispatched===false&&err.validation.field===field&&err.validation.kind==='invalid_arguments');
 }
 assert.equal(dispatched,0);
 const good=await broker.prepare(g.id,'edit_file',{...base,expectedSha256:'a'.repeat(64)});
 assert.ok(good.ticketId);
});
