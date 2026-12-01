import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPluginRegistry } from '../src/core/plugins.js';
import { createOllama } from '../src/core/ollama.js';
import { runAgentTurn } from '../src/core/agent.js';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const model=process.argv[2]||'qwen3.5:4b';
const steps=[];
const answer=await runAgentTurn({
 modelBackend:createOllama(), model, registry:createPluginRegistry(path.join(appRoot,'Plugins')),
 broker:{
  tools(){throw Error('No tool execution allowed in Skill-only smoke test')},
  prepare(){throw Error('No tool execution allowed in Skill-only smoke test')}
 },
 groupId:'skill-test-only',
 think:false,numPredict:480,maxRounds:8,maxActions:0,
 isPluginEnabled:p=>p.capabilities.skill&&!p.capabilities.tools,
 messages:[
  {role:'system',content:'You are Nori. Use Tool Calling only to find installed Skills and read their instructions. Never invoke Local Computer or modify the computer. For this task you MUST search MakePortableProgram by name and read its skill.md, then read references/validation.md before answering. Give a concise answer in Thai.'},
  {role:'user',content:'ใช้ MakePortableProgram อธิบายสั้น ๆ ว่าจะตรวจยืนยันการย้ายโฟลเดอร์ Nori อย่างไร โดยอ่านเอกสาร Skill ต้นฉบับก่อน'}
 ],
 onEvent:(kind,data)=>{if(kind==='agent_step')steps.push(data);console.log('STEP '+kind+' '+JSON.stringify(data).slice(0,350));}
});
const skill=steps.some(x=>x.step==='read_skill'&&x.pluginId==='MakePortableProgram');
const reference=steps.some(x=>x.step==='read_reference'&&x.pluginId==='MakePortableProgram');
console.log('SKILL_LIVE_SMOKE '+JSON.stringify({model,skillRead:skill,referenceRead:reference,noToolExecution:answer.trace.length===0,answer:answer.content.slice(0,550)}));
if(!skill||!reference||answer.trace.length!==0)process.exitCode=2;
