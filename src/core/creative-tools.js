import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkedToolArguments,createToolResultCache} from './tool-result-delivery.js';
import {unityEditorTools,isUnityEditorTool,invokeUnityEditorTool} from './unity-editor-tools.js';
import {kritaTools,isKritaTool,createKritaService} from './krita-tools.js';
import {createNoteScript} from './notescript/index.js';
import {noteScriptTools,isNoteScriptTool,invokeNoteScriptTool} from './notescript/tools.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const readOnly=new Set(['vgate_status','vgate_list_providers','vgate_provider_connections',
  'vgate_provider_discover','vgate_provider_tools','creative_list_locations','creative_unity_editor_status','creative_krita_status','creative_krita_job_status','creative_notescript_status','creative_notescript_catalog','creative_notescript_validate']);
const providers=['roblox','blender','unity','godot','monogame','clipstudio','krita'];
const bounded=(s,max)=>String(s??'').trim().slice(0,max);
const meta=[...unityEditorTools,...kritaTools,...noteScriptTools,
 {name:'creative_set_program_location',
  description:'When the user tells Nori where Blender, Unity, Godot, Roblox Studio, MonoGame, Krita or CLIP STUDIO PAINT is installed OR where a project folder is, validate and save that real local path. For supported paths, also configure the underlying MCP provider. Other executable paths are saved as hints ONLY and do not imply MCP connected. Requires Creative Apps Plugin permission.',
  inputSchema:{type:'object',properties:{
   provider:{type:'string',enum:providers,description:'Which creative program?'},
   location:{type:'string',description:'Absolute existing Windows path provided by user, to executable (.exe), program installation folder or project folder'},
   purpose:{type:'string',enum:['auto','executable','project','folder'],description:'Meaning of path; if ambiguous use auto'}
  },required:['provider','location'],additionalProperties:false},
  metadata:{family:'creative-app-setup',safety:'application-configuration'}},
 {name:'creative_list_locations',description:'Read saved program and project locations, including whether their VGate bridge has been configured; no program is launched by this tool.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  metadata:{family:'creative-app-setup',safety:'read-only'}}
];

export class CreativeLocationRejected extends Error {
  constructor(cause){
    super(cause.message,{cause});
    this.status=cause.status||400;
  }
}

export function createCreativeToolBroker({pluginDir,store,adapter:injectedAdapter,unityStartupProbe,kritaProcessRunner,noteScript:injectedNoteScript}){
  const vendor=path.join(path.resolve(pluginDir),'CreativeApps','vendor');
  const krita=createKritaService({store,projectDir:path.dirname(path.resolve(pluginDir)),processRunner:kritaProcessRunner});
  const noteScript=injectedNoteScript??createNoteScript({dataDir:store.baseDir});
  let loader=null;
  const tickets=new Map();
  const resultCache=createToolResultCache();
  const locationsFile=path.join(store.baseDir,'Plugins','CreativeApps','locations.json');
  async function adapter(){
    if(injectedAdapter)return injectedAdapter;
    if(!loader){
      loader=import(pathToFileURL(path.join(vendor,'nori-client.mjs')).href)
        .then(module=>module.createCreativeAppsAdapter({dataDir:store.baseDir}))
        .catch(err=>{loader=null;throw err});
    }
    return loader;
  }
  function pluginInstalled(){return fs.existsSync(path.join(pluginDir,'CreativeApps','plugin.json'))}
  function access(gid){return store.getPluginAccess(gid)}
  function enabled(gid){
    if(!pluginInstalled())throw error('Creative Apps Plugin not installed',404);
    if(access(gid).enabled.CreativeApps!==true)throw error('Creative Apps is disabled in this SessionGroup',403);
  }
  function permission(gid){return access(gid).permissions.CreativeApps==='allow'?'allow':'ask'}
  function trimTickets(){const time=Date.now();for(const [id,t] of tickets)if(t.expire<time)tickets.delete(id)}
  function audit(gid,entry){
    const folder=path.join(store.baseDir,'SessionGroups',gid,'Tools');
    fs.mkdirSync(folder,{recursive:true});
    // Never record user-supplied paths, tool inputs, full outputs, credentials.
    fs.appendFileSync(path.join(folder,'audit.jsonl'),JSON.stringify(entry)+'\n','utf8');
  }
  function getLocations(){
    if(!fs.existsSync(locationsFile))return{version:1,providers:{}};
    const raw=JSON.parse(fs.readFileSync(locationsFile,'utf8'));
    if(raw?.version!==1||!object(raw.providers))throw error('Invalid Creative Apps saved location data',500);
    return raw;
  }
  function writeLocations(record){
    fs.mkdirSync(path.dirname(locationsFile),{recursive:true});
    const temp=locationsFile+'.'+crypto.randomUUID()+'.tmp';
    try{fs.writeFileSync(temp,JSON.stringify(record,null,2)+'\n',{encoding:'utf8',flag:'wx',mode:0o600});fs.renameSync(temp,locationsFile)}
    finally{fs.rmSync(temp,{force:true})}
  }
  function validateLocation({provider,location,purpose='auto'}={}){
    if(!providers.includes(provider))throw error('Unknown creative application; choose a supported provider');
    if(!['auto','executable','project','folder'].includes(purpose))throw error('Invalid path purpose');
    if(typeof location!=='string'||location.length>1500||!location.trim()||!path.isAbsolute(location.trim()))
      throw error('Please provide an absolute existing local program or project path');
    const absolute=path.resolve(location.trim());
    const info=fs.statSync(absolute,{throwIfNoEntry:false});
    if(!info)throw error('The specified program/project path does not exist: '+absolute,422);
    if(!info.isDirectory()&&!info.isFile())throw error('Path must be a file or a directory');
    if(purpose==='executable'&&!info.isFile()&&provider!=='clipstudio')
      throw error('An executable path must refer to an existing file',422);
    if(purpose==='project'&&!info.isDirectory())throw error('Project path must be a directory',422);
    const type=info.isFile()?'file':'directory';
    return{provider,absolute,purpose,type};
  }
  async function setProgramLocation(input){
    let validated;
    try{validated=validateLocation(input);}
    catch(cause){throw new CreativeLocationRejected(cause);}
    const {provider,absolute,purpose,type}=validated;
    let candidate=null,meaning='Saved an existing location hint; application MCP bridge is not yet confirmed.';
    if(provider==='clipstudio'){
      candidate=type==='file'?absolute:path.join(absolute,'CLIPStudioPaint.exe');
      if(fs.existsSync(candidate)&&fs.statSync(candidate).isFile()&&path.basename(candidate).toLowerCase()==='clipstudiopaint.exe'){
        meaning='CLIP STUDIO PAINT executable validated; attempting VGate connector configuration.';
      }else candidate=null;
    }else if(provider==='godot'&&type==='directory'&&fs.existsSync(path.join(absolute,'project.godot'))){
      candidate=absolute;meaning='Godot project.godot verified; attempting VGate project connection.';
    }else if(provider==='monogame'&&type==='directory'&&purpose==='project'){
      candidate=absolute;meaning='MonoGame workspace directory validated; attempting VGate workspace configuration.';
    }
    // Do not pretend that Blender/Unity/Roblox executable paths configure
    // their MCP editor bridges. These are independent add-ons/connectors.
    let connection='location_saved',configured=false,configError=null;
    if(candidate){
      const runtime=await adapter();
      const mapped=provider==='clipstudio'?{provider,executablePath:candidate}:
        provider==='godot'?{provider,projectPath:candidate}:{provider,allowedRoot:candidate};
      const result=await runtime.invokeCreativeApps('vgate_provider_configure',mapped,60000);
      if(result?.isError)configError=(result?.content||[]).map(x=>x.text||'').join(' ').slice(0,800)||'VGate could not configure provider';
      else{configured=true;connection='configured_unverified';}
    }
    const data=getLocations();
    const record={path:absolute,type,purpose,configured,connection,
      updatedAt:new Date().toISOString()};
    data.providers[provider]=record;
    writeLocations(data);
    return{
      isError:!!configError,structuredContent:{provider,...record,connection:configured?'configured_bridge_not_verified':connection,
        explanation:configured?'VGate accepted the connector settings. Check vgate_status before claiming the editor is ready.':
        provider==='blender'?'Blender executable/folder saved. Connecting still requires the Blender MCP add-on and its loopback host/port.':
        ['unity','roblox'].includes(provider)?'Installation location saved. Unity/Roblox MCP connector must separately detect a running editor bridge.':
        provider==='godot'?'Location saved. A folder with project.godot is needed to configure the Godot project bridge.':
        provider==='monogame'?'Location saved. Provide the project/workspace directory (purpose=project) to configure the allowed root.':
        provider==='krita'?'Location saved. Use creative_krita_status and install_bridge for the native drawing runner.':
        'Location saved. A valid CLIPStudioPaint.exe is required to configure the connector.',
        ...(configError?{configurationError:configError}:{})},
      content:[{type:'text',text:JSON.stringify({provider,...record,meaning,configError,
        status:configured?'VGate configured but live editor connection not verified':'Location saved, connector not confirmed'},null,2)}]
    };
  }
  const catalog=async gid=>{
    access(gid); // validate SessionGroup, but metadata itself requires no execution permission
    if(!pluginInstalled())throw error('Creative Apps Plugin not installed',404);
    try{const runtime=await adapter();return[...meta,...await runtime.listCreativeAppsTools()];}
    catch{/* Project-local Unity tools and setup metadata remain available when VGate is unavailable. */return meta.map(t=>({...t,metadata:{...t.metadata,gatewayCatalogStatus:'unavailable'}}));}
  };
  return{
    async tools(gid,query=''){
      const q=String(query).toLowerCase().trim();
      access(gid);if(!pluginInstalled())throw error('Creative Apps Plugin not installed',404);
      const localExact=meta.find(tool=>tool.name.toLowerCase()===q);if(localExact)return [localExact];
      const list=await catalog(gid);
      const exact=list.find(tool=>tool.name.toLowerCase()===q);
      if(exact)return [exact];
      if(/\bmcp\b|\b(?:connect|connection|disconnect|reconnect|bridge)\b|เชื่อม|สะพาน|บริดจ์/u.test(q)){
        const preferred=/disconnect|reconnect|ตัดการเชื่อม|ถอด|ปิด|เชื่อมใหม่|เชื่อมต่อใหม่/u.test(q)
          ?['vgate_provider_set_enabled','vgate_provider_tools','vgate_provider_connections']
          :['vgate_provider_connections','vgate_provider_discover','vgate_provider_configure',
            'vgate_provider_tools','vgate_provider_set_enabled','creative_set_program_location'];
        const matches=preferred.map(name=>list.find(tool=>tool.name===name)).filter(Boolean);
        if(matches.length)return matches;
      }
      const terms=q.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
      return list.filter(t=>{
        const search=[t.name,t.description,t.metadata?.family].join(' ').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ');
        return terms.every(term=>search.includes(term));
      });
    },
    readResult(gid,sessionId,actionId,options={}){enabled(gid);store.getSession(gid,sessionId);return resultCache.read(gid,sessionId,actionId,{...options,accessRevision:access(gid).revision});},
    async prepare(gid,name,args,{sessionId=null}={}){
      enabled(gid);
      if(typeof name!=='string'||!name||name.length>200)throw error('Invalid Creative Apps tool name');
      const serialized=checkedToolArguments(args);
      const tool=meta.find(t=>t.name===name)??(await catalog(gid)).find(t=>t.name===name);
      if(!tool)throw error('Unknown Creative Apps tool (refresh catalog after connecting a provider)',404);
      trimTickets();
      if(tickets.size>1000)throw error('Too many pending approvals',429);
      const ticketId=crypto.randomUUID(),created=Date.now();
      tickets.set(ticketId,{gid,name,args:JSON.parse(serialized),sessionId,revision:access(gid).revision,
        expire:created+120000,risk:readOnly.has(name)?'read-only':'application-change'});
      const mode=permission(gid);
      return{ticketId,plugin:'Creative Apps',toolName:name,arguments:args,description:tool.description||'',
        risk:readOnly.has(name)?'read-only':'application-change',family:tool.metadata?.family||'creative-app',
        expiresAt:new Date(created+120000).toISOString(),permission:mode,requiresConfirmation:mode==='ask'};
    },
    async execute(gid,ticketId,confirmed){
      enabled(gid);
      const mode=permission(gid);
      if(mode==='ask'&&confirmed!==true)throw error('Creative Apps Tool requires confirmation',403);
      trimTickets();
      const ticket=tickets.get(ticketId);
      if(!ticket||ticket.gid!==gid)throw error('Approval expired or not found',404);
      tickets.delete(ticketId);
      if(ticket.revision!==access(gid).revision)throw error('Creative Apps permission changed; prepare a new request',409);
      const actionId=crypto.randomUUID(),start=new Date().toISOString();
      let message='failure',success=false;
      try{
        let result;
        if(isUnityEditorTool(ticket.name))result=await invokeUnityEditorTool(ticket.name,ticket.args,{startupProbe:unityStartupProbe});
        else if(isKritaTool(ticket.name))result=await krita.invoke(ticket.name,ticket.args,{gid,sessionId:ticket.sessionId});
        else if(isNoteScriptTool(ticket.name))result=await invokeNoteScriptTool(noteScript,ticket.name,ticket.args);
        else if(ticket.name==='creative_set_program_location')result=await setProgramLocation(ticket.args);
        else if(ticket.name==='creative_list_locations'){
          result={isError:false,content:[{type:'text',text:JSON.stringify(getLocations(),null,2)}],
            structuredContent:getLocations()};
        }else{
          const runtime=await adapter();
          result=await runtime.invokeCreativeApps(ticket.name,ticket.args,60000);
        }
        // VGate forwards the downstream application's structured result.
        // An explicit downstream error is not success merely because the
        // JSON-RPC/MCP transport returned normally. Partial effects remain unknown.
        const proxy=ticket.name==='vgate_provider_invoke'||/^[a-z][a-z0-9_-]*__[A-Za-z0-9_-]+$/.test(ticket.name);
        const downstreamError=proxy&&result?.structuredContent?.status==='error';
        const transportSucceeded=object(result)&&result.isError!==true;
        if(!object(result))result={isError:true,content:[{type:'text',text:'Invalid gateway response; actual outcome unknown.'}]};
        if(downstreamError)result={...result,isError:true};
        success=result.isError!==true;
        message=success?'completed':downstreamError?'downstream application reported error':'MCP tool returned isError';
        result=resultCache.deliver(result,{groupId:gid,sessionId:ticket.sessionId,actionId,accessRevision:ticket.revision});
        return{actionId,toolName:ticket.name,success,result,...(downstreamError?{downstreamError:true,transportSucceeded}:{})};
      }catch(e){
        message=bounded(e.message||e,380);
        if(e instanceof CreativeLocationRejected)e.actionId=actionId;
        throw e;
      }
      finally{audit(gid,{actionId,groupId:gid,pluginId:'CreativeApps',toolName:ticket.name,
        risk:ticket.risk,permission:mode,confirmed:confirmed===true,
        startedAt:start,finishedAt:new Date().toISOString(),success,message})}
    },
    discard(gid,ticketId){if(tickets.get(ticketId)?.gid===gid)tickets.delete(ticketId)},
    activeCount(gid,sid){return krita.activeCount(gid,sid);},
    async close(){if(!injectedNoteScript)await noteScript.close();await krita.close();resultCache.clear();if(loader){const runtime=await loader;await runtime.closeCreativeApps?.();loader=null}}
  };
}
