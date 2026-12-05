import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';

const vendorRoot=path.dirname(fileURLToPath(import.meta.url));
const config=path.join(vendorRoot,'config','nori-default.json');
const entry=path.join(vendorRoot,'dist','server-stdio.js');
const safeTimeout=(n)=>Math.min(120000,Math.max(1000,Number(n)||25000));
const gatewayReadOnly=new Set(['vgate_status','vgate_list_providers','vgate_provider_connections',
  'vgate_provider_discover','vgate_provider_tools']);

export function createCreativeAppsAdapter({dataDir}){
  let client=null,transport=null,connecting=null;
  const connectionsFile=path.join(path.resolve(dataDir),'Plugins','CreativeApps','provider-connections.json');
  async function connect(){
    if(client)return client;
    if(connecting)return connecting;
    connecting=(async()=>{
      if(!fs.existsSync(config)||!fs.existsSync(entry))throw new Error('Creative Apps gateway runtime files are missing');
      fs.mkdirSync(path.dirname(connectionsFile),{recursive:true});
      const instance=new Client({name:'Nori Creative Apps',version:'0.1.0'},
        {versionNegotiation:{mode:'auto',probe:{timeoutMs:4000}}});
      instance.onclose=()=>{if(client===instance){client=null;transport=null;}};
      const io=new StdioClientTransport({
        command:process.execPath,
        args:[entry],cwd:vendorRoot,
        env:{
          ...process.env,
          PATH:path.dirname(process.execPath)+path.delimiter+(process.env.PATH||process.env.Path||''),
          VGATE_CONFIG:config,
          VGATE_PROVIDER_SETTINGS:connectionsFile,
          // The Nori adapter runs the gateway directly via stdio, never via
          // OpenAI Tunnel, public HTTP or the original VGate install.
        }
      });
      try{
        await instance.connect(io,{timeout:15000});
        client=instance;transport=io;return instance;
      }catch(error){try{await io.close()}catch{};throw error}
    })();
    try{return await connecting}
    finally{connecting=null}
  }
  return {
    async listCreativeAppsTools(){
      const c=await connect();let cursor,acc=[];
      do{
        const response=await c.listTools(cursor?{cursor}:undefined,{timeout:20000});
        acc.push(...(response.tools||[]));
        cursor=response.nextCursor;
        if(acc.length>2500)throw new Error('Creative Apps tool limit exceeded');
      }while(cursor);
      // Downstream routes can change after the SDK's registration is frozen.
      // Read live allowed schemas on the existing connection.
      const live=await c.callTool({name:'vgate_provider_tools',arguments:{}},{timeout:20000});
      const downstream=live.structuredContent?.tools;
      if(live.isError||!Array.isArray(downstream))throw new Error('Creative Apps could not read the live MCP catalog');
      if(downstream.length>2500)throw new Error('Creative Apps tool limit exceeded');
      return [...acc.filter(tool=>tool.name.startsWith('vgate_')),...downstream].map(t=>({
        name:t.name,
        description:t.description||'',
        inputSchema:t.inputSchema||{type:'object',properties:{}},
        metadata:{
          family: t.name.startsWith('vgate_')?'gateway':t.name.split('__')[0],
          safety:gatewayReadOnly.has(t.name)?'read-only':'application-change',
          annotations:t.annotations||{}
        }
      }));
    },
    async invokeCreativeApps(name,args={},timeMs=30000){
      const c=await connect();
      const call=name.startsWith('vgate_')?{name,arguments:args}:
        {name:'vgate_provider_invoke',arguments:{toolName:name,args}};
      return c.callTool(call,{timeout:safeTimeout(timeMs)});
    },
    async closeCreativeApps(){
      const t=transport;transport=null;client=null;connecting=null;
      if(t)await t.close().catch(()=>{});
    }
  };
}
