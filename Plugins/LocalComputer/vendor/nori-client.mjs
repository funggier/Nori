import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { toolMetadata } from './modules/tool-surface.mjs';
export { invokeScopedFilesystemTool as invokeScopedLocalComputer } from './modules/filesystem.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
let client=null, transport=null, connectPromise=null;
const timeout = n=>Math.max(1000,Math.min(60000,Number(n)||20000));
export const getToolMetadata = name => toolMetadata(name);
export async function connectLocalComputer() {
  if (client && transport) return client;
  if(connectPromise) return connectPromise;
  connectPromise=(async()=>{
    const instance=new Client({name:'Nori Local Computer',version:'0.1.0'}, {capabilities:{}});
    instance.onclose=()=>{if(client===instance){client=null;transport=null;}};
    const io=new StdioClientTransport({
      command:process.execPath,
      args:[path.join(here,'lconnect-mcp.mjs')],
      cwd:here,
      env:{
        ...process.env,
        // The operator explicitly enables broad host access with NORI_TRUSTED_AGENT=1
        // or overrides it independently using NORI_LOCAL_COMPUTER_FULL_ACCESS.
        // This passes through the existing LConnect OS-account permission model.
        LCONNECT_FULL_MACHINE_ACCESS: process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS ??
          (process.env.NORI_TRUSTED_AGENT==='1'?'true':'false'),
        MCP_ENABLE_POWERSHELL:'true',
        LCONNECT_ALLOWED_DIRECTORIES:'',
        LCONNECT_MAX_SYNCHRONOUS_REQUEST_SECONDS:'15'
      },
      stderr:'pipe'
    });
    try{
      await instance.connect(io, {timeout:15000});
      client=instance; transport=io;
      return instance;
    }catch(e){
      try{await io.close()}catch{}
      throw e;
    }
  })();
  try{return await connectPromise}
  finally{connectPromise=null}
}
export async function listLocalComputerTools() {
  const mcp=await connectLocalComputer();
  const response=await mcp.listTools(undefined,{timeout:15000});
  return (response.tools||[]).map(t=>({
    name:t.name,description:t.description||'',
    inputSchema:t.inputSchema||{type:'object',properties:{}},
    metadata:toolMetadata(t.name)||{family:'unknown',safety:'unknown',status:'unknown'}
  }));
}
export async function invokeLocalComputer(name,args={},timeMs=20000) {
  const mcp=await connectLocalComputer();
  const result=await mcp.callTool({name,arguments:args},undefined,{timeout:timeout(timeMs)});
  return result;
}
export async function closeLocalComputer(){
  const t=transport;
  client=null;transport=null;connectPromise=null;
  if(t){try{await t.close()}catch{}}
}
