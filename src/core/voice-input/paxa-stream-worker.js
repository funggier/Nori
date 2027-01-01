import fs from 'node:fs';
import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {createPaxaStream} from './paxa-stream.js';
import {readEmbeddedConfig} from './paxa.js';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
let step,reader,stream=null,busy=false;
const reply=(id,ok,data)=>parentPort.postMessage({type:'result',id,ok,...(ok?{data}:{error:data})});
const sig=(s,ins,outs)=>ins.length===s.inputNames.length&&outs.length===s.outputNames.length&&ins.every(x=>s.inputNames.includes(x))&&outs.every(x=>s.outputNames.includes(x));
try{
 const cfg=JSON.parse(fs.readFileSync(workerData.config,'utf8')),ort=require('onnxruntime-node');
 const graph=fs.readFileSync(workerData.stream),read=fs.readFileSync(workerData.reader);
 // Every graph is package hash-bound; compare embedded configurations with supplied vocab/dimensions.
 const agree=c=>c.df===cfg.df&&c.lf===cfg.lf&&(c.chunk_ms??640)===(cfg.chunk_ms??640)&&JSON.stringify(c.chars)===JSON.stringify(cfg.chars);
 if(!agree(readEmbeddedConfig(graph))||!agree(readEmbeddedConfig(read)))throw Error('Paxa streaming graph config mismatch');
 const opts={executionProviders:['cpu'],graphOptimizationLevel:'all',extra:{session:{disable_quant_qdq:'1'}}};
 step=await ort.InferenceSession.create(graph,opts);reader=await ort.InferenceSession.create(read,opts);
 if(!sig(step,['features','skip','limit','past_front','past_cache','mask','prev_state'],['front','cache','states','cut'])||!sig(reader,['states','segments'],['logits','slots']))throw Error('Unexpected Paxa streaming graph signature');
 const tensor=(type,data,dims)=>new ort.Tensor(type,data,dims);
 parentPort.on('message',async m=>{
  if(busy){reply(m.id,false,'Paxa streaming worker busy');return;}
  busy=true;try{
   let result;
   if(m.type==='open'){if(stream)throw Error('Previous stream is active');stream=createPaxaStream({cfg,step,reader,tensor});result={opened:true};}
   else if(m.type==='cancel'){stream=null;result={cancelled:true};}
   else if(m.type==='push'){if(!stream||!(m.pcm instanceof Uint8Array)||m.pcm.length>12800||m.pcm.length%2)throw Error('Invalid PCM frame');const audio=new Float32Array(m.pcm.length/2),dv=new DataView(m.pcm.buffer,m.pcm.byteOffset,m.pcm.byteLength);for(let i=0;i<audio.length;i++)audio[i]=dv.getInt16(i*2,true)/32768;result=await stream.push(audio);}
   else if(m.type==='finish'){if(!stream)throw Error('No active stream');result=await stream.finish();stream=null;}
   else throw Error('Unknown streaming command');
   reply(m.id,true,result);
  }catch(e){stream=null;reply(m.id,false,String(e.message).slice(0,200));}finally{busy=false;}
 });
 parentPort.postMessage({type:'ready'});
}catch(e){await Promise.allSettled([step?.release(),reader?.release()]);parentPort.postMessage({type:'load-error',error:'Native Paxa streaming ONNX graph could not be loaded: '+String(e.message).slice(0,200)});parentPort.close();}
