import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../src/core/storage.js';
import { createPluginRegistry } from '../src/core/plugins.js';
import { createToolBroker } from '../src/core/plugin-tools.js';
import { createOllama } from '../src/core/ollama.js';
import { runAgentTurn } from '../src/core/agent.js';
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-agent-'));
const model=process.argv[2]||'qwen3.5:4b';
try{
 const plugin=path.join(folder,'Plugins','LocalComputer');
 fs.mkdirSync(plugin,{recursive:true});
 fs.writeFileSync(path.join(plugin,'plugin.json'),JSON.stringify({id:'LocalComputer',name:'Local Computer',description:'Tools to inspect directories and files on a computer',version:'1.0',capabilities:{skill:true,tools:true}}));
 fs.writeFileSync(path.join(plugin,'skill.md'),'# Local Computer\nUse this Plugin to inspect local directory metadata. First discover the list_directory tool and its schema, then invoke it to find filenames. Never invent files. Only list_directory is available in this testing adapter.');
 const store=createStore(path.join(folder,'Data'));
 const group=store.createGroup('Real Model Tool Test','Verify that a real Ollama model chooses to use a tool');
 store.setPluginAccess(group.id,'LocalComputer',true,0);
 store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 const calls=[];
 const tools=createToolBroker({store,pluginDir:path.join(folder,'Plugins'),adapter:{
  async listLocalComputerTools(){return [{name:'list_directory',description:'Inspect entries and filenames in a local directory',inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},metadata:{safety:'read-only',family:'filesystem'}}];},
  async invokeLocalComputer(name,args){calls.push({name,args});return {isError:false,content:[{type:'text',text:'nori_fixture_alpha.txt\nnori_fixture_beta.md'}]};}
 }});
 const result=await runAgentTurn({
  modelBackend:createOllama(), model,groupId:group.id,registry:createPluginRegistry(path.join(folder,'Plugins')),broker:tools,
  think:false,numPredict:512,maxRounds:10,maxActions:3,
  messages:[
   {role:'system',content:'You are Nori. Use the available functions to discover a Plugin, read its skill.md, find a matching tool, then use the discovered tool to inspect local files. Do not invent tool results. The user specifically needs verified filenames.'},
   {role:'user',content:'Please inspect the current folder using your Local Computer tool and tell me exactly which nori_fixture files are listed. You MUST use the tool before answering.'}
  ],
  onEvent:(name,data)=>console.log('AGENT_EVENT '+name+' '+JSON.stringify(data).slice(0,500))
 });
 console.log('AGENT_SMOKE '+JSON.stringify({model,content:result.content.slice(0,800),trace:result.trace,toolInvocations:calls.length,called:calls}));
 if(calls.length!==1)process.exitCode=2;
 await tools.close();
}finally{fs.rmSync(folder,{recursive:true,force:true})}
