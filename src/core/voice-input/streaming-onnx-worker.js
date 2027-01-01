import fs from 'node:fs';
import os from 'node:os';
import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {createPaxaStream} from './paxa-stream.js';
import {createVisaiStream,readSentencePieces} from './visai-stream.js';
import {readEmbeddedConfig} from './paxa.js';
const require=createRequire(new URL('./vendor/package.json',import.meta.url));
let step,reader,stream=null,busy=false,openStream;
const reply=(id,ok,data)=>parentPort.postMessage({type:'result',id,ok,...(ok?{data}:{error:data})});
const sig=(s,ins,outs)=>ins.length===s.inputNames.length&&outs.length===s.outputNames.length&&ins.every(x=>s.inputNames.includes(x))&&outs.every(x=>s.outputNames.includes(x));
try{
 const ort=require('onnxruntime-node'),tensor=(type,data,dims)=>new ort.Tensor(type,data,dims);
 const opts={executionProviders:['cpu'],graphOptimizationLevel:'all',intraOpNumThreads:Math.min(6,os.availableParallelism()),interOpNumThreads:1};
 if(workerData.adapter==='visai-openspeech-ctc-stream-v1'){
  const spec=JSON.parse(fs.readFileSync(workerData.spec,'utf8')),vocab=readSentencePieces(fs.readFileSync(workerData.tokenizer));
  // Installed graphs are self-contained. On Windows, ORT's native filename loader may reject relocated long paths; Node reads those paths safely.
  const loadGraph=file=>ort.InferenceSession.create(process.platform==='win32'&&file.length>=240?fs.readFileSync(file):file,opts);
  reader=await loadGraph(workerData.frontend);step=await loadGraph(workerData.graph);
  const cache=['sub0','sub1','sub2','k_cache','v_cache','kv_len','conv'];
  if(!sig(reader,['audio','audio_lens'],['mel','mel_lens'])||!sig(step,['mel','n_valid','pos',...cache],['enc','ctc_ids','n_out',...cache.map(n=>'new_'+n)]))throw Error('Unexpected VISAI streaming graph signature');
  openStream=()=>createVisaiStream({spec,vocab,frontend:reader,encoder:step,encoderMeta:step.inputMetadata,tensor});
 }else{
  const cfg=JSON.parse(fs.readFileSync(workerData.config,'utf8'));
  const graph=fs.readFileSync(workerData.stream),read=fs.readFileSync(workerData.reader);
  const agree=c=>c.df===cfg.df&&c.lf===cfg.lf&&(c.chunk_ms??640)===(cfg.chunk_ms??640)&&JSON.stringify(c.chars)===JSON.stringify(cfg.chars);
  if(!agree(readEmbeddedConfig(graph))||!agree(readEmbeddedConfig(read)))throw Error('Paxa streaming graph config mismatch');
  const paxaOpts={...opts,extra:{session:{disable_quant_qdq:'1'}}};
  step=await ort.InferenceSession.create(graph,paxaOpts);reader=await ort.InferenceSession.create(read,paxaOpts);
  if(!sig(step,['features','skip','limit','past_front','past_cache','mask','prev_state'],['front','cache','states','cut'])||!sig(reader,['states','segments'],['logits','slots']))throw Error('Unexpected Paxa streaming graph signature');
  openStream=()=>createPaxaStream({cfg,step,reader,tensor});
 }
 parentPort.on('message',async m=>{
  if(busy){reply(m.id,false,'ONNX streaming worker busy');return;}
  busy=true;try{let result;
   if(m.type==='open'){if(stream)throw Error('Previous stream is active');stream=openStream();result={opened:true};}
   else if(m.type==='cancel'){stream=null;result={cancelled:true};}
   else if(m.type==='push'){if(!stream||!(m.pcm instanceof Uint8Array)||m.pcm.length>12800||m.pcm.length%2)throw Error('Invalid PCM frame');const audio=new Float32Array(m.pcm.length/2),dv=new DataView(m.pcm.buffer,m.pcm.byteOffset,m.pcm.byteLength);for(let i=0;i<audio.length;i++)audio[i]=dv.getInt16(i*2,true)/32768;result=await stream.push(audio);}
   else if(m.type==='finish'){if(!stream)throw Error('No active stream');result=await stream.finish();stream=null;}
   else throw Error('Unknown streaming command');reply(m.id,true,result);
  }catch(e){stream=null;reply(m.id,false,String(e.message).slice(0,200));}finally{busy=false;}
 });
 parentPort.postMessage({type:'ready'});
}catch(e){await Promise.allSettled([step?.release(),reader?.release()]);parentPort.postMessage({type:'load-error',error:'Native streaming ONNX graph could not be loaded: '+String(e.message).slice(0,200)});parentPort.close();}
