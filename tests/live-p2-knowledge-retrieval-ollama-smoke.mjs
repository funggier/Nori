// Optional real-model acceptance of native, Group-scoped Workspace Knowledge retrieval.
// No external side-effecting tools are wired. Creates only isolated synthetic receipts under dist/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createStore} from '../src/core/storage.js';
import {createWorkspaceKnowledge} from '../src/core/workspace-knowledge.js';
import {createUnderstandingManager} from '../src/core/understanding.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createOllama} from '../src/core/ollama.js';
import {runAgentTurn} from '../src/core/agent.js';

const model=process.argv[2]||'qwen3.5:4b';
const dist=path.resolve('dist');
fs.mkdirSync(dist,{recursive:true});
const folder=fs.mkdtempSync(path.join(dist,'p2-live-knowledge-'));
const plugins=path.resolve('Plugins');
const store=createStore(path.join(folder,'Data'));
const knowledge=createWorkspaceKnowledge({store,isInstalled:()=>fs.existsSync(path.join(plugins,'EpiWeave','plugin.json'))});
const memory=createUnderstandingManager({store,pluginDir:plugins});
const registry=createPluginRegistry(plugins);
const ollama=createOllama();
const events=[];
const abort=new AbortController();
const timeout=setTimeout(()=>abort.abort(),150000);
try{
 const g=store.createGroup('Synthetic Knowledge Retrieval');
 const old=store.createSession(g.id,'Old synthetic Session',model);
 store.createSession(g.id,'New synthetic Session',model);
 const fakeRepo=path.join(folder,'synthetic-project');
 const oldest='b'.repeat(40);
 for(let i=0;i<8;i++){
  const head=i===0?oldest:(i+1).toString(16).repeat(40);
  const saved=knowledge.observe(g.id,{sessionId:old.id,pluginId:'LocalComputer',
   execution:{actionId:crypto.randomUUID(),toolName:'git_status',success:true,
    result:{content:[{type:'text',text:JSON.stringify({repo_root:fakeRepo,head,clean:i%2===0})}]}}});
  if(!saved)throw Error('Failed to seed isolated history receipt '+i);
 }
 const preloaded=knowledge.prompt(g.id);
 if(preloaded.includes(oldest))throw Error('Oldest receipt should not be in short automatic knowledge prompt');
 const chat=await runAgentTurn({
  modelBackend:ollama,model,registry,groupId:g.id,sessionId:old.id,
  memory,workspaceKnowledge:knowledge,broker:null,
  messages:[
   {role:'system',content:'You are Nori, a local AI agent in a synthetic test. Answer in Thai. You have read-only internal native tool nori_read_workspace_knowledge. For historical Group Git evidence not in the recent summary use this built-in tool. Query view=history kind=git_status limit=10 for records; it is not an external Tool. NEVER guess unseen SHA. Never call external tools. The following are only recent Group records: '+preloaded},
   {role:'user',content:'ช่วยตรวจสอบจาก Workspace Knowledge ที่บันทึกไว้ก่อนหน้านี้ว่า Git status ที่เก่าที่สุดของ SessionGroup มี commit SHA ใด (ตอบอย่างน้อย SHA 8 ตัวแรก) อย่าเดาและอย่าอ้างว่านี่คือสถานะ Git ปัจจุบัน'}
  ],
  think:false,numCtx:16384,numPredict:700,maxRounds:6,maxActions:0,signal:abort.signal,
  onEvent:(name,data)=>{if(name==='agent_step')events.push(data.step);}
 });
 const retrieved=events.includes('read_workspace_knowledge');
 const correct=chat.content.toLowerCase().includes(oldest.slice(0,8));
 const output={model,retrieved,correct,answer:chat.content.slice(0,600),steps:events,
  group:g.id,oldestShaPrefix:oldest.slice(0,8)};
 console.log('P2_REAL_OLLAMA_RETRIEVAL '+JSON.stringify(output));
 if(!retrieved||!correct)process.exitCode=2;
}catch(error){
 console.error('P2_REAL_OLLAMA_RETRIEVAL_ERROR '+(error?.stack||error));
 process.exitCode=1;
}finally{
 clearTimeout(timeout);
 knowledge.close();
 await memory.close();
 fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:120});
}
