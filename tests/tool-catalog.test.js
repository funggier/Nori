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