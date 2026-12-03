import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const err=(message,status=400)=>Object.assign(new Error(message),{status});
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function createToolBroker({pluginDir,store,adapter:injectedAdapter}){
  const root=path.resolve(pluginDir);
  const tickets=new Map();
  let adapterPromise=null;
  async function adapter(){
    if(injectedAdapter)return injectedAdapter;
    if(!adapterPromise){
      const file=path.join(root,'LocalComputer','vendor','nori-client.mjs');
      if(!fs.existsSync(file))throw err('Local Computer runtime is not installed',503);
      adapterPromise=import(pathToFileURL(file).href).catch(e=>{adapterPromise=null;throw e;});
    }
    return adapterPromise;
  }
  function ensureEnabled(groupId,pluginId='LocalComputer'){
    if(pluginId!=='LocalComputer')throw err('Plugin tool execution not yet supported for '+pluginId,501);
    if(!store.getPluginAccess(groupId).enabled?.[pluginId])throw err('Local Computer is disabled for this SessionGroup',403);
  }
  const registered=()=>fs.existsSync(path.join(root,'LocalComputer','plugin.json'));
  const availableTools=async(groupId)=>{
    // Discovery is intentionally available without Tool permission.
    // Reading a tool name, description or schema must not grant execution rights.
    store.getPluginAccess(groupId);
    if(!registered())throw err('Local Computer Plugin is not installed',404);
    const a=await adapter();
    const result=await a.listLocalComputerTools();
    return result;
  };
  function purge(){
    const time=Date.now();
    for(const [key,t] of tickets){if(time>t.expires)tickets.delete(key)}
  }
  function toAudit(groupId,entry){
    const base=path.join(store.baseDir,'SessionGroups',groupId,'Tools');
    fs.mkdirSync(base,{recursive:true});
    // Never persist raw tool inputs or potentially secret outputs in the audit log.
    fs.appendFileSync(path.join(base,'audit.jsonl'),JSON.stringify(entry)+'\n','utf8');
  }
  return {
    async tools(groupId,query=''){
      const list=await availableTools(groupId);
      const q=String(query).trim().toLowerCase();
      if(!q)return list;
      const direct=list.filter(t=>(t.name+' '+t.description+' '+t.metadata?.family).toLowerCase().includes(q));
      if(direct.length)return direct;
      // Natural language and MCP snake_case names differ. Rank read-only metadata;
      // execution still requires exact discovered tool names and Group permissions.
      const norm=s=>String(s||'').toLowerCase().replace(/[_-]/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      const ignored=new Set(['a','an','the','my','please','find','use','tool','tools','to','for','with','in','on','new']);
      const canonical=w=>({writing:'write',writer:'write',writes:'write',reading:'read',reader:'read',
        running:'run',runner:'run',tests:'test',testing:'test',files:'file',directories:'directory'}[w]||w);
      const terms=[...new Set(norm(q).split(/\s+/).map(canonical).filter(w=>w&&w.length>1&&!ignored.has(w)))];
      if(!terms.length)return [];
      return list.map(t=>{
        const name=norm(t.name),info=norm(t.description+' '+(t.metadata?.family||''));
        const score=terms.reduce((n,word)=>n+(name.includes(word)?5:info.includes(word)?1:0),0);
        return {tool:t,score};
      }).filter(v=>v.score>0).sort((a,b)=>b.score-a.score||a.tool.name.localeCompare(b.tool.name)).map(v=>v.tool);
    },
    async prepare(groupId,toolName,args){
      ensureEnabled(groupId);
      if(typeof toolName!=='string'||toolName.length>180)throw err('Invalid tool name');
      if(!isObject(args))throw err('Tool arguments must be a JSON object');
      const serialized=JSON.stringify(args);
      if(serialized.length>30000)throw err('Tool arguments too large',413);
      const tools=await availableTools(groupId);
      const found=tools.find(t=>t.name===toolName);
      if(!found)throw err('Unknown Local Computer tool',404);
      purge();
      if(tickets.size>1000)throw err('Too many pending tool approvals',429);
      const ticketId=crypto.randomUUID(),created=Date.now();
      const approval={ticketId,groupId,pluginId:'LocalComputer',toolName,args:JSON.parse(serialized),
        expires:created+120000,accessRevision:store.getPluginAccess(groupId).revision,
        description:found.description,risk:found.metadata?.safety||'unclassified',family:found.metadata?.family||'unknown'};
      tickets.set(ticketId,approval);
      const permission=store.getPluginAccess(groupId).permissions?.LocalComputer === 'allow' ? 'allow' : 'ask';
      return {ticketId,plugin:'Local Computer',toolName,arguments:approval.args,description:approval.description,
        risk:approval.risk,family:approval.family,expiresAt:new Date(approval.expires).toISOString(),
        permission,requiresConfirmation:permission==='ask'};
    },
    async execute(groupId,ticketId,confirmed){
      ensureEnabled(groupId);
      const permission=store.getPluginAccess(groupId).permissions?.LocalComputer === 'allow' ? 'allow' : 'ask';
      if(permission==='ask' && confirmed!==true)throw err('Explicit confirmation is required by SessionGroup permission',403);
      purge();
      const ticket=tickets.get(ticketId);
      if(!ticket||ticket.groupId!==groupId)throw err('Approval expired or not found',404);
      if(ticket.accessRevision!==store.getPluginAccess(groupId).revision){tickets.delete(ticketId);throw err('Plugin permission changed; prepare a new tool request',409);}
      tickets.delete(ticketId); // single-use even on tool error
      const actionId=crypto.randomUUID(),start=new Date().toISOString();
      const a=await adapter();
      let result,success=false,message='';
      try{
        result=await a.invokeLocalComputer(ticket.toolName,ticket.args,30000);
        success=!result?.isError;
        message=success?'completed':'tool returned isError';
        const body=JSON.stringify(result);
        if(body.length>150000)result={isError:!!result.isError,content:[{type:'text',text:body.slice(0,130000)+'\n[RESULT_TRUNCATED]'}]};
        return {actionId,toolName:ticket.toolName,success,result};
      }catch(e){
        message=String(e.message||e).slice(0,400);
        throw e;
      }finally{
        toAudit(groupId,{actionId,groupId,toolName:ticket.toolName,risk:ticket.risk,permission,
          confirmed:confirmed===true,startedAt:start,
          finishedAt:new Date().toISOString(),success,message});
      }
    },
    discard(groupId,ticketId){const ticket=tickets.get(ticketId);if(ticket?.groupId===groupId)tickets.delete(ticketId)},
    async close(){if(adapterPromise){const a=await adapterPromise;await a.closeLocalComputer?.()}}
  };
}
