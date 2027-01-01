import fs from 'node:fs';
import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {features,cutPoints,decode,readEmbeddedConfig} from './paxa.js';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
let session;
async function run(){
 const {graph,config,samples}=workerData;
 const graphBytes=fs.readFileSync(graph);
 let cfg;try{cfg=JSON.parse(fs.readFileSync(config,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Invalid LocalONNX config.json');cfg=readEmbeddedConfig(graphBytes);}
 if(!Array.isArray(cfg.chars)||cfg.chars.length<3||cfg.chars.length>4096||cfg.chars.some(x=>typeof x!=='string'))throw Error('Invalid Paxa character vocabulary');
 const ort=require('onnxruntime-node');
 try{session=await ort.InferenceSession.create(graphBytes,{executionProviders:['cpu'],graphOptimizationLevel:'all',extra:{session:{disable_quant_qdq:'1'}}});}
 catch{throw Error('Native ONNX Runtime could not load Paxa model (check model compatibility)');}
 if(session.inputNames.length!==1||session.inputNames[0]!=='features'||session.outputNames.length!==3)throw Error('Unexpected Paxa model I/O signature');
 const cuts=cutPoints(samples),texts=[];
 for(let i=0;i<cuts.length-1;i++){
   const mel=features(samples.subarray(cuts[i],cuts[i+1]));if(mel.rows<2)continue;
   const output=await session.run({features:new ort.Tensor('float32',mel.data,[mel.rows,128])});
   const [logits,slots]=session.outputNames.map(name=>output[name]);
   const text=decode(logits,slots,cfg.chars).trim();if(text)texts.push(text);
 }
 return texts.join(' ');
}
try{const text=await run();await session?.release();parentPort.postMessage({ok:true,text});}
catch(error){await session?.release().catch(()=>{});parentPort.postMessage({ok:false,error: /^Invalid Paxa|^Paxa model|^Invalid LocalONNX|^Native ONNX Runtime|^Unexpected Paxa|^Invalid Paxa slot/.test(error.message)?error.message:'LocalONNX inference failed; inspect model compatibility'});}
