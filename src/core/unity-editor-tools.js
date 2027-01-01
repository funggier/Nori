import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {probeUnityStartup} from './unity-startup-probe.js';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const template=fs.readFileSync(fileURLToPath(new URL('./unity/NoriUnityEditorBridge.cs',import.meta.url)));
const rootField={type:'string',description:'Exact absolute Unity project directory containing Assets and ProjectSettings/ProjectVersion.txt.'};
const schema=(extra={})=>({type:'object',properties:{projectPath:rootField,...extra},required:['projectPath'],additionalProperties:false});
export const unityEditorTools=[
 {name:'creative_unity_editor_open',description:'Open the exact Unity project using the specified absolute Unity.exe through the existing Windows desktop shell as a standard user. Do not launch Unity through a generic elevated shell. If an exact editor is already opening/open, inspect its status instead. Admission is not readiness; use creative_unity_editor_status. No elevation, no generic input.',inputSchema:{...schema({editorPath:{type:'string',description:'Exact absolute path to installed Unity.exe'}}),required:['projectPath','editorPath']},metadata:{family:'unity-editor-readiness',safety:'application-change'}},
 {name:'creative_unity_editor_install_bridge',description:'Explicitly install the Nori Editor-only refresh bridge into this exact Unity project. No network, no application launch, no game code changes; refuses to overwrite different source. One initial Unity import may be needed. Read creative_unity_editor_status to verify ready.',inputSchema:schema(),metadata:{family:'unity-editor-readiness',safety:'application-configuration'}},
 {name:'creative_unity_editor_status',description:'Read exact Unity project editor heartbeat and optional request receipt. No model, focus, script execution, or mutation. Distinguishes not_installed, waiting_for_editor, editor_offline, ready, compiling, compile_error, interrupted and requested. When the bridge is unavailable, checks the exact Windows Unity project for native alert text and button labels, and reports a bounded observationId only for recognized Safe Mode, Administrator Privileges Detected or Scene Backup Detected safe recovery actions. No buttons are clicked by status. ready for a request requires actual editor receipt; do not infer build readiness from admission.',inputSchema:schema({requestId:{type:'string',description:'Exact requestId from creative_unity_editor_refresh; omit for live editor status.'}}),metadata:{family:'unity-editor-readiness',safety:'read-only'}},
 {name:'creative_unity_editor_recover_startup',description:'Apply only the recognized safe recovery for the exact Windows Unity project: Enter Safe Mode, Restart as Standard User or Keep Backups, as reported by creative_unity_editor_status. Requires the fresh observationId; revalidates process creation identity, dialog and button before invoking Enter Safe Mode. Never clicks Ignore, Ignore Warning, Delete, Quit, unknown dialogs, or generic desktop input. Admission is not build readiness; inspect status again and repair compiler errors.',inputSchema:{...schema({observationId:{type:'string',pattern:'^[a-f0-9]{64}$',description:'Exact fresh startup.observationId returned by project status.'}}),required:['projectPath','observationId']},metadata:{family:'unity-editor-readiness',safety:'application-change'}},
 {name:'creative_unity_editor_refresh',description:'Queue a Refresh/Compile in the exact running Unity Editor through its project-local Nori bridge (not Windows keyboard). Returns an admitted requestId, not completed. Defaults to requesting actual C# compilation and domain reload; poll creative_unity_editor_status with exact requestId before Build. Refuses if editor unavailable, playing, busy, or another request is pending.',inputSchema:schema({forceCompile:{type:'boolean',description:'Default true; request script compilation after asset refresh.'}}),metadata:{family:'unity-editor-readiness',safety:'application-change'}}
];
const names=new Set(unityEditorTools.map(x=>x.name));
export const isUnityEditorTool=name=>names.has(name);
function error(msg,status=400){return Object.assign(new Error(msg),{status});}
function dir(root,part,create=false){
 let current=root;
 for(const item of part.split('/')){
  current=path.join(current,item);
  let st=fs.lstatSync(current,{throwIfNoEntry:false});
  if(!st&&create){fs.mkdirSync(current);st=fs.lstatSync(current);}
  if(!st)return null;
  if(st.isSymbolicLink()||!st.isDirectory())throw error('Editor bridge directory is not a regular project directory',422);
 }
 return current;
}
function project(input){
 const value=input?.projectPath;
 if(typeof value!=='string'||value.length>1500||!path.isAbsolute(value))throw error('Exact absolute Unity project path required');
 const root=fs.realpathSync(value);
 if(!fs.statSync(root).isDirectory()||!dir(root,'Assets')||!dir(root,'ProjectSettings')||!fs.statSync(path.join(root,'ProjectSettings','ProjectVersion.txt'),{throwIfNoEntry:false})?.isFile())throw error('Not a Unity project directory',422);
 return root;
}
function regular(file){const st=fs.lstatSync(file,{throwIfNoEntry:false});if(st&&(st.isSymbolicLink()||!st.isFile()))throw error('Bridge file must be a regular project file',422);return st;}
function json(file){
 const st=regular(file);if(!st)return null;
 if(st.size>64000)throw error('Bridge record exceeds bounded size',422);
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}
}
function result(data,failed=false){const body={contract:'nori.unity-editor.v1',...data,...(failed&&!Object.hasOwn(data,'dispatched')?{dispatched:false}:{})};return {isError:failed,structuredContent:body,content:[{type:'text',text:JSON.stringify(body)}]};}
function bridge(root){
 const folder=dir(root,'Assets/Editor');
 const file=folder?path.join(folder,'NoriUnityEditorBridge.cs'):null;
 if(!file||!regular(file))return 'not_installed';
 if(fs.statSync(file).size!==template.length||!fs.readFileSync(file).equals(template))return 'bridge_conflict';
 return 'installed';
}
function heartbeat(root){
 const folder=dir(root,'Library/NoriEditorBridge');if(!folder)return {status:'waiting_for_editor'};
 const h=json(path.join(folder,'heartbeat.json'));if(!h)return{status:'waiting_for_editor'};
 let alive=false;
 if(h.protocol===1&&uuid.test(h.instanceId||'')&&Number.isSafeInteger(h.pid)&&h.pid>0&&Math.abs(Date.now()-Date.parse(h.utc))<=8000){
  try{process.kill(h.pid,0);alive=true;}catch(e){alive=e.code==='EPERM';}
 }
 if(!alive)return{status:'editor_offline'};
 const status=h.isCompiling?'compiling':h.isUpdating?'updating':h.isPlaying?'playing':'ready';
 return {status,instanceId:h.instanceId,pid:h.pid,utc:h.utc};
}
function receipt(root,id,live){
 if(!uuid.test(id||''))throw error('Invalid Unity refresh requestId');
 const folder=dir(root,'Library/NoriEditorBridge');
 if(!folder)return {status:'unknown_request',requestId:id,editorStatus:live.status};
 const receipts=dir(root,'Library/NoriEditorBridge/Receipts');
 const r=receipts?json(path.join(receipts,id+'.json')):null;
 const allowed=['requested','refreshing','compiling','awaiting_domain_reload','ready','compile_error','interrupted','refresh_error'];
 if(r?.protocol===1&&r.requestId===id&&uuid.test(r.instanceId||'')&&allowed.includes(r.status)){
  const errors=Array.isArray(r.errors)?r.errors.slice(0,12).map(e=>String(e).slice(0,600)):[];
  return {status:r.status,requestId:id,instanceId:r.instanceId,editorStatus:live.status,canBuild:r.status==='ready'&&r.domainReloadObserved===true&&live.status==='ready'&&live.instanceId===r.instanceId,
   updatedUtc:r.updatedUtc??null,errors,domainReloadObserved:r.domainReloadObserved===true};
 }
 const p=json(path.join(folder,'request.json'));
 return p?.requestId===id&&p.protocol===1?{status:'requested',requestId:id,instanceId:p.instanceId,editorStatus:live.status,canBuild:false}:
  {status:'unknown_request',requestId:id,editorStatus:live.status,canBuild:false};
}
const startupActions={safe_mode_dialog:['enter_safe_mode','safe_mode_enter_requested','Enter Safe Mode'],admin_privileges_dialog:['restart_standard_user','standard_user_restart_requested','Restart as Standard User'],scene_backup_dialog:['keep_scene_backups','scene_backups_keep_requested','Keep Backups']};
const startupObservationId=(root,probe)=>crypto.createHash('sha256').update(JSON.stringify([root,probe.status,probe.pid,probe.processStartUtc,probe.windowHandle,probe.buttonHandle])).digest('hex');
const safeProbeIdentity=p=>Object.hasOwn(startupActions,p?.status)&&Number.isSafeInteger(p.pid)&&p.pid>0&&typeof p.processStartUtc==='string'&&Number.isFinite(Date.parse(p.processStartUtc))&&
  /^-?\d{1,16}$/.test(p.windowHandle||'')&&p.windowHandle!=='0'&&/^-?\d{1,16}$/.test(p.buttonHandle||'')&&p.buttonHandle!=='0';
