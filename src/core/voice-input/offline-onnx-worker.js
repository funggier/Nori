import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {createOfflineAdapter} from './offline-adapters.js';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
let adapter;
try{
 adapter=await createOfflineAdapter(require('onnxruntime-node'),workerData);
 let busy=false;
 parentPort.on('message',async m=>{
  if(m.type==='close'&&!busy){await adapter.close();parentPort.close();return;}
  if(m.type!=='infer'||busy||!(m.samples instanceof Float32Array)){parentPort.postMessage({type:'result',id:m.id,ok:false,error:'Invalid or busy offline ONNX request'});return;}
  busy=true;try{parentPort.postMessage({type:'result',id:m.id,ok:true,text:await adapter.transcribe(m.samples)});}catch(e){parentPort.postMessage({type:'result',id:m.id,ok:false,error:'Offline ONNX inference failed: '+String(e.message).slice(0,200)});}finally{busy=false;}
 });
 parentPort.postMessage({type:'ready'});
}catch(e){await adapter?.close();parentPort.postMessage({type:'load-error',error:'Offline ONNX model could not load: '+String(e.message).slice(0,200)});parentPort.close();}
