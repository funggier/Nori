import fs from 'node:fs';
import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {features,cutPoints,decode,readEmbeddedConfig} from './paxa.js';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));let session,chars,ort;
function safeError(error){return /^Invalid Paxa|^Paxa model|^Invalid LocalONNX|^Native ONNX Runtime|^Unexpected Paxa|^Invalid Paxa slot/.test(error.message)?error.message:'LocalONNX inference failed; inspect model compatibility';}
async function init(){
 const {graph,config}=workerData,graphBytes=fs.readFileSync(graph);
 let cfg;try{cfg=JSON.parse(fs.readFileSync(config,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Invalid LocalONNX config.json');cfg=readEmbeddedConfig(graphBytes);}
 if(!Array.isArray(cfg.chars)||cfg.chars.length<3||cfg.chars.length>4096||cfg.chars.some(x=>typeof x!=='string'))throw Error('Invalid Paxa character vocabulary');
 chars=cfg.chars;ort=require('onnxruntime-node');
 try{session=await ort.InferenceSession.create(graphBytes,{executionProviders:['cpu'],graphOptimizationLevel:'all',extra:{session:{disable_quant_qdq:'1'}}});}catch{throw Error('Native ONNX Runtime could not load Paxa model (check model compatibility)');}
 if(session.inputNames.length!==1||session.inputNames[0]!=='features'||session.outputNames.length!==3)throw Error('Unexpected Paxa model I/O signature');
}
async function infer(samples){
 const cuts=cutPoints(samples),texts=[];for(let i=0;i<cuts.length-1;i++){
  const mel=features(samples.subarray(cuts[i],cuts[i+1]));if(mel.rows<2)continue;
  const output=await session.run({features:new ort.Tensor('float32',mel.data,[mel.rows,128])});const [logits,slots]=session.outputNames.map(name=>output[name]);const text=decode(logits,slots,chars).trim();if(text)texts.push(text);
 }return texts.join(' ');
}
try{
 await init();let busy=false;parentPort.on('message',async msg=>{
  if(msg.type==='close'&&!busy){await session.release();parentPort.close();return;}
  if(msg.type!=='infer'||busy||!(msg.samples instanceof Float32Array)||msg.samples.length>16000*120){parentPort.postMessage({type:'result',id:msg.id,ok:false,error:'LocalONNX invalid or busy request'});return;}
  busy=true;try{parentPort.postMessage({type:'result',id:msg.id,ok:true,text:await infer(msg.samples)});}catch(e){parentPort.postMessage({type:'result',id:msg.id,ok:false,error:safeError(e)});}finally{busy=false;}
 });parentPort.postMessage({type:'ready'});
}catch(e){await session?.release().catch(()=>{});parentPort.postMessage({type:'load-error',error:safeError(e)});parentPort.close();}
