import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {classifyLocalBlocker,createLocalPathGrants,localBlocker,scopedReadTools,absoluteScopePath} from './local-scope.js';

const err=(message,status=400,blocker)=>Object.assign(new Error(message),{status,...(blocker?{blocker}:{})});
const blocked=(kind,status)=>{const blocker=localBlocker(kind);return err(blocker.message,status,blocker);};
function canGrantToolPath(adapter,name,requested){
  if(typeof adapter.invokeScopedLocalComputer!=='function'||!scopedReadTools.includes(name))return false;
  try{absoluteScopePath(requested);return true;}catch{return false;}
}
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const lookupTool={
  name:'local_process_lookup',
  description:'Identify a local Windows process by one PID, local TCP/UDP port, or executable name. For a port, returns each owning PID and binding; for a PID, returns the process identity and creation time. ค้นโปรเซสจาก PID พอร์ต หรือชื่อโปรแกรม',
  inputSchema:{type:'object',properties:{
    pid:{type:'integer',minimum:1,maximum:4294967295},
    port:{type:'integer',minimum:1,maximum:65535},
    name:{type:'string',minLength:1,maxLength:128},
    protocol:{type:'string',enum:['tcp','udp','both'],description:'Port lookup only. Defaults to both.'}
  },oneOf:[{required:['pid']},{required:['port']},{required:['name']}],additionalProperties:false},
  metadata:{family:'process-advanced',safety:'read-only'}
};
const lookupRoutes={pid:'process_details',port:'port_owner',name:'find_process'};
function processQuery(args){
  const keys=Object.keys(args);
  const selections=keys.filter(key=>Object.hasOwn(lookupRoutes,key));
  if(selections.length!==1||keys.some(key=>!Object.hasOwn(lookupRoutes,key)&&key!=='protocol'))
    throw err('Provide exactly one of pid, port, or name');
  const key=selections[0],value=args[key];
  if(key==='name'){
    if(typeof value!=='string'||!value.trim()||value.length>128)throw err('Invalid process name');
  }else if(!Number.isInteger(value)||value<1||value>(key==='pid'?4294967295:65535)){
    throw err('Invalid '+key);
  }
  if('protocol' in args&&(key!=='port'||!['tcp','udp','both'].includes(args.protocol)))
    throw err('Protocol must be tcp, udp or both, and requires a port');
  return {toolName:lookupRoutes[key],args:{[key]:key==='name'?value.trim():value,
    ...(key==='name'?{limit:30}:{}),...(key==='port'?{protocol:args.protocol??'both'}:{})}};
}
export function createToolBroker({pluginDir,store,adapter:injectedAdapter,unifiedPermission=false}){
  const root=path.resolve(pluginDir);
  const tickets=new Map();
  const grants=createLocalPathGrants(store.baseDir);
  let adapterPromise=null,closePromise=null;
  async function adapter(){
    if(injectedAdapter)return injectedAdapter;
    if(!adapterPromise){
      const file=path.join(root,'LocalComputer','vendor','nori-client.mjs');
      if(!fs.existsSync(file))throw blocked('tool_unavailable',503);
      adapterPromise=import(pathToFileURL(file).href).catch(()=>{adapterPromise=null;throw blocked('connector_unavailable',503);});
    }
    return adapterPromise;
  }
  function ensureEnabled(groupId,pluginId='LocalComputer'){
    if(pluginId!=='LocalComputer')throw blocked('tool_unavailable',501);
    if(!store.getPluginAccess(groupId).enabled?.[pluginId])throw blocked('plugin_disabled',403);
  }
  const registered=()=>fs.existsSync(path.join(root,'LocalComputer','plugin.json'));
  const availableTools=async(groupId)=>{
    // Discovery is intentionally available without Tool permission.
    // Reading a tool name, description or schema must not grant execution rights.
    store.getPluginAccess(groupId);
    if(!registered())throw blocked('tool_unavailable',404);
    const a=await adapter();
    let result;
    try{result=await a.listLocalComputerTools();}
    catch(error){
      const blocker=classifyLocalBlocker(error)||localBlocker('connector_unavailable');
      throw err(blocker.message,503,blocker);
    }
    if(!Array.isArray(result))throw blocked('connector_unavailable',503);
    return [...(result.some(tool=>Object.values(lookupRoutes).includes(tool.name))?[lookupTool]:[]),...result];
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
    // The HTTP Chat entrypoint may call these only for an explicit operator command.
    async grantPath(groupId,root){
      ensureEnabled(groupId);
      const a=await adapter();
      if(typeof a.invokeScopedLocalComputer!=='function')
        throw blocked('tool_unavailable',501);
      try{return await grants.grant(groupId,root,()=>ensureEnabled(groupId));}
      catch(error){
        if(error.status)throw error;
        const blocker=classifyLocalBlocker(error);
        throw err(blocker?.message||error.message,blocker?.kind==='os_permission'?403:400,blocker);
      }
    },
    revokePath(groupId,root){
      store.getPluginAccess(groupId);
      try{return grants.revoke(groupId,root);}
      catch(error){throw err(error.message,400);}
    },
    async tools(groupId,query=''){
      const list=await availableTools(groupId);
      const q=String(query).trim().toLowerCase();
      if(!q)return list;
      const exact=list.find(tool=>tool.name.toLowerCase()===q);
      if(exact)return [exact];
      if(/\b(?:pid|port (?:owner|[0-9]+)|process lookup|process by|process name|find process)\b|โปรเซส|โพรเซส|พอร์ต/u.test(q)){
        const preferred=/\bport\b|พอร์ต/u.test(q)
          ?['local_process_lookup','port_owner','list_listening_ports','tcp_connections','udp_endpoints']
          :['local_process_lookup','process_details','find_process','process_tree','wait_process','restart_process'];
        const matches=preferred.map(name=>list.find(tool=>tool.name===name)).filter(Boolean);
        if(matches.length)return matches;
      }
      const direct=list.filter(t=>(t.name+' '+t.description+' '+t.metadata?.family).toLowerCase().includes(q));
      if(direct.length)return direct;
      // Natural language and MCP snake_case names differ. Rank read-only metadata;
      // execution still requires exact discovered tool names and Group permissions.
      const norm=s=>String(s||'').toLowerCase().replace(/[_-]/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      const tokens=s=>new Set(norm(s).split(/\s+/).map(canonical).filter(Boolean));
      const ignored=new Set(['a','an','the','my','please','find','use','tool','tools','to','for','with','in','on','new','no','not','none','without','any']);
      const canonical=w=>({writing:'write',writer:'write',writes:'write',reading:'read',reader:'read',
        running:'run',runner:'run',tests:'test',testing:'test',files:'file',folders:'folder',directories:'directory',ports:'port',processes:'process'}[w]||w);
      const terms=[...new Set(norm(q).split(/\s+/).map(canonical).filter(w=>w&&w.length>1&&!ignored.has(w)))];
      if(!terms.length)return [];
      return list.map(t=>{
        const name=tokens(t.name),info=tokens(t.description+' '+(t.metadata?.family||''));
        const score=terms.reduce((n,word)=>n+(name.has(word)?5:info.has(word)?1:0),0);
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
      if(!found)throw blocked('tool_unavailable',404);
      // Reject malformed required parameters before a mutation can acquire a
      // write-ahead journal. The live connector remains the full validator.
      const schema=found.inputSchema;
      for(const key of schema?.required??[]){
        if(!Object.hasOwn(args,key))throw err('Missing required tool argument: '+key);
        const rule=schema.properties?.[key],value=args[key];
        if(rule?.type==='string'&&(typeof value!=='string'||(rule.minLength??0)>value.length))
          throw err('Invalid string tool argument: '+key);
        if(rule?.type==='array'&&!Array.isArray(value))throw err('Invalid array tool argument: '+key);
        if(rule?.type==='integer'&&!Number.isInteger(value))throw err('Invalid integer tool argument: '+key);
        if(rule?.type==='boolean'&&typeof value!=='boolean')throw err('Invalid boolean tool argument: '+key);
      }
      if(toolName===lookupTool.name){
        const route=processQuery(args);
        if(!tools.some(tool=>tool.name===route.toolName&&tool.metadata?.safety==='read-only'))
          throw blocked('tool_unavailable',503);
      }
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
      if(permission==='ask' && confirmed!==true)throw blocked('approval_required',403);
      purge();
      const ticket=tickets.get(ticketId);
      if(!ticket||ticket.groupId!==groupId)throw err('Approval expired or not found',404);
      if(ticket.accessRevision!==store.getPluginAccess(groupId).revision){tickets.delete(ticketId);throw err('Plugin permission changed; prepare a new tool request',409);}
      tickets.delete(ticketId); // single-use even on tool error
      const actionId=crypto.randomUUID(),start=new Date().toISOString();
      let result,success=false,message='',blocker=null,grant=null;
      let scopeSupported=false;
      const route=ticket.toolName===lookupTool.name?processQuery(ticket.args):ticket;
      const requestedPath=route.args.path;
      try{
        const a=await adapter();
        // Only the broker derives host access from a validated single-use ticket.
        // Model-supplied arguments cannot choose the connection's access mode.
        const authorized=unifiedPermission&&(permission==='allow'||confirmed===true);
        const fullAccess=authorized&&typeof a.hostFullAccess==='function'&&a.hostFullAccess({authorized:true});
        if(ticket.accessRevision!==store.getPluginAccess(groupId).revision)throw err('Plugin permission changed; prepare a new tool request',409);
        ensureEnabled(groupId);
        scopeSupported=!fullAccess&&canGrantToolPath(a,route.toolName,requestedPath);
        if(scopeSupported)grant=grants.matching(groupId,route.toolName,requestedPath);
        result=grant?await a.invokeScopedLocalComputer(route.toolName,route.args,grant.root):
          await a.invokeLocalComputer(route.toolName,route.args,30000,{authorized});
        if(!isObject(result))throw blocked('connector_unavailable',503);
        success=!result.isError;
        blocker=success?null:classifyLocalBlocker(result,{scopeSupported:scopeSupported&&!grant,requestedPath});
        message=success?'completed':blocker?.kind||'tool returned isError';
        if(blocker)result={isError:true,content:[{type:'text',text:blocker.message}]};
        const body=JSON.stringify(result);
        if(body.length>150000)result={isError:!!result.isError,content:[{type:'text',text:body.slice(0,130000)+'\n[RESULT_TRUNCATED]'}]};
        return {actionId,toolName:ticket.toolName,success,result,...(blocker?{blocker}:{})};
      }catch(error){
        blocker=error.blocker||classifyLocalBlocker(error,{scopeSupported:scopeSupported&&!grant,requestedPath});
        message=blocker?.kind||'tool invocation failed';
        if(blocker)throw err(blocker.message,error.status||503,blocker);
        throw error;
      }finally{
        toAudit(groupId,{actionId,groupId,toolName:ticket.toolName,risk:ticket.risk,permission,
          confirmed:confirmed===true,startedAt:start,
          finishedAt:new Date().toISOString(),success,message,
          ...(grant?{pathGrantId:grant.id}:{})});
      }
    },
    discard(groupId,ticketId){const ticket=tickets.get(ticketId);if(ticket?.groupId===groupId)tickets.delete(ticketId)},
    async close(){
      // Both injected and lazy runtime adapters are owned by this broker.
      // Server shutdown and explicit teardown can overlap; share the result.
      if(!closePromise)closePromise=(async()=>{
        const a=injectedAdapter??(adapterPromise?await adapterPromise:null);
        await a?.closeLocalComputer?.();
      })();
      return closePromise;
    }
  };
}
