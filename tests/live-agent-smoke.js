import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../src/core/storage.js';
import { createPluginRegistry } from '../src/core/plugins.js';
import { createToolBroker } from '../src/core/plugin-tools.js';
import { createOllama } from '../src/core/ollama.js';
import { runAgentTurn } from '../src/core/agent.js';

const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-agent-'));
const fixture=path.join(folder,'nori_fixture');
const model=process.argv[2]||'qwen3.5:4b';
const calls=[],directLookups=[];
let catalogLookups=0;
let realBroker=null,store=null;

try{
 fs.mkdirSync(path.join(folder,'Plugins','LocalComputer'),{recursive:true});
 fs.mkdirSync(fixture,{recursive:true});
 fs.writeFileSync(path.join(fixture,'nori_fixture_alpha.txt'),'alpha');
 fs.writeFileSync(path.join(fixture,'nori_fixture_beta.md'),'beta');
 const plugin=path.join(folder,'Plugins','LocalComputer');
 fs.writeFileSync(path.join(plugin,'plugin.json'),JSON.stringify({
  id:'LocalComputer',name:'Local Computer',
  description:'Tools to inspect directories and files on a computer',
  version:'1.0',capabilities:{skill:true,tools:true}
 }));
 fs.writeFileSync(path.join(plugin,'skill.md'),
  '# Local Computer\nUse this Plugin to inspect local files and folders. Search the live tool catalog by the purpose of the operation, inspect the exact schema, and never invent a path or report unobserved files.');

 store=createStore(path.join(folder,'Data'));
 const group=store.createGroup('Real Model Tool Discovery Recovery',
  'Verify that a real Ollama model recovers from an empty direct tool lookup');
 store.setPluginAccess(group.id,'LocalComputer',true,0);
 store.setPluginPermission(group.id,'LocalComputer','allow',1,true);

 realBroker=createToolBroker({store,pluginDir:path.join(folder,'Plugins'),adapter:{
  async listLocalComputerTools(){
   return [{
    name:'list_directory',
    description:'Enumerate entries and filenames contained in a directory',
    inputSchema:{type:'object',properties:{
     path:{type:'string',description:'Absolute path of the directory to enumerate'}
    },required:['path']},
    metadata:{safety:'read-only',family:'filesystem'}
   }];
  },
  async invokeLocalComputer(name,args){
   const supplied=typeof args?.path==='string'?path.resolve(args.path):'';
   const success=name==='list_directory'&&supplied===path.resolve(fixture);
   calls.push({name,args,success});
   if(!success){
    return {isError:true,content:[{type:'text',text:
     'Invalid directory path. Use the exact directory path supplied by the user: '+fixture}]};
   }
   return {isError:false,content:[{type:'text',text:fs.readdirSync(fixture).sort().join('\n')}]};
  }
 }});

 // Force every non-empty direct lookup to miss. The normal full-catalog path
 // remains live, so runAgentTurn must rank and expose fallback candidates.
 const broker={
  tools:async(groupId,query='')=>{
   if(String(query??'').trim()){
    directLookups.push(String(query));
    return [];
   }
   catalogLookups++;
   return await realBroker.tools(groupId,'');
  },
  prepare:(...args)=>realBroker.prepare(...args),
  execute:(...args)=>realBroker.execute(...args),
  discard:(...args)=>realBroker.discard(...args),
  close:(...args)=>realBroker.close(...args)
 };

 const result=await runAgentTurn({
  modelBackend:createOllama(),model,groupId:group.id,
  registry:createPluginRegistry(path.join(folder,'Plugins')),broker,
  think:false,numPredict:512,maxRounds:10,maxActions:4,
  messages:[
   {role:'system',content:
    'You are Nori. Discover the LocalComputer Plugin, read its skill, and search live tool metadata for the requested capability. If a direct tool lookup returns no match, inspect the ranked full-catalog fallback and the exact schema before invoking a tool. Do not guess paths or invent tool results.'},
   {role:'user',content:
    'List the directory entries in this exact folder: '+fixture+'. Use the Local Computer tool and report the exact filenames returned. You must inspect the folder before answering.'}
  ],
  onEvent:(name,data)=>console.log('AGENT_EVENT '+name+' '+JSON.stringify(data).slice(0,700))
 });

 const successful=calls.filter(call=>call.success);
 const summary={model,content:result.content.slice(0,1000),trace:result.trace,
  directLookups,catalogLookups,toolInvocations:calls.length,called:calls};
 console.log('AGENT_DISCOVERY_SMOKE '+JSON.stringify(summary));
 assert.ok(directLookups.length>0,'Model must attempt a direct tool lookup');
 assert.ok(catalogLookups>=2,'A no-match lookup must trigger a full-catalog fallback');
 assert.ok(successful.length>0,'Model must recover and invoke list_directory with the exact path');
 assert.ok(result.content.includes('nori_fixture_alpha.txt'));
 assert.ok(result.content.includes('nori_fixture_beta.md'));
}finally{
 await realBroker?.close?.().catch(()=>{});
 store?.close?.();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
