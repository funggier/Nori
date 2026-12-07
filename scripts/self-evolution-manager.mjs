// Nori experimental out-of-Core Manager with local IPC and single controller lease.
// Test-only. Do NOT point at an active installed Nori; requires explicit marker.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import {createSlotSupervisor} from './self-evolution-supervisor.mjs';

const marker='experimental-manager.marker';
const MAX=8192;
const directory=root=>path.join(path.resolve(root),'Manager');
const socketPath=root=>{
 const canonical=path.resolve(root);
 const key=crypto.createHash('sha256').update(canonical.toLowerCase()).digest('hex').slice(0,24);
 return process.platform==='win32'?'\\\\.\\pipe\\nori-selfevo-'+key:
  path.join(directory(root),'manager.sock');
};
function requireExperimentalRoot(root){
 if(typeof root!=='string'||!path.isAbsolute(root))throw new Error('Experimental manager needs an absolute root');
 root=path.resolve(root);
 const proof=path.join(directory(root),marker);
 if(!fs.existsSync(proof)||!fs.statSync(proof).isFile())
  throw new Error('Refusing non-experimental root; missing Manager/experimental-manager.marker');
 if(fs.lstatSync(root).isSymbolicLink())throw new Error('Root must not be a link');
 return root;
}
function tokenFor(root){
 const file=path.join(directory(root),'ipc.token');
 if(!fs.existsSync(file)){
  try{fs.writeFileSync(file,crypto.randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600})}
  catch(error){if(error.code!=='EEXIST')throw error}
 }
 const token=fs.readFileSync(file,'utf8').trim();
 if(!/^[0-9a-f]{64}$/.test(token))throw new Error('Invalid manager token');
 return token;
}
const equalSecret=(a,b)=>{
 if(typeof a!=='string'||!/^[0-9a-f]{64}$/.test(a))return false;
 return crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
};

export function createExperimentalManager({root,port,node=process.execPath,startupTimeoutMs=3000}={}){
 root=requireExperimentalRoot(root);
 const token=tokenFor(root),address=socketPath(root);
 const supervisor=createSlotSupervisor({root,port,node,startupTimeoutMs});
 let server=null,stopped=false,pending=Promise.resolve();
 async function dispatch({action,slot}){
  switch(action){
   case 'status': return supervisor.inspectRecovery();
   case 'start': return supervisor.start(slot);
   case 'promote': return supervisor.switchTo(slot);
   case 'stop-core': await supervisor.stop();return supervisor.inspectRecovery();
   default: throw new Error('Unknown manager action');
  }
 }
 function listen(){
  if(server)throw new Error('Manager already listening');
  server=net.createServer(connection=>{
   connection.setEncoding('utf8');
   let request='',completed=false;
   connection.on('data',chunk=>{
    request+=chunk;
    if(request.length>MAX){completed=true;connection.destroy();return}
    const index=request.indexOf('\n');
    if(index<0||completed)return;
    completed=true;
    const raw=request.slice(0,index);
    // Queue operations so status and promotion cannot race one another.
    const task=pending.then(async()=>{
     let item;try{item=JSON.parse(raw)}catch{throw new Error('Invalid manager request')}
     if(!equalSecret(item.token,token))throw new Error('Unauthorized manager request');
     return dispatch(item);
    });
    pending=task.catch(()=>{});
    task.then(value=>connection.end(JSON.stringify({ok:true,value})+'\n'),
      error=>connection.end(JSON.stringify({ok:false,error:String(error?.message||error)})+'\n'));
   });
   connection.on('error',()=>{});
  });
  return new Promise((resolve,reject)=>{
   const fail=error=>{server=null;reject(error)};
   server.once('error',fail);
   server.listen(address,()=>{server.off('error',fail);resolve({address,root})});
  });
 }
 async function close(){
  if(stopped)return;
  stopped=true;
  await pending;
  await supervisor.stop();
  if(server){
   const current=server;
   await new Promise((resolve,reject)=>current.close(err=>err?reject(err):resolve()));
   server=null;
  }
  if(process.platform!=='win32'&&fs.existsSync(address))fs.rmSync(address,{force:true});
 }
 return {listen,close,inspect:()=>supervisor.inspectRecovery(),address};
}
export async function managerRequest({root,action,slot,timeoutMs=5000}={}){
 root=requireExperimentalRoot(root);
 const token=tokenFor(root);
 const address=socketPath(root);
 if(!['status','start','promote','stop-core'].includes(action))
  throw new Error('Unknown action');
 return new Promise((resolve,reject)=>{
  const client=net.createConnection(address);
  let done=false,output='';
  const settle=(error,result)=>{
   if(done)return;done=true;
   clearTimeout(watchdog);client.destroy();
   if(error)reject(error);else resolve(result);
  };
  const watchdog=setTimeout(()=>settle(new Error('Manager IPC timeout')),timeoutMs);
  client.on('connect',()=>client.write(JSON.stringify({action,slot,token})+'\n'));
  client.on('data',chunk=>{
   output+=String(chunk);
   if(output.length>32768)return settle(new Error('Manager reply too large'));
   const index=output.indexOf('\n');
   if(index<0)return;
   let result;try{result=JSON.parse(output.slice(0,index))}
   catch{return settle(new Error('Invalid manager reply'))}
   if(!result.ok)return settle(new Error(result.error||'Manager request rejected'));
   settle(null,result.value);
  });
  client.on('error',settle);
  client.on('end',()=>{if(!done)settle(new Error('Manager closed without response'))});
 });
}
const running=process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(running){
 const [mode,root,portOrSlot]=process.argv.slice(2);
 try{
  if(mode==='serve'){
   const port=Number(portOrSlot);
   const manager=createExperimentalManager({root,port});
   await manager.listen();
   process.stdout.write('Experimental Nori Manager IPC ready\n');
   // Keep manager independent of the Core. Graceful termination stops owned Core.
   let closing=false;
   const shutdown=async()=>{
    if(closing)return;closing=true;
    try{await manager.close();process.exit(0)}
    catch(error){process.stderr.write('Manager shutdown refused: '+error.message+'\n');process.exitCode=1}
   };
   process.once('SIGINT',shutdown);
   process.once('SIGTERM',shutdown);
  }else if(['status','start','promote','stop-core'].includes(mode)){
   const result=await managerRequest({root,action:mode,slot:portOrSlot});
   process.stdout.write(JSON.stringify(result,null,2)+'\n');
  }else throw new Error('Usage: node scripts/self-evolution-manager.mjs serve <isolated-root> <port> | status/start/promote/stop-core <isolated-root> [slot]');
 }catch(error){
  process.stderr.write('Experimental Manager: '+error.message+'\n');
  process.exitCode=1;
 }
}
