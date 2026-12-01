import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createOllama} from '../src/core/ollama.js';
import {runAgentTurn} from '../src/core/agent.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-real-model-understanding-'));
const model=process.argv[2]||'qwen3.5:4b';
const store=createStore(path.join(temp,'Data'));
const group=store.createGroup('Memory Runtime Smoke','Test saving one durable user decision');
store.setPluginPermission(group.id,'OngoingUnderstanding','allow',0,true); // Test-only explicit Allow All in an isolated temp Group.
const memory=createUnderstandingManager({store,pluginDir:path.join(root,'Plugins')});
const steps=[];
try{
 const result=await runAgentTurn({
   modelBackend:createOllama(),model,groupId:group.id,think:false,numPredict:512,
   maxRounds:10,maxActions:0,registry:createPluginRegistry(path.join(root,'Plugins')),
   broker:{tools(){throw new Error('No external Tool allowed in this memory smoke')}},
   memory,isPluginEnabled:p=>p.id==='OngoingUnderstanding',
   messages:[
     {role:'system',content:'You are Nori. The user explicitly requests to remember a decision in the current SessionGroup. You MUST discover the OngoingUnderstanding Plugin, read skill.md, call nori_read_understanding, then call nori_record_understanding(kind=decision, text exactly "Use independent SQLite memory per SessionGroup", expectedRevision from the read result). Do not use Local Computer or any other Tool. Answer briefly in Thai when saved.'},
     {role:'user',content:'จำเป็นข้อมูลความเข้าใจของกลุ่มนี้ด้วยนะครับ: Use independent SQLite memory per SessionGroup'}
   ],
   onEvent:(event,data)=>{if(event==='agent_step'){steps.push(data.step);console.log('MEMORY_STEP '+data.step);}}
 });
 const recorded=await memory.read(group.id);
 const succeeded=recorded.revision===1 && recorded.understanding.decisions.includes('Use independent SQLite memory per SessionGroup');
 console.log('REAL_MEMORY_SMOKE '+JSON.stringify({
   model,success:succeeded,revision:recorded.revision,steps,
   answer:result.content.slice(0,450),decisions:recorded.understanding.decisions,
   verification:(await memory.verify(group.id)).valid
 }));
 if(!succeeded)process.exitCode=2;
}finally{await memory.close();fs.rmSync(temp,{recursive:true,force:true})}
