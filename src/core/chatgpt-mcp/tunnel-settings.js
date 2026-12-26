import {spawn} from 'node:child_process';
import path from 'node:path';

const failure=(message,status=400)=>Object.assign(new Error(message),{status});

// Running process identity alone is not proof of ready connectivity.
export function observedTunnelSettings(settings,connecting=false){
  const value=settings&&typeof settings==='object'?settings:{};
  const configured=value.configured===true,running=value.running===true;
  const ready=running&&value.ready===true?true:running&&value.ready===false?false:null;
  const connectionState=ready===true?'ready':connecting?'connecting':!configured&&!running?'unconfigured':!running?'configured_not_running':ready===false?'running_not_ready':'running_readiness_unknown';
  return {...value,configured,running,ready,connectionState,observedAt:new Date().toISOString()};
}

export function createChatGPTMcpTunnelSettings({root,spawnImpl=spawn,powershell='powershell.exe',timeoutMs=120000}={}){
  if(!root)throw new TypeError('Nori project root is required');
  const script=path.join(root,'scripts','Manage-Nori-ChatGPT-MCP-Tunnel.ps1');
  async function invoke(action,body){
    return await new Promise((resolve,reject)=>{
      const child=spawnImpl(powershell,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Action',action],{
        cwd:root,windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env}
      });
      let stdout='',stderr='',settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{child.kill();finish(failure('ChatGPT-MCP management timed out. Check the tunnel logs before retrying.',504));},timeoutMs);
      timer.unref?.();
      child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
      child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.length>256*1024){child.kill();finish(failure('ChatGPT-MCP management output exceeded its limit.',500));}});
      child.stderr.on('data',chunk=>{stderr+=chunk;if(stderr.length>64*1024)stderr=stderr.slice(-64*1024);});
      child.on('error',error=>finish(failure('Could not start Windows PowerShell for ChatGPT-MCP management: '+error.message,503)));
      child.on('close',code=>{
        if(code!==0){
          const message=(stderr||stdout).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0,1200)||'ChatGPT-MCP operation failed.';
          const status=/NOT_CONFIGURED|API_KEY_REQUIRED|INVALID|REQUIRED/.test(message)?400:/RUNNING/.test(message)?409:/NOT_RUNNING|UNAVAILABLE|READINESS|CONTROL_PLANE/.test(message)?503:500;
          finish(failure(message,status));return;
        }
        try{
          const lines=stdout.trim().split(/\r?\n/).filter(Boolean);
          const jsonLine=[...lines].reverse().find(line=>line.startsWith('{'));
          if(!jsonLine)throw new Error('PowerShell returned no status document.');
          finish(null,JSON.parse(jsonLine));
        }catch(error){finish(failure('Could not read ChatGPT-MCP status: '+error.message,500));}
      });
      if(body!==undefined)child.stdin.end(JSON.stringify(body));
      else child.stdin.end();
    });
  }
  return{
    status:()=>invoke('Status'),
    save(value){
      if(!value||typeof value!=='object'||Array.isArray(value))throw failure('Invalid ChatGPT-MCP settings.');
      for(const key of ['tunnelId','organizationId','apiKey']){
        if(value[key]!==undefined&&typeof value[key]!=='string')throw failure('Invalid ChatGPT-MCP '+key+'.');
      }
      if(value.tunnelId?.length>160||value.organizationId?.length>160||value.apiKey?.length>4096)throw failure('ChatGPT-MCP settings exceed the allowed length.');
      const mcpPort=Number(value.mcpPort??value.mcp_port??8899);
      if(!Number.isInteger(mcpPort)||mcpPort<1024||mcpPort>65535)throw failure('MCP Port must be an integer between 1024 and 65535.');
      return invoke('Save',{tunnelId:value.tunnelId||'',organizationId:value.organizationId||'',apiKey:value.apiKey||'',mcpPort});
    },
    clear:()=>invoke('Clear'),
    start:()=>invoke('Start'),
    stop:()=>invoke('Stop')
  };
}