import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createToolExperience} from '../src/core/tool-experience.js';
import {runAgentTurn} from '../src/core/agent.js';

const call=(name,args)=>({function:{name,arguments:args}});
const skill={id:'LocalComputer',version:'1',content:'Use live tool metadata and inspect current state.'};
const fixture=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-discovery-recovery-'));

test('Tool discovery falls back to full live catalog, ranks schema descriptions and paginates',async t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pluginDir=path.join(root,'Plugins'),folder=path.join(pluginDir,'LocalComputer');
 fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify({id:'LocalComputer',name:'Local Computer',version:'1',description:'Local tools',capabilities:{skill:true,tools:true}}));
 fs.writeFileSync(path.join(folder,'skill.md'),skill.content);
 const tools=[
  {name:'utility_00',description:'Perform unrelated utility operation',inputSchema:{type:'object',properties:{value:{type:'string'}}},metadata:{family:'misc',safety:'read-only'}},
  {name:'open_workspace',description:'Open a project directory',inputSchema:{type:'object',properties:{root:{type:'string',description:'Repository root folder'}}},metadata:{family:'workspace',safety:'read-only'}},
  ...Array.from({length:13},(_,i)=>({name:'utility_'+String(i+1).padStart(2,'0'),description:'Perform unrelated utility operation '+i,inputSchema:{type:'object',properties:{value:{type:'string'}}},metadata:{family:'misc',safety:'read-only'}}))
 ];
 const store=createStore(path.join(root,'Data')),group=store.createGroup('Discovery');
 const broker=createToolBroker({pluginDir,store,adapter:{async listLocalComputerTools(){return tools;},async invokeLocalComputer(){throw new Error('Discovery must not execute tools');}}});
 const registry=createPluginRegistry(pluginDir);
 let first=null,second=null;
 const modelBackend={async chat({messages}){
  const results=messages.filter(message=>message.role==='tool');
  if(results.length===0)return {content:'',tool_calls:[call('nori_find_tools',{pluginId:'LocalComputer',query:'repository root lookup'})]};
  if(results.length===1){first=JSON.parse(results.at(-1).content);return {content:'',tool_calls:[call('nori_find_tools',{pluginId:'LocalComputer',query:'',offset:12})]};}
  second=JSON.parse(results.at(-1).content);
  return {content:'Catalog inspected',tool_calls:[]};
 }};
 try{
  const result=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Find a tool for repository root'}],registry,broker,groupId:group.id,isPluginEnabled:()=>true});
  assert.equal(result.content,'Catalog inspected');
  assert.equal(first.queryFallback,true);
  assert.equal(first.searchMode,'catalog_ranked_fallback');
  assert.equal(first.tools[0].name,'open_workspace','Schema property descriptions help recover a tool when broker keyword search returns no match');
  assert.equal(first.page.offset,0);
  assert.equal(first.page.nextOffset,12);
  assert.equal(second.page.offset,12);
  assert.equal(second.tools.length,3);
  assert.equal(second.page.nextOffset,null);
 }finally{await broker.close();}
});

test('LocalComputer discovery ignores stopword substrings and preserves exact token matching',async t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pluginDir=path.join(root,'Plugins'),folder=path.join(pluginDir,'LocalComputer');
 fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify({id:'LocalComputer',name:'Local Computer',version:'1',description:'Local tools',capabilities:{skill:true,tools:true}}));
 const tools=[
  {name:'read_file',description:'Read one file from a path',inputSchema:{type:'object',properties:{path:{type:'string'}}},metadata:{family:'file-read',safety:'read-only'}},
  {name:'list_files',description:'List files in a directory',inputSchema:{type:'object',properties:{path:{type:'string'}}},metadata:{family:'file-list',safety:'read-only'}},
  {name:'browser_click',description:'Click a page element in a managed browser',inputSchema:{type:'object',properties:{target:{type:'string'}}},metadata:{family:'browser',safety:'browser-mutation'}},
  {name:'browser_start',description:'Start a managed browser session',inputSchema:{type:'object',properties:{url:{type:'string'}}},metadata:{family:'browser',safety:'browser-mutation'}}
 ];
 const store=createStore(path.join(root,'Data')),group=store.createGroup('Search Precision');
 const broker=createToolBroker({pluginDir,store,adapter:{async listLocalComputerTools(){return tools;},async invokeLocalComputer(){throw new Error('Discovery must not execute tools');}}});
 try{
  assert.deepEqual(await broker.tools(group.id,'nori-intentional-no-match-zzqv'),[],
   'Negation filler and partial substrings must not fabricate direct tool matches');
  assert.equal((await broker.tools(group.id,'read file'))[0].name,'read_file');
  assert.equal((await broker.tools(group.id,'list files'))[0].name,'list_files');
  assert.equal((await broker.tools(group.id,'browser click'))[0].name,'browser_click');
 }finally{await broker.close();}
});

