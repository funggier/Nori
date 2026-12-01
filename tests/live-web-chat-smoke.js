import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createOllama} from '../src/core/ollama.js';
import {createWebToolBroker} from '../src/core/web-tools.js';
import {runAgentTurn} from '../src/core/agent.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-web-model-'));
const store=createStore(path.join(temp,'Data')),group=store.createGroup('Live Web Research');
store.setPluginAccess(group.id,'WebAccess',true,0);
const broker=createWebToolBroker({store,pluginDir:path.join(root,'Plugins')});
const model=process.argv[2]||'qwen3.5:4b';
const steps=[];
try{
 const result=await runAgentTurn({
   modelBackend:createOllama(),model,groupId:group.id,webBroker:broker,
   broker:{tools(){throw new Error('Local Computer not allowed in this smoke')}},
   creativeBroker:null,registry:createPluginRegistry(path.join(root,'Plugins')),
   isPluginEnabled:p=>p.id==='WebAccess',think:false,numPredict:720,
   maxRounds:9,maxActions:2,
   messages:[
     {role:'system',content:'You are Nori. The user asks to read a public website. You MUST discover WebAccess, read its skill.md, find the web_read Tool schema, then invoke nori_use_tool with pluginId WebAccess and name web_read to read https://example.com/. Only after the tool returns, answer in Thai and explicitly cite the exact https://example.com/ source URL. Never use Local Computer or another plugin.'},
     {role:'user',content:'กรุณาเปิดอ่าน https://example.com/ แล้วสรุปข้อมูลให้ พร้อมลิงก์อ้างอิงต้นฉบับ'}
   ],
   onEvent:(name,event)=>{if(name==='agent_step'||name==='tool_result'){
     steps.push({type:name,step:event.step,toolName:event.toolName,status:event.status});
   }}
 });
 const used=result.trace.some(t=>t.pluginId==='WebAccess'&&t.toolName==='web_read'&&t.status==='success');
 const cited=result.content.includes('https://example.com/');
 console.log('REAL_OLLAMA_WEB_ACCESS '+JSON.stringify({model,success:used&&cited,readToolUsed:used,
   citedSource:cited,trace:result.trace,steps,answer:result.content.slice(0,850)}));
 if(!used||!cited)process.exitCode=2;
}finally{await broker.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:4,retryDelay:150})}
