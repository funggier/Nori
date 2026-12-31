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

test('Repeated identical metadata is not new evidence; exact changed schema remains available and executable',async t=>{
 const tool={name:'inspect',description:'Read a file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 const other={name:'check_state',description:'Check status',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{}}};
 const registry={discover:()=>[skill],readSkill:()=>skill};
 const calls=[],events=[];let executed=0;
 const broker={tools:async(_gid,q)=>{calls.push(q);return q==='inspect'?[tool]:[tool,other]},prepare:async()=>({plugin:'Local Computer',toolName:'inspect',risk:'read-only',ticketId:'ticket',requiresConfirmation:false}),execute:async()=>{executed++;return {success:true,toolName:'inspect',actionId:'r1',result:{content:[{type:'text',text:'observed'}]}}},discard(){}};
 const steps=[call('nori_find_tools',{pluginId:'LocalComputer',query:''}),call('nori_find_tools',{pluginId:'LocalComputer',query:''}),call('nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}),call('nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{path:'file.txt'}})];
 let duplicate;
 const result=await runAgentTurn({modelBackend:{async chat({messages}){const seen=messages.filter(m=>m.role==='tool');if(seen.length===2)duplicate=JSON.parse(seen.at(-1).content);return seen.length<steps.length?{content:'',tool_calls:[steps[seen.length]]}:{content:'observed',tool_calls:[]}}},model:'mock',registry,broker,groupId:'g',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect a file'}],isPluginEnabled:()=>true,onEvent:(event,data)=>events.push({event,...data})});
 assert.equal(duplicate.repeatedObservation.kind,'metadata');
 assert.equal(duplicate.repeatedObservation.newEvidence,false);
 assert.ok(duplicate.tools.some(x=>x.name==='inspect'),'do not hide the tool');
 assert.equal(executed,1);assert.equal(result.trace.at(-1).status,'success');
 assert.ok(events.some(e=>e.step==='repeated_tool_observation'));
});
test('Repeated identical read-only result is not new progress; changed result is, and rechecking stays possible',async()=>{
 const tool={name:'inspect',description:'Read status',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let executions=0;const events=[];
 const broker={tools:async()=>[tool],prepare:async()=>({plugin:'Local Computer',toolName:'inspect',risk:'read-only',ticketId:'ticket',requiresConfirmation:false}),execute:async()=>{executions++;return {success:true,toolName:'inspect',actionId:'receipt-'+executions,result:{content:[{type:'text',text:executions===3?'changed state':'same state'}]}}},discard(){}};
 const steps=[call('nori_find_tools',{pluginId:'LocalComputer',query:'inspect'}),...Array.from({length:3},()=>call('nori_use_tool',{pluginId:'LocalComputer',name:'inspect',arguments:{id:'same'}}))];
 const r=await runAgentTurn({modelBackend:{async chat({messages}){const n=messages.filter(m=>m.role==='tool').length;return n<steps.length?{content:'',tool_calls:[steps[n]]}:{content:'observed',tool_calls:[]}}},model:'mock',registry,broker,groupId:'g',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect status'}],isPluginEnabled:()=>true,onEvent:(event,data)=>events.push({event,...data})});
 assert.equal(executions,3,'do not block legitimate live reads or polling');
 assert.deepEqual(r.trace.map(t=>t.evidenceNovel),[true,false,true]);
 assert.ok(events.some(e=>e.step==='repeated_tool_observation'&&e.toolName==='inspect'));
});
test('Direct plugin tool-name mistake returns exact wrapper and live schema without dispatch; model can recover',async()=>{
 const tool={name:'read_file',description:'Read a file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let executions=0,remediation=null,unknown=null;
 const broker={tools:async()=>[tool],prepare:async()=>({plugin:'Local Computer',toolName:'read_file',risk:'read-only',ticketId:'ticket',requiresConfirmation:false}),execute:async()=>{executions++;return {success:true,toolName:'read_file',actionId:'receipt',result:{content:[{type:'text',text:'observed'}]}}},discard(){}};
 const cmds=[call('read_file',{path:'fixture.txt'}),call('nori_find_tools',{pluginId:'LocalComputer',query:'read_file'}),call('read_file',{path:'fixture.txt'}),call('nori_use_tool',{pluginId:'LocalComputer',name:'read_file',arguments:{path:'fixture.txt'}})];
 const result=await runAgentTurn({modelBackend:{async chat({messages}){const done=messages.filter(m=>m.role==='tool');if(done.length===1)unknown=JSON.parse(done.at(-1).content);if(done.length===3)remediation=JSON.parse(done.at(-1).content);return done.length<cmds.length?{content:'',tool_calls:[cmds[done.length]]}:{content:'Observed',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Read fixture'}],isPluginEnabled:()=>true});
 assert.equal(executions,1,'only the explicit wrapper can dispatch');
 assert.equal(unknown.remediation.tool,'nori_find_tools');assert.equal(unknown.remediation.arguments.pluginId,'all');assert.equal(unknown.remediation.arguments.query,'read_file');
 assert.equal(remediation.status,'not_dispatched');assert.equal(remediation.remediation.tool,'nori_use_tool');assert.equal(remediation.remediation.pluginId,'LocalComputer');assert.equal(remediation.remediation.name,'read_file');assert.deepEqual(remediation.remediation.inputSchema,tool.inputSchema);
 assert.equal(result.trace.at(-1).status,'success');
});
test('Repeated blocked mutation cannot dispatch but an unfinished evidence goal may take an independent read path',async()=>{
 const mutation={name:'write_file',description:'Write file',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 const reader={name:'read_file',description:'Read file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let writes=0,reads=0,activeName='',remediation=null;
 const broker={tools:async()=>[mutation,reader],prepare:async(_gid,name)=>{activeName=name;return {plugin:'Local Computer',toolName:name,risk:name==='write_file'?'filesystem-write':'read-only',ticketId:'ticket',requiresConfirmation:false}},execute:async()=>{if(activeName==='write_file')writes++;else reads++;return {success:true,toolName:activeName,actionId:'receipt',result:{content:[{type:'text',text:'Independent observation'}]}}},discard(){}};
 const journal={beforeAction:async a=>{if(a.toolName==='write_file')throw Object.assign(Error('Earlier effect remains unresolved on this resource'),{status:409});return null},actionState:async()=>{}};
 const write=call('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:'blocked.txt'}});
 const cmds=[call('nori_find_tools',{pluginId:'LocalComputer',query:''}),write,write,call('nori_use_tool',{pluginId:'LocalComputer',name:'read_file',arguments:{path:'independent.txt'}})];
 const result=await runAgentTurn({modelBackend:{async chat({messages}){const done=messages.filter(m=>m.role==='tool');if(done.length===3)remediation=JSON.parse(done.at(-1).content);return done.length<cmds.length?{content:'',tool_calls:[cmds[done.length]]}:{content:'Observed the independent file; original write unresolved.',tool_calls:[]}}},registry,broker,toolJournal:journal,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Work on actual project'}],needsLiveEvidence:()=>true,isPluginEnabled:()=>true,maxRounds:8});
 assert.equal(writes,0,'blocked mutation never dispatches');assert.equal(reads,1,'independent safe path remains possible');
 assert.equal(remediation.status,'blocked');assert.equal(remediation.dispatched,false);assert.match(remediation.recoveryHint,/different/);
 assert.equal(result.trace.at(-1).status,'success');
});

test('Exact live schema lookup returns only the named tool even in a large context', async()=>{
 const wanted={name:'write_file',description:'Write text',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}};
 const other={name:'read_file',description:'Read a file before write_file',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'}}}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let seen;
 const broker={tools:async()=>[other,wanted],prepare:async()=>{throw Error('metadata must not execute')},discard(){}};
 const result=await runAgentTurn({modelBackend:{async chat({messages}){const m=messages.filter(x=>x.role==='tool');if(!m.length)return {content:'',tool_calls:[call('nori_find_tools',{pluginId:'LocalComputer',query:'write_file'})]};seen=JSON.parse(m.at(-1).content);return {content:'done',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Find exact schema'}],isPluginEnabled:()=>true});
 assert.equal(result.content,'done');assert.deepEqual(seen.tools.map(x=>x.name),['write_file']);assert.deepEqual(seen.tools[0].inputSchema,wanted.inputSchema);assert.equal(seen.searchMode,'exact_name');
});

test('Primary native write tool uses live typed schema and same broker without discovery generation',async()=>{
 const wanted={name:'write_file',description:'Write text and create parent directories',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let executions=0,prepared,rounds=0;const calls=[];
 const broker={tools:async()=>[wanted],prepare:async(_gid,name,args)=>{prepared={name,args};return {plugin:'Local Computer',toolName:name, risk:'filesystem-write',ticketId:'ticket',requiresConfirmation:false}},execute:async()=>{executions++;return {success:true,toolName:'write_file',actionId:'receipt',result:{content:[{type:'text',text:'written'}]}}},discard(){}};
 const result=await runAgentTurn({modelBackend:{async chat({messages,tools}){rounds++;if(rounds===1){const direct=tools.find(t=>t.function.name==='nori_local_write_file');assert.ok(direct,'native write tool must be advertised');assert.deepEqual(direct.function.parameters,wanted.inputSchema);return {content:'',tool_calls:[call('nori_local_write_file',{path:'fixture.txt',content:'known'})]};}assert.equal(messages.filter(x=>x.role==='tool').at(-1).tool_name,'nori_local_write_file');return {content:'done',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Write fixture'}],isPluginEnabled:()=>true,enablePrimaryTools:true,onEvent:(event,data)=>calls.push({event,...data})});
 assert.equal(executions,1);assert.equal(rounds,2);assert.deepEqual(prepared,{name:'write_file',args:{path:'fixture.txt',content:'known'}});assert.equal(result.trace.at(-1).status,'success');assert.ok(calls.some(e=>e.event==='tool_result'&&e.toolName==='write_file'));
});


test('Learned tool is recalled first in a later Session from durable evidence and current live schema',async t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const first={name:'inspect_asset',description:'Read the project asset',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{asset:{type:'string'}},required:['asset']}};
 const fallback={name:'write_file',description:'Write text',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};
 const original=createToolExperience({dataDir:root});original.learn({pluginId:'LocalComputer',groupId:'g',skill,tool:first,args:{asset:'PRIVATE_ASSET_NAME'},execution:{success:true,toolName:first.name,result:{}}});
 const reopened=createToolExperience({dataDir:root});let advertised;
 async function run(live){return runAgentTurn({modelBackend:{async chat({tools}){advertised=tools.map(t=>t.function.name);return {content:'done',tool_calls:[]}}},registry,broker:{tools:async()=>[live,fallback],prepare:async()=>{throw Error('learning lookup is read-only')},discard(){}},groupId:'g',sessionId:'new-session',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect project'}],isPluginEnabled:()=>true,enablePrimaryTools:true,toolExperience:reopened});}
 await run(first);assert.ok(advertised.includes('nori_local_inspect_asset'));assert.ok(advertised.indexOf('nori_local_inspect_asset')<advertised.indexOf('nori_local_write_file'),'learned schema precedes generic primary fallback');
 assert.doesNotMatch(fs.readFileSync(path.join(root,'Global','ToolExperience','experience.sqlite')).toString('utf8'),/PRIVATE_ASSET_NAME/);
 await run({...first,inputSchema:{...first.inputSchema,required:[],properties:{newAsset:{type:'string'}}}});assert.ok(!advertised.includes('nori_local_inspect_asset'),'stale learned identity is not carried as live capability');assert.ok(advertised.includes('nori_local_write_file'));
});

test('Exact previously discovered arbitrary tool becomes directly callable, no native alias for disabled plugin',async()=>{
 const item={name:'inspect_asset',description:'Inspect asset',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{asset:{type:'string'}},required:['asset']}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let executed=0,step=0;
 const broker={tools:async()=>[item],prepare:async(_gid,name,args)=>{assert.equal(name,'inspect_asset');assert.deepEqual(args,{asset:'a'});return {plugin:'Local Computer',toolName:name,ticketId:'ticket',risk:'read-only',requiresConfirmation:false}},execute:async()=>{executed++;return {success:true,toolName:'inspect_asset',actionId:'receipt',result:{content:[{type:'text',text:'observed'}]}}},discard(){}};
 const result=await runAgentTurn({modelBackend:{async chat({messages,tools}){step++;if(step===1)return {content:'',tool_calls:[call('nori_find_tools',{pluginId:'LocalComputer',query:'inspect_asset'})]};if(step===2){assert.ok(tools.some(t=>t.function.name==='nori_local_inspect_asset'));assert.equal(JSON.parse(messages.filter(x=>x.role==='tool').at(-1).content).tools[0].nativeTool,'nori_local_inspect_asset');return {content:'',tool_calls:[call('nori_local_inspect_asset',{asset:'a'})]}}return {content:'done',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect asset'}],isPluginEnabled:()=>true,enablePrimaryTools:true});
 assert.equal(executed,1);assert.equal(result.trace.at(-1).status,'success');
 let disabled;
 await runAgentTurn({modelBackend:{async chat({messages,tools}){disabled=tools;return {content:'done',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Inspect asset'}],isPluginEnabled:()=>false,enablePrimaryTools:true});assert.ok(!disabled.some(t=>t.function.name==='nori_local_inspect_asset'));
});


test('Simple successful text receipt is compact without losing actual text or exact action identity',async()=>{
 const item={name:'write_file',description:'Write file',metadata:{safety:'filesystem-write'},inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}}}};
 const registry={discover:()=>[skill],readSkill:()=>skill};let seen,executions=0;
 const broker={tools:async()=>[item],prepare:async()=>({plugin:'Local Computer',toolName:'write_file',ticketId:'ticket',risk:'filesystem-write',requiresConfirmation:false}),execute:async()=>{executions++;return {success:true,toolName:'write_file',actionId:'receipt-exact',result:{content:[{type:'text',text:'Successfully wrote 10 characters to fixture.txt'}]}}},discard(){}};
 const r=await runAgentTurn({modelBackend:{async chat({messages}){const m=messages.filter(x=>x.role==='tool');if(!m.length)return {content:'',tool_calls:[call('nori_local_write_file',{path:'fixture.txt',content:'0123456789'})]};seen=JSON.parse(m.at(-1).content);return {content:'verified',tool_calls:[]}}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Write fixture'}],isPluginEnabled:()=>true,enablePrimaryTools:true,compactContext:true});
 assert.equal(executions,1);assert.equal(seen.actionId,'receipt-exact');assert.equal(seen.output,'Successfully wrote 10 characters to fixture.txt');assert.equal(r.trace[0].outcome.effectState,'reported_success');
});

test('Existing native read_text_file exposes document mode output as bounded structured snapshot, not raw file text',async()=>{
 const catalog=[{name:'read_text_file',description:'Read text or document modes',metadata:{safety:'read-only'},inputSchema:{type:'object',properties:{path:{type:'string'},mode:{type:'string'}},required:['path']}}];
 const registry={discover:()=>[skill],readSkill:()=>skill};let seen,rounds=0;
 const broker={tools:async()=>catalog,prepare:async(gid,name,args)=>({toolName:name,arguments:args,risk:'read-only',ticketId:'doc'}),execute:async()=>({success:true,toolName:'read_text_file',actionId:'observed',result:{content:[{type:'text',text:JSON.stringify({contract:'nori.document.v1',revision:'a'.repeat(64),matches:[{range:{start:{line:2,column:1},end:{line:2,column:4}},snippet:'Old'}],truncated:false})}]}})};
 await runAgentTurn({modelBackend:{async chat({tools,messages}){if(++rounds===1){assert.ok(tools.some(t=>t.function.name==='nori_local_read_text_file'));return{content:'',tool_calls:[call('nori_local_read_text_file',{path:'X.cs',mode:'find'})]};}seen=JSON.parse(messages.filter(m=>m.role==='tool').at(-1).content);return{content:'done',tool_calls:[]};}},registry,broker,groupId:'g',model:'mock',messages:[{role:'system',content:'Nori'},{role:'user',content:'Fix source code in X.cs'}],isPluginEnabled:()=>true,enablePrimaryTools:true});
 assert.equal(seen.outputFormat,'document_snapshot');assert.equal(seen.output.revision,'a'.repeat(64));assert.equal(seen.output.matches[0].range.start.line,2);assert.equal(rounds,2);
});