test('Tool experience stores only safe read-only failure categories and schema-bound parameter shapes',t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const experience=createToolExperience({dataDir:root});
 const tool={name:'read_text_file',description:'Read text',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'},head:{type:'integer'}}}};
 const input={pluginId:'LocalComputer',groupId:'group-a',skill,tool,args:{path:'PRIVATE_PATH_VALUE',head:10},readOnly:true,
  execution:{success:false,toolName:'read_text_file',blocker:{kind:'path_missing'},result:{isError:true}}};
 experience.learnFailure(input);
 experience.learnFailure(input);
 const restarted=createToolExperience({dataDir:root});
 assert.deepEqual(restarted.recallFailures(input),[{parameters:[{name:'head',type:'number'},{name:'path',type:'string'}],failureKind:'path_missing',observations:2}]);
 const db=fs.readFileSync(path.join(root,'Global','ToolExperience','experience.sqlite'));
 assert.doesNotMatch(db.toString('utf8'),/PRIVATE_PATH_VALUE/);
 restarted.learnFailure({...input,readOnly:false});
 assert.equal(restarted.recallFailures(input)[0].observations,2,'Mutating failures are not retained as procedural guidance');
 assert.deepEqual(restarted.recallFailures({...input,tool:{...tool,description:'Changed semantics'}}),[],'Changed live tool identity invalidates old hints');
});

test('Tool experience does not retain unknown or unverified failure outcomes',t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const experience=createToolExperience({dataDir:root});
 const tool={name:'inspect',description:'Inspect',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}}}};
 const base={pluginId:'LocalComputer',groupId:'group-a',skill,tool,args:{path:'private'},readOnly:true};
 experience.learnFailure({...base,execution:{success:false,toolName:'inspect',status:'uncertain',blocker:{kind:'unknown'}}});
 experience.learnFailure({...base,execution:{success:true,toolName:'inspect'}});
 assert.deepEqual(experience.recallFailures(base),[]);
});

