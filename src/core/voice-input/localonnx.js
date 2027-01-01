import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {createRequire} from 'node:module';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
const MODEL='paxa-poopeyasr-50m';
const fail=(message,status=503)=>Object.assign(new Error(message),{status});
export function createLocalONNX({dataDir,packages}){
 const folder=path.join(dataDir,'Models','LocalONNX',MODEL),graph=path.join(folder,'model.int8.onnx'),config=path.join(folder,'config.json');
 let current=null,keep=false,active=false,closed=false;
 function describe(){const entry={id:MODEL,label:'Paxa PoopeyASR 50M (INT8, CPU)',available:false};
  try{if(!fs.statSync(graph).isFile())throw new Error();}catch{return {...entry,reason:'Import authorized model.int8.onnx into Data/Models/LocalONNX/'+MODEL+' (config.json optional when embedded)'};}
  try{require.resolve('onnxruntime-node');}catch{return {...entry,reason:'Native ONNX Runtime CPU dependency not installed'};}
  return {...entry,available:true,reason:'Model file and runtime module present; compatibility verified on transcription'};
 }
 function list(){let nativeReady=true;try{require.resolve('onnxruntime-node');}catch{nativeReady=false;}return [describe(),...(packages?.list()||[]).filter(m=>m.dictation!==false).map(m=>({...m,available:nativeReady,...(!nativeReady?{reason:'Native ONNX Runtime CPU dependency not installed'}:{})}))];}
 function selected(model){if(model===MODEL){const status=describe();if(!status.available)throw fail(status.reason);return {graph,config};}if(!packages)throw fail('Install the selected LocalONNX model first');const result=packages.resolve(model);if(result.adapter==='visai-openspeech-ctc-stream-v1')throw fail('Select a whole-clip dictation model; this VISAI package is for Live Voice',409);return result;}
 function residency(){return current&&current.worker.threadId>0?{state:current.ready?'ready':'loading',model:current.model,workerId:current.worker.threadId,keepLoaded:keep}:{state:'unloaded',keepLoaded:keep};}
 async function dispose(r){if(!r)return;if(current===r)current=null;if(!r.disposing){r.disposing=(async()=>{r.pending?.reject(fail('LocalONNX model unloaded',409));r.readyReject?.(fail('LocalONNX model unloaded',409));await r.worker.terminate();})()}await r.disposing;}
 async function start(model){
  if(closed)throw fail('LocalONNX service closed');const chosen=selected(model);
  if(current?.model===model&&current.worker.threadId>0){await current.promise;return current;}
  if(current)await dispose(current);
  const workerEntry=['visai-openspeech-ctc-offline-v1','pathumma-rnnt-offline-v1','typhoon-nemo-transducer-offline-v1'].includes(chosen.adapter)?'./offline-onnx-worker.js':'./paxa-worker.js';
  const worker=new Worker(new URL(workerEntry,import.meta.url),{workerData:chosen}),r={worker,model,ready:false,pending:null};
  const {promise,resolve,reject}=Promise.withResolvers();r.promise=promise;r.readyReject=reject;current=r;
  worker.on('message',msg=>{if(msg.type==='ready'){r.ready=true;r.readyReject=null;resolve();}else if(msg.type==='load-error'){r.readyReject=null;reject(fail(msg.error,422));}else if(msg.type==='result'&&r.pending?.id===msg.id){const pending=r.pending;r.pending=null;if(msg.ok)pending.resolve(msg.text);else pending.reject(fail(msg.error,422));}});
  const lose=error=>{r.pending?.reject(error);r.pending=null;if(!r.ready)reject(error);if(current===r)current=null;};
  worker.on('error',()=>lose(fail('Native LocalONNX worker failed')));worker.on('exit',()=>lose(fail('Native LocalONNX worker exited')));
  try{await promise;return r;}catch(e){await dispose(r);throw e;}
 }
 async function transcribe(data,signal,model=MODEL){
  signal?.throwIfAborted();if(active)throw fail('LocalONNX transcription already running',409);active=true;let r;
  const abort=()=>{r?.pending?.reject(signal.reason);if(r)void dispose(r).catch(()=>{});else if(current?.model===model)void dispose(current).catch(()=>{});};
  signal?.addEventListener('abort',abort,{once:true});
  try{r=await start(model);signal?.throwIfAborted();const {promise,resolve,reject}=Promise.withResolvers();const id=crypto.randomUUID();r.pending={id,resolve,reject};r.worker.postMessage({type:'infer',id,samples:data.samples});return await promise;}
  finally{signal?.removeEventListener('abort',abort);active=false;if(r&&(!keep||signal?.aborted))await dispose(r);}
 }
 return {describe,list,transcribe,residency,async setKeepLoaded(enabled,{model=MODEL}={}){keep=!!enabled;if(!keep){await dispose(current);return residency();}await start(model);return residency();},async unload(){keep=false;await dispose(current);return residency();},async close(){closed=true;keep=false;await dispose(current);}};
}
