import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';
import {TOOL_PLUGIN_IDS,readCanonicalToolCatalog} from '../src/core/tool-catalog.js';

const makeBroker=(pluginId)=>({tools:async()=>[{name:pluginId.toLowerCase()+'_tool',description:pluginId+' tool',inputSchema:{type:'object',properties:{}},metadata:{family:'test',safety:'read-only'}}]});

test('Canonical tool catalog reads every broker and retains independent availability failures',async()=>{
 const brokers=Object.fromEntries(TOOL_PLUGIN_IDS.map(id=>[id,makeBroker(id)]));
 brokers.WebAccess={tools:async()=>{throw new Error('Web broker offline')}};
 const catalogs=await readCanonicalToolCatalog(brokers,'group');
 assert.deepEqual(catalogs.map(item=>item.pluginId),TOOL_PLUGIN_IDS);
 assert.equal(catalogs.find(item=>item.pluginId==='WebAccess').available,false);
 assert.match(catalogs.find(item=>item.pluginId==='WebAccess').error,/offline/);
 assert.match(catalogs.find(item=>item.pluginId==='WebAccess').remediation,/configuration and connection\/runtime health/);
 assert.equal(catalogs.filter(item=>item.available).length,4);
 const missing=await readCanonicalToolCatalog({...brokers,CreativeApps:null},'group');
 assert.equal(missing.find(item=>item.pluginId==='CreativeApps').available,false);
 assert.match(missing.find(item=>item.pluginId==='CreativeApps').remediation,/restore or reinstall/);
});

test('Native model tool discovery exposes one paged all-provider catalog with exact schemas',async()=>{
 const brokers=Object.fromEntries(TOOL_PLUGIN_IDS.map(id=>[id,makeBroker(id)]));
 const requests=[];
 const modelBackend={chat:async options=>{
  requests.push(options);
  if(requests.length===1)return {content:'',tool_calls:[{id:'discover-all',function:{name:'nori_find_tools',arguments:JSON.stringify({pluginId:'all',query:'',offset:0})}}]};
  return {content:'Catalog inspected',tool_calls:[]};
 }};
 const result=await runAgentTurn({
  modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Discover all tools'}],
  registry:{discover:()=>[],readSkill:()=>null},broker:brokers.LocalComputer,creativeBroker:brokers.CreativeApps,
  webBroker:brokers.WebAccess,epiweaveBroker:brokers.EpiWeave,searxngBroker:brokers.SearXNG,
  groupId:'group',isPluginEnabled:()=>true,maxRounds:3
 });
 assert.equal(result.content,'Catalog inspected');
 const toolReply=requests[1].messages.find(message=>message.role==='tool');
 const value=JSON.parse(toolReply.content);
 assert.equal(value.pluginId,'all');
 assert.equal(value.total,5,JSON.stringify(value));
 assert.deepEqual([...new Set(value.tools.map(item=>item.pluginId))].sort(),[...TOOL_PLUGIN_IDS].sort());
 assert.ok(value.tools.every(item=>item.inputSchema?.type==='object'));
});
test('Core tool definitions remain visible and identical across answer-first and post-publication rounds',async()=>{
 const seen=[];
 let generation=0;
 const modelBackend={chat:async options=>{
  seen.push(options.tools.map(item=>item.function.name).sort());
  generation++;
  return generation===1?{content:'Preliminary answer',tool_calls:[]}:{content:'Final answer',tool_calls:[]};
 }};
 const result=await runAgentTurn({
  modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Check tool visibility'}],
  registry:{discover:()=>[],readSkill:()=>null},groupId:'group',maxRounds:3,
  prepareAnswerFirst:async()=>generation===0,
  publishResponse:content=>({id:'milestone',content}),
  allowEmptyContinuation:true,beforeToolRound:async()=>null
 });
 assert.equal(result.content,'Final answer');
 assert.equal(seen.length,2);
 assert.deepEqual(seen[0],seen[1],'Tools must not disappear after answer-first publication');
  for(const name of ['nori_find_tools','nori_use_tool','nori_publish_response','nori_continue_execution','nori_change_strategy'])assert.ok(seen[0].includes(name),name+' should remain visible');
  for(const name of ['nori_plan_work','nori_checkpoint_work_stage','nori_reopen_work_stage'])assert.ok(!seen[0].includes(name),name+' remains workflow-only when no workflow is active');
});

test('Evidence-only mode keeps mutating tools discoverable and reports their blocked availability',async()=>{
 const brokers=Object.fromEntries(TOOL_PLUGIN_IDS.map(id=>[id,makeBroker(id)]));
 brokers.LocalComputer={tools:async()=>[{name:'write_file',description:'Write a file',inputSchema:{type:'object',properties:{}},metadata:{family:'filesystem',safety:'write'}}]};
 const requests=[];
 const modelBackend={chat:async options=>{
  requests.push(options);
  if(requests.length===1)return {content:'',tool_calls:[{id:'discover',function:{name:'nori_find_tools',arguments:JSON.stringify({pluginId:'all',query:''})}}]};
  return {content:'Catalog checked',tool_calls:[]};
 }};
 const result=await runAgentTurn({
  modelBackend,model:'mock',messages:[{role:'system',content:'Test'},{role:'user',content:'Inspect available tools'}],
  registry:{discover:()=>TOOL_PLUGIN_IDS.map(id=>({id})),readSkill:()=>null},
  broker:brokers.LocalComputer,creativeBroker:brokers.CreativeApps,webBroker:brokers.WebAccess,
  epiweaveBroker:brokers.EpiWeave,searxngBroker:brokers.SearXNG,
  groupId:'group',isPluginEnabled:plugin=>plugin.id!=='CreativeApps',evidenceOnly:()=>true,maxRounds:3
 });
 assert.equal(result.content,'Catalog checked');
 const catalog=JSON.parse(requests[1].messages.find(message=>message.role==='tool').content);
 const writeTool=catalog.tools.find(item=>item.name==='write_file');
 assert.ok(writeTool,'Mutating tool must remain visible');
 assert.equal(writeTool.availability.status,'read_only_only');
 assert.equal(writeTool.availability.executionAllowed,false);
 const disabledTool=catalog.tools.find(item=>item.pluginId==='CreativeApps');
 assert.equal(disabledTool.availability.status,'plugin_disabled');
 assert.equal(catalog.total,5);
});