test('Agent exposes a verified read-only failure hint to a later Session without replaying the failed call',async t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pluginDir=path.join(root,'Plugins'),folder=path.join(pluginDir,'LocalComputer');
 fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify({id:'LocalComputer',name:'Local Computer',version:'1',description:'Local tools',capabilities:{skill:true,tools:true}}));
 fs.writeFileSync(path.join(folder,'skill.md'),skill.content);
 const registry=createPluginRegistry(pluginDir),memory=createToolExperience({dataDir:path.join(root,'Data')});
 const tool={name:'inspect',description:'Read a file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 let executions=0,learnedMetadata=null;
 const broker={tools:async()=>[tool],prepare:async()=>({plugin:'Local Computer',toolName:'inspect',ticketId:'ticket',risk:'read-only',requiresConfirmation:false}),
  execute:async()=>{executions++;return {success:false,toolName:'inspect',actionId:'read-failed',blocker:{kind:'path_missing'},result:{isError:true,content:[{type:'text',text:'Not found'}]}};},discard(){}};
 async function run(commands,sessionId){
  const modelBackend={async chat({messages}){
   const done=messages.filter(message=>message.role==='tool');
   if(done.length===commands.length&&commands.length===3)learnedMetadata=JSON.parse(done.at(-1).content);
   if(done.length<commands.length){const [name,args]=commands[done.length];return {content:'',tool_calls:[call(name,args)]};}
   return {content:'Finished',tool_calls:[]};
  }};
  return runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Inspect a file'}],registry,broker,groupId:'group-a',sessionId,
   toolExperience:memory,isPluginEnabled:()=>true});
 }
 const firstCommands=[
  ['nori_find_plugins',{query:'LocalComputer'}],
  ['nori_read_skill',{pluginId:'LocalComputer'}],
  ['nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}],
  ['nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{path:'PRIVATE_VALUE'}}]
 ];
 const first=await run(firstCommands,'session-one');
 assert.equal(first.trace.at(-1).status,'tool_error');
 assert.equal(executions,1);
 learnedMetadata=null;
 const secondCommands=[
  ['nori_find_plugins',{query:'LocalComputer'}],
  ['nori_read_skill',{pluginId:'LocalComputer'}],
  ['nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}]
 ];
 const second=await run(secondCommands,'session-two');
 assert.equal(second.content,'Finished');
 assert.deepEqual(learnedMetadata.tools[0].knownFailures,[{parameters:[{name:'path',type:'string'}],failureKind:'path_missing',observations:1}]);
 assert.match(learnedMetadata.tools[0].knownFailuresNotice,/caution signals/);
 assert.equal(executions,1,'Discovery and learning must never replay the failed tool');
});


test('Agent stores read-only validation shape failures but never permission denials',async t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pluginDir=path.join(root,'Plugins'),folder=path.join(pluginDir,'LocalComputer');
 fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify({id:'LocalComputer',name:'Local Computer',version:'1',description:'Local tools',capabilities:{skill:true,tools:true}}));
 fs.writeFileSync(path.join(folder,'skill.md'),skill.content);
 const registry=createPluginRegistry(pluginDir),experience=createToolExperience({dataDir:path.join(root,'Data')});
 const tool={name:'inspect',description:'Read a file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 let deny=false,executions=0;
 const broker={tools:async()=>[tool],prepare:async(_group,_name,args)=>{
  if(typeof args.path!=='string')throw Object.assign(new Error('Invalid string tool argument: path'),{status:400});
  if(deny)throw Object.assign(new Error('Permission denied'),{status:403});
  return {plugin:'Local Computer',toolName:'inspect',ticketId:'ticket',risk:'read-only',requiresConfirmation:false};
 },execute:async()=>{executions++;return {success:true,toolName:'inspect',actionId:'unexpected'};},discard(){}};
 async function run(commands,sessionId){
  let discovered=null;
  const modelBackend={async chat({messages}){
   const done=messages.filter(message=>message.role==='tool');
   if(done.length===3)discovered=JSON.parse(done.at(-1).content);
   if(done.length<commands.length){const [name,args]=commands[done.length];return {content:'',tool_calls:[call(name,args)]};}
   return {content:'Finished',tool_calls:[]};
  }};
  const result=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'Inspect a file'}],registry,broker,groupId:'group-a',sessionId,toolExperience:experience,isPluginEnabled:()=>true});
  return {result,discovered};
 }
 const prefix=[['nori_find_plugins',{query:'LocalComputer'}],['nori_read_skill',{pluginId:'LocalComputer'}],['nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}]];
 const invalid=await run([...prefix,['nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{path:42}}]],'session-invalid');
 assert.equal(invalid.result.trace.at(-1).status,'blocked');
 assert.equal(executions,0,'Validation failure must happen before dispatch');
 const recalled=await run(prefix,'session-recall');
 assert.deepEqual(recalled.discovered.tools[0].knownFailures,[{parameters:[{name:'path',type:'number'}],failureKind:'invalid_arguments',observations:1}]);
 deny=true;
 const denied=await run([...prefix,['nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{path:'valid.txt'}}]],'session-denied');
 assert.equal(denied.result.trace.at(-1).status,'blocked');
 const afterDenied=await run(prefix,'session-after-denied');
 assert.deepEqual(afterDenied.discovered.tools[0].knownFailures,[{parameters:[{name:'path',type:'number'}],failureKind:'invalid_arguments',observations:1}],'Permission denials must not add a new failure observation');
 assert.equal(executions,0);
});
