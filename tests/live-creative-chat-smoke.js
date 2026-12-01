import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createCreativeToolBroker} from '../src/core/creative-tools.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createOllama} from '../src/core/ollama.js';
import {runAgentTurn} from '../src/core/agent.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=fs.mkdtempSync(path.join(root,'tests','.creative-location-fixture-'));
const program=path.join(temp,'blender.exe');fs.writeFileSync(program,'safe test placeholder');
const store=createStore(path.join(temp,'Data')),group=store.createGroup('Real Ollama Creative Apps test');
store.setPluginAccess(group.id,'CreativeApps',true,0);
store.setPluginPermission(group.id,'CreativeApps','allow',1,true);
const calls=[];
const adapter={
 async listCreativeAppsTools(){return[{name:'vgate_status',description:'Read MCP provider status',inputSchema:{type:'object',properties:{}},metadata:{family:'gateway',safety:'read-only'}}]},
 async invokeCreativeApps(name,args){calls.push({name,args});return{isError:false,content:[{type:'text',text:'gateway read test'}]}}
};
const broker=createCreativeToolBroker({store,pluginDir:path.join(root,'Plugins'),adapter});
const events=[];
const model=process.argv[2]||'qwen3.5:4b';
try{
 const response=await runAgentTurn({
  modelBackend:createOllama(),model,groupId:group.id,creativeBroker:broker,
  broker:{tools(){throw Error('Local Computer unavailable in safe Creative Apps test')}},
  registry:createPluginRegistry(path.join(root,'Plugins')),think:false,numPredict:512,maxRounds:10,maxActions:2,
  isPluginEnabled:p=>p.id==='CreativeApps',
  messages:[
   {role:'system',content:'You are Nori on Windows. The user explicitly authorizes saving the existing Blender executable path in this turn, and this test Group already has Allow All permission. You MUST discover Creative Apps Plugin, read its skill.md, search the creative_set_program_location metadata, then invoke nori_use_tool pluginId CreativeApps, name creative_set_program_location and arguments with provider blender and the exact user-given path. This is an isolated test fixture. You do not need to ask for another authorization; the Core Permission is Allow All. Do not invoke other plugins or claim that a Blender MCP bridge connected. Answer in Thai after the Tool returns.'},
   {role:'user',content:'Blender ของผมอยู่ที่ '+program+' ช่วยจำที่อยู่โปรแกรมไว้ใน Creative Apps ให้ด้วย'}
  ],
  onEvent:(name,item)=>{if(['agent_step','tool_result'].includes(name))events.push({name,step:item.step,toolName:item.toolName,status:item.status});}
 });
 const locationFile=path.join(temp,'Data','Plugins','CreativeApps','locations.json');
 const data=fs.existsSync(locationFile)?JSON.parse(fs.readFileSync(locationFile,'utf8')):null;
 const success=data?.providers?.blender?.path===program&&data.providers.blender.configured===false;
 console.log('REAL_OLLAMA_CREATIVE_LOCATION '+JSON.stringify({model,success,
  events,modelReply:response.content.slice(0,700),
  gatewayInvocations:calls.length}));
 if(!success)process.exitCode=2;
}finally{await broker.close();fs.rmSync(temp,{recursive:true,force:true})}
