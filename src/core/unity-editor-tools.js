import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const template=fs.readFileSync(fileURLToPath(new URL('./unity/NoriUnityEditorBridge.cs',import.meta.url)));
const rootField={type:'string',description:'Exact absolute Unity project directory containing Assets and ProjectSettings/ProjectVersion.txt.'};
const schema=(extra={})=>({type:'object',properties:{projectPath:rootField,...extra},required:['projectPath'],additionalProperties:false});
export const unityEditorTools=[
 {name:'creative_unity_editor_install_bridge',description:'Explicitly install the Nori Editor-only refresh bridge into this exact Unity project. No network, no application launch, no game code changes; refuses to overwrite different source. One initial Unity import may be needed. Read creative_unity_editor_status to verify ready.',inputSchema:schema(),metadata:{family:'unity-editor-readiness',safety:'application-configuration'}},
 {name:'creative_unity_editor_status',description:'Read exact Unity project editor heartbeat and optional request receipt. No model, focus, script execution, or mutation. Distinguishes not_installed, waiting_for_editor, editor_offline, ready, compiling, compile_error, interrupted and requested. ready for a request requires actual editor receipt; do not infer build readiness from admission.',inputSchema:schema({requestId:{type:'string',description:'Exact requestId from creative_unity_editor_refresh; omit for live editor status.'}}),metadata:{family:'unity-editor-readiness',safety:'read-only'}},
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
function result(data,failed=false){const body={contract:'nori.unity-editor.v1',...data,...(failed?{dispatched:false}:{})};return {isError:failed,structuredContent:body,content:[{type:'text',text:JSON.stringify(body)}]};}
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
export function invokeUnityEditorTool(name,input){
 let root;try{root=project(input);}catch(e){return result({status:'invalid_project',canBuild:false,message:String(e.message).slice(0,350)},true);}
 const allowed=new Set(['projectPath',...(name==='creative_unity_editor_status'?['requestId']:name==='creative_unity_editor_refresh'?['forceCompile']:[])]);
 if(Object.keys(input).some(key=>!allowed.has(key)))return result({status:'invalid_arguments',canBuild:false,message:'Unexpected Unity Editor tool argument'},true);
 const state=bridge(root);
 if(name==='creative_unity_editor_install_bridge'){
  if(state==='bridge_conflict')return result({status:state,message:'Existing editor source differs. Preserve it; no overwrite.'},true);
  if(state==='installed')return result({status:'already_installed',editorStatus:heartbeat(root).status,requiresImport:heartbeat(root).status==='waiting_for_editor'});
  const folder=dir(root,'Assets/Editor',true);
  fs.writeFileSync(path.join(folder,'NoriUnityEditorBridge.cs'),template,{flag:'wx'});
  return result({status:'installed_waiting_for_editor',requiresImport:true,message:'Editor-only source installed. Unity must import it once; no editor readiness claimed.'});
 }
 if(name==='creative_unity_editor_status'){
  if(state!=='installed')return result({status:state,canBuild:false});
  const live=heartbeat(root);
  if(input.requestId!==undefined)return result(receipt(root,input.requestId,live));
  const folder=dir(root,'Library/NoriEditorBridge'),pending=folder?json(path.join(folder,'request.json')):null;
  if(pending?.protocol===1&&uuid.test(pending.requestId||''))return result({...receipt(root,pending.requestId,live),canBuild:false,pending:true});
  return result({...live,canBuild:false});
 }
 if(name!=='creative_unity_editor_refresh')throw error('Unknown Unity Editor tool');
 if(input.forceCompile!==undefined&&typeof input.forceCompile!=='boolean')return result({status:'invalid_arguments',canBuild:false,message:'forceCompile must be boolean'},true);
 if(state!=='installed')return result({status:state,canBuild:false},true);
 const live=heartbeat(root);if(live.status!=='ready')return result({...live,canBuild:false,message:'Unity cannot accept refresh until ready; inspect status.'},true);
 const folder=dir(root,'Library/NoriEditorBridge');
 const file=path.join(folder,'request.json');
 if(regular(file))return result({status:'request_pending',canBuild:false,requestId:json(file)?.requestId??null},true);
 const request={protocol:1,requestId:crypto.randomUUID(),instanceId:live.instanceId,forceCompile:input.forceCompile!==false,createdUtc:new Date().toISOString()};
 try{fs.writeFileSync(file,JSON.stringify(request),{flag:'wx'});}catch(e){if(e.code==='EEXIST')return result({status:'request_pending',canBuild:false},true);throw e;}
 return result({status:'requested',requestId:request.requestId,instanceId:request.instanceId,forceCompile:request.forceCompile,canBuild:false,message:'Request admitted; poll exact requestId. Do not start Build until ready receipt.'});
}
