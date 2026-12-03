import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createOllama} from '../src/core/ollama.js';
import {runAgentTurn} from '../src/core/agent.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixture=path.join(root,'dist','P1 Natural Program '+crypto.randomUUID());
const target=path.join(fixture,'hello.js');
fs.mkdirSync(fixture,{recursive:true});
const store=createStore(path.join(fixture,'NoriData'));
const group=store.createGroup('Safe real Ollama small project');
store.setPluginAccess(group.id,'LocalComputer',true,0);
store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
const underlying=createToolBroker({pluginDir:path.join(root,'Plugins'),store});
const allow=new Set(['write_file','list_directory','read_text_file']);
let proposed=[], executed=[];
const guard=(name,args)=>{
 if(!allow.has(name))throw new Error('Fixture rejected unapproved Tool: '+name);
 if(!args||typeof args.path!=='string')throw new Error('Fixture Tool needs a path');
 const resolved=path.resolve(args.path).toLowerCase();
 const expected=(name==='write_file'?target:fixture).toLowerCase();
 if(name==='write_file'&&resolved!==expected)throw new Error('Fixture write path outside target: '+resolved);
 if(name!=='write_file'&&!([fixture,target].map(x=>x.toLowerCase()).includes(resolved)))
  throw new Error('Fixture read path outside fixture: '+resolved);
};
try{
 const broker={
  async tools(gid,query){return (await underlying.tools(gid,query)).filter(x=>allow.has(x.name));},
  async prepare(gid,name,args){proposed.push(name);guard(name,args);return underlying.prepare(gid,name,args);},
  async execute(gid,ticket,confirmed){const result=await underlying.execute(gid,ticket,confirmed);executed.push(result.toolName);return result;},
  discard:(...a)=>underlying.discard(...a)
 };
 const result=await runAgentTurn({
  modelBackend:createOllama(),model:'qwen3.5:4b',
  groupId:group.id,registry:createPluginRegistry(path.join(root,'Plugins')),
  broker,think:false,numPredict:512,maxRounds:16,maxActions:3,
  messages:[
   {role:'system',content:'You are Nori on Windows. You have permission ONLY for the synthetic project '+fixture+'. This is a real task, not a hypothetical exercise. You must use the LocalComputer Plugin progressive discovery, read skill.md, find write_file, then create hello.js by calling write_file with the exact absolute target path '+target+'. The content must be valid JavaScript: console.log("Hello Nori"); Do not claim completion until Tool confirms it. Use no other filesystem location. If unable to use the tool say so clearly.'},
   {role:'user',content:'Create the working JavaScript hello.js program in the permitted synthetic project folder, using the actual computer file tool. The file should print exactly Hello Nori. Confirm what you actually created.'}
  ],
  onEvent:(name,payload)=>{if(['agent_step','tool_proposed','tool_result'].includes(name))
    console.log('NATURAL_STEP '+name+' '+JSON.stringify({step:payload.step,toolName:payload.toolName,success:payload.success,count:payload.count}));}
 });
 const exists=fs.existsSync(target);
 const output=exists?execFileSync(process.execPath,[target],{cwd:fixture,encoding:'utf8',timeout:10000,windowsHide:true}).trim():null;
 const success=exists&&output==='Hello Nori';
 console.log('P1_NATURAL_PROGRAM_RESULT '+JSON.stringify({success,exists,output,proposed,executed,
  trace:result.trace?.map(x=>({tool:x.toolName,status:x.status}))||[],
  answer:(result.content||'').slice(0,600)}));
 if(!success)process.exitCode=2;
}finally{
 await underlying.close();
 fs.rmSync(fixture,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}