import crypto from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {createRequire} from 'node:module';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
const fail=(message,status=503)=>Object.assign(Error(message),{status});
export function createStreamingONNXRuntime({packages}={}){
 if(!packages)throw TypeError('Model package manager required');let current=null,leased=false,closed=false,retain=false,desired=null;
 const catalog=()=>{let ready=true;try{require.resolve('onnxruntime-node');}catch{ready=false;}return packages.list().filter(m=>m.streaming).map(m=>({...m,available:ready}));};
 function status(){return current?{state:current.isReady?'ready':'loading',model:current.model,workerId:current.worker.threadId,leased,keepLoaded:retain}:{state:'unloaded',leased,keepLoaded:retain};}
 async function dispose(r){if(!r)return;if(current===r)current=null;if(!r.disposing){r.disposing=(async()=>{r.readyReject?.(fail('ONNX streaming worker unloaded',409));r.pending?.reject(fail('ONNX streaming worker unloaded',409));r.pending=null;await r.worker.terminate();})();}await r.disposing;}
 async function load(model){
  if(closed)throw fail('ONNX streaming runtime closed');
  if(current?.model===model){await current.ready;return current;}
  if(current)await dispose(current);
  const files=packages.resolve(model);if(files.adapter==='visai-openspeech-ctc-stream-v1'?(!files.graph||!files.frontend||!files.spec||!files.tokenizer):(!files.stream||!files.reader))throw fail('Select a supported streaming model with matching graphs',409);
  const worker=new Worker(new URL('./streaming-onnx-worker.js',import.meta.url),{workerData:files}),r={worker,model,isReady:false,pending:null};
  const {promise,resolve,reject}=Promise.withResolvers();r.ready=promise;r.readyReject=reject;current=r;
  worker.on('message',m=>{if(m.type==='ready'){r.isReady=true;r.readyReject=null;resolve();}else if(m.type==='load-error'){reject(fail(m.error,422));}else if(m.type==='result'&&r.pending?.id===m.id){const p=r.pending;r.pending=null;if(m.ok)p.resolve(m.data);else p.reject(fail(m.error,422));}});
  const lose=()=>{const e=fail('Native ONNX streaming worker exited');r.readyReject?.(e);r.pending?.reject(e);r.pending=null;if(current===r)current=null;};worker.on('error',lose);worker.on('exit',lose);
  try{await promise;return r;}catch(e){await dispose(r);throw e;}
 }
 function command(r,type,pcm){
  if(r!==current||!r.isReady||r.pending)throw fail('ONNX streaming worker unavailable or busy',409);
  const {promise,resolve,reject}=Promise.withResolvers(),id=crypto.randomUUID();r.pending={id,resolve,reject};r.worker.postMessage({id,type,...(pcm?{pcm}:{})});return promise;
 }
 async function acquire(settings,signal){
  if(closed||leased)throw fail('A ONNX streaming session is already active',409);
  if(settings.sttProvider!=='localonnx'||!catalog().some(e=>e.id===settings.sttModel&&e.available))throw fail('Choose an installed streaming LocalONNX model',409);
  leased=true;desired={...settings,enabled:true};retain=settings.sttKeepLoaded===true;let r,ended=false;
  const abort=()=>{if(r?.pending||!r?.isReady)void dispose(r||current).catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
  try{signal?.throwIfAborted();r=await load(settings.sttModel);signal?.throwIfAborted();}
  catch(e){leased=false;signal?.removeEventListener('abort',abort);if(r||current)await dispose(r||current);throw e;}
  let utterance=false;
  return {
   async open(){if(ended||utterance)throw fail('ONNX stream already active',409);await command(r,'open');utterance=true;
    return {push:pcm=>command(r,'push',pcm),async finalize(){const result=await command(r,'finish');utterance=false;return result;},async cancel(){if(!utterance)return;utterance=false;if(r.pending){await dispose(r);return;}if(current===r)await command(r,'cancel');}};
   },
   async close(){if(ended)return;ended=true;signal?.removeEventListener('abort',abort);try{if(current===r&&(r.pending||!retain))await dispose(r);else if(current===r&&utterance)await command(r,'cancel');}finally{leased=false;}if(!closed&&desired)await configure(desired);}
  };
 }
 async function configure(settings){desired={...settings};retain=!!(settings.enabled&&settings.sttKeepLoaded&&settings.sttProvider==='localonnx'&&settings.sttModel);if(leased)return;if(!retain){await dispose(current);return;}if(catalog().some(m=>m.id===settings.sttModel&&m.available))await load(settings.sttModel);else await dispose(current);}
 return {catalog,status,acquire,configure,
  async unload(model){if(leased&&current?.model===model)throw fail('Stop active Live Voice before removing this model',409);if(current?.model===model)await dispose(current);},
  async close(){closed=true;retain=false;leased=false;await dispose(current);}
 };
}
