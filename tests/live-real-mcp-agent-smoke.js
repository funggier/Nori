import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createPluginRegistry} from '../src/core/plugins.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {createOllama} from '../src/core/ollama.js';
import {runAgentTurn} from '../src/core/agent.js';

// Live integration: real Ollama model + real copied MCP runtime.
// A test-only broker wrapper permits ONLY list_directory on the Nori project
// folder, so model mistakes cannot invoke mutating tools during the smoke test.
const nori=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const data=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-real-mcp-'));
const model=process.argv[2]||'qwen3.5:4b';
let underlying;
try{
  const store=createStore(path.join(data,'Data'));
  const group=store.createGroup('Real MCP Integration Test');
  store.setPluginAccess(group.id,'LocalComputer',true,0);
  store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
  const dir=path.join(nori,'Plugins');
  underlying=createToolBroker({pluginDir:dir,store});
  const tools={
    async tools(gid,query){
      return (await underlying.tools(gid,query)).filter(x=>x.name==='list_directory');
    },
    async prepare(gid,name,args){
      if(name!=='list_directory')throw new Error('Smoke test restricts tool to list_directory');
      if(typeof args?.path!=='string'||path.resolve(args.path).toLowerCase()!==nori.toLowerCase())
        throw new Error('Smoke test restricts directory to Nori root: '+nori);
      return underlying.prepare(gid,name,args);
    },
    execute:(...a)=>underlying.execute(...a),
    discard:(...a)=>underlying.discard(...a)
  };
  const result=await runAgentTurn({
    modelBackend:createOllama(),model,groupId:group.id,
    registry:createPluginRegistry(dir),broker:tools,think:false,numPredict:512,maxRounds:10,maxActions:1,
    messages:[
      {role:'system',content:'You are Nori running on Windows. Only use verified tool results. Your current project root is '+nori+'. To inspect it, first discover the Local Computer Plugin, read skill.md, find the list_directory tool, then call list_directory with path exactly '+nori+'.'},
      {role:'user',content:'Inspect the actual files in the Nori folder: '+nori+'. Use the Local Computer Plugin list_directory tool, then tell me whether README.md is present.'}
    ],
    onEvent:(event,payload)=>console.log('STEP '+event+' '+JSON.stringify({step:payload.step,toolName:payload.toolName,success:payload.success,status:payload.status,count:payload.count}))
  });
  const success=result.trace.filter(x=>x.toolName==='list_directory'&&x.status==='success').length===1;
  console.log('REAL_MCP_AGENT_SMOKE '+JSON.stringify({success,model,toolTrace:result.trace,answer:result.content.slice(0,400)}));
  if(!success)process.exitCode=2;
}finally{
  await underlying?.close();
  fs.rmSync(data,{recursive:true,force:true});
}
