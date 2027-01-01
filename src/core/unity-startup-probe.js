import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const invoke=promisify(execFile);
const script=fileURLToPath(new URL('./unity/UnityStartupProbe.ps1',import.meta.url));

// Exact-project Windows startup probe, standard desktop launch or allowlisted safe recovery.
// A timeout during invocation is uncertain; never claim no effect.
export async function probeUnityStartup({projectPath,action='inspect',expected=null,editorPath=null}){
 if(process.platform!=='win32')return {status:'unsupported_platform',dispatched:false};
 const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 try{
  const {stdout}=await invoke(executable,['-NoProfile','-NonInteractive','-File',script],{
   windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:65536,
   env:{...process.env,_NORI_UNITY_STARTUP_REQUEST:Buffer.from(JSON.stringify({projectPath,action,expected,editorPath}),'utf8').toString('base64')}
  });
  const result=JSON.parse(stdout.trim());
  if(!result||typeof result.status!=='string')throw new Error('invalid response');
  return result;
 }catch{
  return {status:'startup_probe_unavailable',dispatched:action==='inspect'?false:null,message:'Windows Unity startup probe did not return a verified receipt. Do not retry an uncertain action; inspect the current editor state.'};
 }
}
