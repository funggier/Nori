import fs from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {createRequire} from 'node:module';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
const MODEL='paxa-poopeyasr-50m';
const fail=(message,status=503)=>Object.assign(new Error(message),{status});
export function createLocalONNX({dataDir,packages}){
 const folder=path.join(dataDir,'Models','LocalONNX',MODEL);
 const graph=path.join(folder,'model.int8.onnx'), config=path.join(folder,'config.json');
 let active=null;
 function describe(){
   const entry={id:MODEL,label:'Paxa PoopeyASR 50M (INT8, CPU)',available:false};
   try{
     if(!fs.statSync(graph).isFile())throw new Error();
   }catch{return {...entry,reason:'Import authorized model.int8.onnx into Data/Models/LocalONNX/'+MODEL+' (config.json optional when embedded)'};}
   try{require.resolve('onnxruntime-node');}catch{return {...entry,reason:'Native ONNX Runtime CPU dependency not installed'};}
   return {...entry,available:true,reason:'Model file and runtime module present; compatibility verified on transcription'};
 }
 function list(){let nativeReady=true;try{require.resolve('onnxruntime-node');}catch{nativeReady=false;}return [describe(),...(packages?.list()||[]).map(m=>({...m,available:nativeReady,...(!nativeReady?{reason:'Native ONNX Runtime CPU dependency not installed'}:{})}))];}
 async function transcribe(data,signal,model=MODEL){
   signal?.throwIfAborted();
   let chosen={graph,config};if(model===MODEL){const status=describe();if(!status.available)throw fail(status.reason);}else{if(!packages)throw fail('Install the selected LocalONNX model first');chosen=packages.resolve(model);}
   if(active)throw fail('LocalONNX transcription already running',409);
   const worker=new Worker(new URL('./paxa-worker.js',import.meta.url),{workerData:{...chosen,samples:data.samples}});
   active=worker;
   let abort;
   try{return await new Promise((resolve,reject)=>{
     abort=()=>reject(signal?.reason||new DOMException('Aborted','AbortError'));
     signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
     worker.once('message',result=>{if(result.ok)resolve(result.text);else reject(fail(result.error,422));});
     worker.once('error',()=>reject(fail('Native LocalONNX worker failed')));
     worker.once('exit',code=>{reject(fail('Native LocalONNX worker exited'));});
   });}
   finally{signal?.removeEventListener('abort',abort);await worker.terminate();if(active===worker)active=null;}
 }
 return {describe,list,transcribe,async close(){if(active)await active.terminate();}};
}
