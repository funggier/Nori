import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
const MAX_FRAME=4_000_000,MAX_META=16_384;
const failure=(message,status=503)=>Object.assign(new Error(message),{status});
export function createNativeFrameDecoder(){
  let buffer=Buffer.alloc(0);
  return {push(chunk){
    if(!Buffer.isBuffer(chunk))chunk=Buffer.from(chunk);
    if(chunk.length>MAX_FRAME+32||buffer.length+chunk.length>2*(MAX_FRAME+32))throw failure('Invalid native frame buffer');
    buffer=buffer.length?Buffer.concat([buffer,chunk]):chunk;const out=[];
    while(buffer.length>=32){
      if(buffer.toString('ascii',0,4)!=='NWF1')throw failure('Invalid native frame magic');
      const length=buffer.readUInt32LE(4),width=buffer.readUInt32LE(8),height=buffer.readUInt32LE(12),x=buffer.readInt32LE(16),y=buffer.readInt32LE(20),timestamp=Number(buffer.readBigUInt64LE(24));
      if(length<4||length>MAX_FRAME||width<1||width>4096||height<1||height>2160||!Number.isSafeInteger(timestamp)||timestamp<1||Math.abs(x)>100000||Math.abs(y)>100000)throw failure('Invalid native frame dimensions or length');
      if(buffer.length<32+length)break;
      const image=Buffer.from(buffer.subarray(32,32+length));if(image[0]!==255||image[1]!==216||image.at(-2)!==255||image.at(-1)!==217)throw failure('Invalid native frame image');
      out.push({image,width,height,x,y,timestamp});buffer=buffer.subarray(32+length);
    }
    return out;
  }};
}
const normalized=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;
const integer=n=>Number.isSafeInteger(n);
const delta=n=>integer(n)&&Math.abs(n)<=1200;
const keys=new Set(['Enter','Tab','Escape','Backspace','Delete','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Space','Control+a','Control+z','Control+y','Control+l','Shift+Tab']);
export function nativeInputRecord(action,frame){
  const kind=action?.kind;
  if(kind==='type'){if(typeof action.text!=='string'||!action.text.length||action.text.length>4000)throw failure('Invalid input text',400);let hex='';for(let i=0;i<action.text.length;i++)hex+=action.text.charCodeAt(i).toString(16).padStart(4,'0');return 'text '+hex+'\n'}
  if(kind==='key'){if(!keys.has(action.key))throw failure('Unsupported native key',400);return 'key '+action.key+'\n'}
  if(kind==='restore')return 'restore\n';
  if(!['click','scroll','move','down','up','rightclick'].includes(kind)||!frame||![frame.x,frame.y,frame.width,frame.height].every(integer)||frame.width<1||frame.height<1||!normalized(action.x)||!normalized(action.y))throw failure('Invalid native pointer frame or position',412);
  const x=frame.x+Math.min(frame.width-1,Math.floor(action.x*frame.width)),y=frame.y+Math.min(frame.height-1,Math.floor(action.y*frame.height));
  let prefix='checked '+[frame.x,frame.y,frame.width,frame.height].join(' ')+' ';
  if(kind==='click'){const count=action.count??1;if(![1,2].includes(count))throw failure('Invalid click count',400);return prefix+'click '+x+' '+y+' '+count+'\n'}
  if(kind==='scroll'){if(!delta(action.dx)||!delta(action.dy))throw failure('Invalid wheel',400);return prefix+'wheel '+[x,y,action.dx,action.dy].join(' ')+'\n'}
  if(kind==='move')return prefix+'move '+x+' '+y+' '+(action.drag===true?1:0)+'\n';
  return prefix+kind+' '+x+' '+y+'\n';
}
export {encodeBrowserFrame} from '../../../src/core/nori-computer.js';
export function decodeBrowserFrame(bytes){
  if(bytes.length<8)throw failure('Incomplete browser frame');const m=bytes.readUInt32LE(0),n=bytes.readUInt32LE(4);
  if(m<2||m>MAX_META||n>MAX_FRAME||bytes.length!==8+m+n)throw failure('Invalid browser frame lengths');
  return {metadata:JSON.parse(bytes.subarray(8,8+m).toString('utf8')),image:bytes.subarray(8+m)};
}
function command(executable,args,{input='',env=process.env,timeout=8000}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{env,windowsHide:true,stdio:['pipe','pipe','pipe']});let out='',stderr='',done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value)};
    const timer=setTimeout(()=>{child.kill();finish(failure('Native browser operation timed out'))},timeout);
    child.on('error',()=>finish(failure('Native browser helper could not start')));
    child.stdout.on('data',b=>{out+=String(b);if(out.length>65536){child.kill();finish(failure('Native helper output exceeded bound'))}});
    child.stderr.on('data',b=>{if(stderr.length<2048)stderr+=String(b).slice(0,2048-stderr.length)});
    child.on('close',code=>finish(code===0?null:failure('Native browser operation failed: '+stderr.trim().slice(0,512)||'Native browser operation failed'),out.trim()));
    child.stdin.on('error',()=>{});child.stdin.end(input);
  });
}
const resolvePidScript=String.raw`
$ErrorActionPreference='Stop'
Add-Type @'
using System;using System.Runtime.InteropServices;
public static class NoriArgs {
 [DllImport("shell32.dll",SetLastError=true)]static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)]string s,out int n);
 [DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr h);
 public static string[] Parse(string s){int n;var p=CommandLineToArgvW(s,out n);if(p==IntPtr.Zero)return new string[0];try{var a=new string[n];for(int i=0;i<n;i++)a[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(p,i*IntPtr.Size));return a;}finally{LocalFree(p);}}
}
'@
$expected='--user-data-dir='+$env:NORI_LAUNCH_NATIVE_PROFILE
$rows=@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='chromium.exe'"|Where-Object {
 if(-not $_.CommandLine){return $false};$args=[NoriArgs]::Parse($_.CommandLine);
 if(@($args|Where-Object {$_ -like '--type=*'}).Count){return $false}
 if($env:NORI_LAUNCH_NATIVE_EXE -and $_.ExecutablePath -ine $env:NORI_LAUNCH_NATIVE_EXE){return $false}
 return $args -contains $expected
})
if($rows.Count-ne 1){throw 'Exactly one matching browser profile process required'};$rows[0].ProcessId
`;
export function createNativeWindowController({helper,profile,executablePath,fps=12}){
  if(process.platform!=='win32'||typeof helper!=='string'||!fs.existsSync(helper))throw failure('Native browser window helper is unavailable');
  const profilePath=path.resolve(profile),helperPath=path.resolve(helper);let identity=null,binding=null,child=null,latest=null,closed=false,stopPromise=Promise.resolve();const listeners=new Set();
  async function bind(){
    if(closed)throw failure('Native browser window closed',404);if(identity)return identity;
    if(!binding)binding=(async()=>{
      const value=await command('powershell.exe',['-NoProfile','-NonInteractive','-Command',resolvePidScript],{env:{...process.env,NORI_LAUNCH_NATIVE_PROFILE:profilePath,NORI_LAUNCH_NATIVE_EXE:executablePath||''},timeout:15000});
      if(!/^\d+$/.test(value))throw failure('Cannot locate unique native browser profile');
      let lastError;for(let j=0;j<5;j++){try{const p=JSON.parse(await command(helperPath,['probe',value]));if(String(p.pid)!==value||!/^\d+$/.test(p.hwnd)||!/^\d+$/.test(p.created))throw failure('Invalid native browser identity');if(closed)throw failure('Native browser window closed');identity=p;return identity}catch(e){lastError=e;if(closed)break;await new Promise(r=>setTimeout(r,200))}}
      throw lastError;
    })().finally(()=>{binding=null});
    return binding;
  }
  async function stop(){const p=child;if(!p)return stopPromise;child=null;latest=null;stopPromise=new Promise(resolve=>{p.once('close',resolve);if(!p.kill())resolve()});return stopPromise}
  function fail(error){for(const l of [...listeners]){try{l.error?.(error)}catch{}}listeners.clear();void stop()}
  async function subscribe(frame,error){
    if(closed)throw failure('Native browser window closed');const id=await bind();await stopPromise;
    if(closed)throw failure('Native browser window closed');const entry={frame,error};listeners.add(entry);
    if(!child){const p=spawn(helperPath,['capture',String(id.pid),id.hwnd,id.created,String(Math.max(1,Math.min(30,Number(fps)||12)))],{windowsHide:true,stdio:['ignore','pipe','pipe']});child=p;const decoder=createNativeFrameDecoder();let diagnostic='';
      p.stdout.on('data',b=>{if(child!==p)return;try{for(const f of decoder.push(b)){latest=f;for(const l of [...listeners]){try{l.frame(f)}catch{listeners.delete(l)}}}if(!listeners.size)void stop()}catch(e){fail(e)}});
      p.stderr.on('data',b=>{if(diagnostic.length<1024)diagnostic+=String(b).slice(0,1024-diagnostic.length)});
      p.on('error',()=>{if(child===p)fail(failure('Native capture could not start'))});
      p.on('close',()=>{if(child===p){child=null;latest=null;fail(failure('Native capture ended: '+diagnostic.trim().slice(0,512)))}});
    }
    if(latest)frame(latest);
    return async()=>{listeners.delete(entry);if(!listeners.size)await stop()};
  }
  async function input(action,frame=latest){const id=await bind();if(closed)throw failure('Native browser window closed');return command(helperPath,['input',String(id.pid),id.hwnd,id.created],{input:nativeInputRecord(action,frame)}).then(()=>({ok:true}))}
  async function probe(){const id=await bind();const p=JSON.parse(await command(helperPath,['probe',String(id.pid)]));if(p.hwnd!==id.hwnd||p.created!==id.created)throw failure('Native browser window identity changed');return p}
  async function address(op,text=''){const id=await bind();if(closed)throw failure('Native window closed');let record=op;if(op==='address-set'){if(typeof text!=='string'||text.length>4000)throw failure('Invalid address text',400);let hex='';for(let i=0;i<text.length;i++)hex+=text.charCodeAt(i).toString(16).padStart(4,'0');record+=' '+hex}
    const result=await command(helperPath,['input',String(id.pid),id.hwnd,id.created],{input:record+'\n'});
    if(op==='address-read'){const m=result.match(/^VALUE(?: ([0-9a-f]*))?$/i);if(!m||((m[1]||'').length%4))throw failure('Invalid native address response');let value='';const data=m[1]||'';for(let i=0;i<data.length;i+=4)value+=String.fromCharCode(parseInt(data.slice(i,i+4),16));return value}
    return result==='OK';}
  return {bind,probe,subscribe,input,address,get latest(){return latest},get identity(){return identity},get viewers(){return listeners.size},async close(){closed=true;listeners.clear();await stop()}};
}
