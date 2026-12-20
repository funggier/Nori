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
