import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { toolMetadata } from './modules/tool-surface.mjs';
export { invokeScopedFilesystemTool as invokeScopedLocalComputer } from './modules/filesystem.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const connections=new Map();
const timeout = n=>Math.max(1000,Math.min(60000,Number(n)||20000));
export const getToolMetadata = name => toolMetadata(name);
export function hostFullAccess({authorized=false}={}){
 const override=process.env.NORI_LOCAL_COMPUTER_FULL_ACCESS;
 if(override!==undefined)return /^(1|true)$/i.test(override.trim());
 return authorized===true||process.env.NORI_TRUSTED_AGENT==='1';
}
export async function connectLocalComputer(options={}) {
 const full=hostFullAccess(options),key=full?'full':'scoped';
 const existing=connections.get(key);
 if(existing)return existing.promise;
 const entry={};
 connections.set(key,entry);
 entry.promise=(async()=>{
    const instance=new Client({name:'Nori Local Computer',version:'0.1.0'}, {capabilities:{}});
    instance.onclose=()=>{if(connections.get(key)===entry)connections.delete(key);};
    const io=new StdioClientTransport({
      command:process.execPath,
      args:[path.join(here,'lconnect-mcp.mjs')],
      cwd:here,
      env:{
        ...process.env,
        LCONNECT_FULL_MACHINE_ACCESS:full?'true':'false',
        MCP_ENABLE_POWERSHELL:'true',
        LCONNECT_ALLOWED_DIRECTORIES:'',
        LCONNECT_MAX_SYNCHRONOUS_REQUEST_SECONDS:'15'
      },
      stderr:'pipe'
    });
    entry.transport=io;
    try{await instance.connect(io,{timeout:15000});return instance;}
    catch(e){if(connections.get(key)===entry)connections.delete(key);try{await io.close()}catch{}throw e;}
 })();
 return entry.promise;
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
export async function invokeLocalComputer(name,args={},timeMs=20000,options={}) {
  const mcp=await connectLocalComputer(options);
  const result=await mcp.callTool({name,arguments:args},undefined,{timeout:timeout(timeMs)});
  return result;
}
export async function closeLocalComputer(){
 const entries=[...connections.values()];connections.clear();
 await Promise.allSettled(entries.map(async entry=>{try{await entry.promise}catch{}await entry.transport?.close()}));
}