const startupStatuses=new Set([...Object.keys(startupActions),'safe_mode_editor','unknown_dialog','editor_identity_ambiguous','startup_editor_observed','startup_probe_unavailable']);
async function inspectStartup(root,probe){
 let p;try{p=await probe({projectPath:root,action:'inspect'});}catch{p={status:'startup_probe_unavailable'};}
 if(!startupStatuses.has(p?.status))return null;
 const errors=Array.isArray(p.errors)?p.errors.filter(e=>typeof e==='string').slice(0,12).map(e=>e.slice(0,600)):[];
 const observation=safeProbeIdentity(p)?startupObservationId(root,p):null;
 const dialogs=Array.isArray(p.dialogs)?p.dialogs.slice(0,5).filter(d=>d&&typeof d.title==='string').map(d=>({
  title:d.title.slice(0,200),
  text:Array.isArray(d.text)?d.text.filter(x=>typeof x==='string').slice(0,8).map(x=>x.slice(0,1500)):[],
  buttons:Array.isArray(d.buttons)?d.buttons.filter(b=>b&&typeof b.label==='string').slice(0,12).map(b=>({label:b.label.slice(0,120),enabled:b.enabled===true})):[]
 })):[];
 return {status:Object.hasOwn(startupActions,p.status)&&!observation?'unknown_dialog':p.status,
   ...(Number.isSafeInteger(p.pid)&&p.pid>0?{pid:p.pid}:{}),
   errors,dialogs,...(typeof p.logStatus==='string'?{logStatus:p.logStatus.slice(0,60)}:{}),
   ...(observation?{observationId:observation,recoveryAction:startupActions[p.status][2]}:{}),
   ...(observation?{identity:{pid:p.pid,processStartUtc:p.processStartUtc,windowHandle:p.windowHandle,buttonHandle:p.buttonHandle}}:{})};
}
async function withStartup(root,base,probe,failed=false){
 if(base.status==='ready'||base.status==='compiling'||base.status==='updating'||base.status==='playing')return result(base,failed);
 const startup=await inspectStartup(root,probe);
 if(!startup)return result(base,failed);
 const {identity,...visible}=startup;
 const actionable=[...Object.keys(startupActions),'safe_mode_editor','unknown_dialog','editor_identity_ambiguous'].includes(startup.status);
 return result({...base,...(actionable?{status:startup.status,bridgeStatus:base.status}:{}),startup:visible,canBuild:false},failed);
}
async function recoverStartup(root,input,probe){
 if(typeof input.observationId!=='string'||!/^[a-f0-9]{64}$/.test(input.observationId))return result({status:'invalid_arguments',canBuild:false},true);
 const current=await inspectStartup(root,probe);
 if(!current?.identity||current.observationId!==input.observationId)return result({status:'startup_observation_changed',canBuild:false,message:'Inspect the exact project again; the known dialog is absent or changed.'},true);
 let receipt;const [action,accepted,label]=startupActions[current.status];
 try{receipt=await probe({projectPath:root,action,expected:current.identity});}catch{receipt={status:'startup_action_uncertain',dispatched:null};}
 if(receipt?.status===accepted&&receipt.dispatched===true&&receipt.pid===current.identity.pid)
  return result({status:receipt.status,dispatched:true,pid:receipt.pid,canBuild:false,message:label+' invoked. Check exact editor status; no build readiness claimed.'});
 const noEffect=receipt?.dispatched===false&&['startup_observation_changed','startup_action_unavailable','unknown_dialog','editor_identity_ambiguous','no_matching_editor','startup_editor_observed','safe_mode_editor'].includes(receipt.status);
 return result({status:noEffect?receipt.status:'startup_action_uncertain',dispatched:noEffect?false:null,canBuild:false,message:noEffect?'No recognized action dispatched. Inspect the current project.':'Action may have occurred. Inspect editor status; do not blindly retry.'},true);
}
const launchPending=new Map();
async function openEditor(root,input,probe){
 let editorPath;
 try{
  if(typeof input.editorPath!=='string'||!path.isAbsolute(input.editorPath)||path.basename(input.editorPath).toLowerCase()!=='unity.exe'||!regular(input.editorPath))throw error('Exact installed Unity.exe required');
  editorPath=fs.realpathSync(input.editorPath);
 }catch(e){return result({status:'invalid_arguments',canBuild:false,message:String(e.message).slice(0,350)},true);}
 const key=process.platform==='win32'?root.toLowerCase():root,now=Date.now();
 for(const [k,v] of launchPending)if(now-v>20000)launchPending.delete(k);
 if(launchPending.has(key))return result({status:'startup_action_unavailable',canBuild:false,message:'Editor launch already requested; inspect exact project before retrying.'},true);
 launchPending.set(key,now);
 let p;try{p=await probe({projectPath:root,action:'launch_standard_user',editorPath});}catch{p={status:'startup_action_uncertain',dispatched:null};}
 if(p?.status==='editor_launch_requested'&&p.dispatched===true)return result({status:p.status,dispatched:true,canBuild:false,message:'Unity launch requested through the standard desktop shell; inspect editor status.'});
 if(p?.dispatched===false){launchPending.delete(key);return result({status:p.status,dispatched:false,canBuild:false,message:'Unity launch not dispatched. Inspect the exact project and desktop status.'},true);}
 return result({status:'startup_action_uncertain',dispatched:null,canBuild:false,message:'Launch may have occurred; inspect exact project, do not blindly retry.'},true);
}
export function invokeUnityEditorTool(name,input,{startupProbe=probeUnityStartup}={}){
 let root;try{root=project(input);}catch(e){return result({status:'invalid_project',canBuild:false,message:String(e.message).slice(0,350)},true);}
 const allowed=new Set(['projectPath',...(name==='creative_unity_editor_status'?['requestId']:name==='creative_unity_editor_refresh'?['forceCompile']:name==='creative_unity_editor_recover_startup'?['observationId']:name==='creative_unity_editor_open'?['editorPath']:[])]);
 if(Object.keys(input).some(key=>!allowed.has(key)))return result({status:'invalid_arguments',canBuild:false,message:'Unexpected Unity Editor tool argument'},true);
 if(name==='creative_unity_editor_recover_startup')return recoverStartup(root,input,startupProbe);
 if(name==='creative_unity_editor_open')return openEditor(root,input,startupProbe);
 const state=bridge(root);
 if(name==='creative_unity_editor_install_bridge'){
  if(state==='bridge_conflict')return result({status:state,message:'Existing editor source differs. Preserve it; no overwrite.'},true);
  if(state==='installed')return result({status:'already_installed',editorStatus:heartbeat(root).status,requiresImport:heartbeat(root).status==='waiting_for_editor'});
  const folder=dir(root,'Assets/Editor',true);
  fs.writeFileSync(path.join(folder,'NoriUnityEditorBridge.cs'),template,{flag:'wx'});
  return result({status:'installed_waiting_for_editor',requiresImport:true,message:'Editor-only source installed. Unity must import it once; no editor readiness claimed.'});
 }
 if(name==='creative_unity_editor_status'){
  if(state!=='installed')return withStartup(root,{status:state,canBuild:false},startupProbe);
  const live=heartbeat(root);
  if(input.requestId!==undefined)return result(receipt(root,input.requestId,live));
  const folder=dir(root,'Library/NoriEditorBridge'),pending=folder?json(path.join(folder,'request.json')):null;
  if(pending?.protocol===1&&uuid.test(pending.requestId||''))return result({...receipt(root,pending.requestId,live),canBuild:false,pending:true});
  return withStartup(root,{...live,canBuild:false},startupProbe);
 }
 if(name!=='creative_unity_editor_refresh')throw error('Unknown Unity Editor tool');
 if(input.forceCompile!==undefined&&typeof input.forceCompile!=='boolean')return result({status:'invalid_arguments',canBuild:false,message:'forceCompile must be boolean'},true);
 if(state!=='installed')return withStartup(root,{status:state,canBuild:false},startupProbe,true);
 const live=heartbeat(root);if(live.status!=='ready')return withStartup(root,{...live,canBuild:false,message:'Unity cannot accept refresh until ready; inspect status.'},startupProbe,true);
 const folder=dir(root,'Library/NoriEditorBridge');
 const file=path.join(folder,'request.json');
 if(regular(file))return result({status:'request_pending',canBuild:false,requestId:json(file)?.requestId??null},true);
 const request={protocol:1,requestId:crypto.randomUUID(),instanceId:live.instanceId,forceCompile:input.forceCompile!==false,createdUtc:new Date().toISOString()};
 try{fs.writeFileSync(file,JSON.stringify(request),{flag:'wx'});}catch(e){if(e.code==='EEXIST')return result({status:'request_pending',canBuild:false},true);throw e;}
 return result({status:'requested',requestId:request.requestId,instanceId:request.instanceId,forceCompile:request.forceCompile,canBuild:false,message:'Request admitted; poll exact requestId. Do not start Build until ready receipt.'});
}
