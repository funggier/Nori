// CPU whole-utterance speech adapters. All graphs are exact typed data-only package members.
// VISAI CTC token filtering: PyThaiASR (Apache-2.0, existing third-party notice).
// Pathumma frontend and greedy RNN-T behavior: model converter documents NeMo preprocessing;
// independently implemented here in JS using conventional FFT/mel math, no external code execution.
import fs from 'node:fs';
import os from 'node:os';
import {readSentencePieces} from './visai-stream.js';
import {cutPoints} from './paxa.js';
const N=512,HOP=160,MELS=80;
const i64=a=>BigInt64Array.from(a,BigInt);
const i32=a=>Int32Array.from(a);
const opts={executionProviders:['cpu'],graphOptimizationLevel:'all',intraOpNumThreads:Math.min(6,os.availableParallelism()),interOpNumThreads:1};
async function load(ort,file){return ort.InferenceSession.create(process.platform==='win32'&&file.length>=240?fs.readFileSync(file):file,opts);}
function expect(s,ins,outs){if(ins.length!==s.inputNames.length||outs.length!==s.outputNames.length||ins.some(x=>!s.inputNames.includes(x))||outs.some(x=>!s.outputNames.includes(x)))throw Error('Unexpected offline ONNX graph signature');}
export function decodePieces(ids,vocab){
 const chunks=[];let bytes=[];
 const emit=()=>{if(bytes.length)chunks.push(Buffer.from(bytes).toString('utf8'));bytes=[];};
 for(const id of ids){if(!Number.isInteger(id)||id<0||id>=vocab.length)throw Error('Invalid speech token');const piece=vocab[id],m=/^<0x([0-9a-f]{2})>$/i.exec(piece);if(m){bytes.push(parseInt(m[1],16));continue;}emit();if(!/^<(?:unk|s|\/s|pad|bos|eos|blk)>$/.test(piece))chunks.push(piece);}
 emit();return chunks.join('').replaceAll('▁',' ').replaceAll('ํา','ำ').trim();
}
function speechTokens(clip){if(!(clip instanceof Float32Array)||clip.length>16000*120||clip.some(x=>!Number.isFinite(x)||Math.abs(x)>1.001))throw Error('Invalid offline audio');}
export function ctcCollapse(data,count,blank,vocabSize){
 if(!Number.isInteger(count)||count<0||count>data.length)throw Error('Invalid CTC output length');
 let prev=blank;const ids=[];for(let i=0;i<count;i++){const token=Number(data[i]);if(!Number.isInteger(token)||token<0||token>=vocabSize)throw Error('Invalid CTC output token');if(token!==blank&&token!==prev)ids.push(token);prev=token;}return ids;
}
export function readNpyFilterbank(b){
 if(b.length!==82368||b.subarray(0,6).toString('hex')!=='934e554d5059'||b[6]!==1)throw Error('Unsupported mel filterbank NPY');
 const len=b.readUInt16LE(8),header=b.subarray(10,10+len).toString('ascii');
 if(!/['"]descr['"]\s*:\s*['"]<f4['"]/.test(header)||!/['"]fortran_order['"]\s*:\s*False/.test(header)||!/['"]shape['"]\s*:\s*\(80,\s*257\)/.test(header)||b.length-10-len!==80*257*4)throw Error('Unexpected mel filterbank NPY shape');
 const arr=new Float32Array(80*257);for(let i=0;i<arr.length;i++){const v=b.readFloatLE(10+len+i*4);if(!Number.isFinite(v)||v<0)throw Error('Invalid mel filterbank');arr[i]=v;}return arr;
}
const slaneyHz=m=>m<15?m*200/3:1000*Math.exp((m-15)*Math.log(6.4)/27);
export function slaneyFilterbank(){const points=Array.from({length:82},(_,i)=>slaneyHz(i*(15+Math.log(8)*27/Math.log(6.4))/81)),a=new Float32Array(80*257);for(let f=0;f<80;f++)for(let k=0;k<257;k++){const hz=k*16000/N;a[f*257+k]=Math.max(0,Math.min((hz-points[f])/(points[f+1]-points[f]),(points[f+2]-hz)/(points[f+2]-points[f+1])))*2/(points[f+2]-points[f]);}return a;}
const reverse=Array.from({length:N},(_,i)=>{let v=0;for(let b=0;b<9;b++)v=(v<<1)|((i>>b)&1);return v;});
const cos=Array.from({length:N/2},(_,i)=>Math.cos(-2*Math.PI*i/N)),sin=Array.from({length:N/2},(_,i)=>Math.sin(-2*Math.PI*i/N));
const window=Float64Array.from({length:N},(_,j)=>j>=56&&j<456?.5-.5*Math.cos(2*Math.PI*(j-56)/399):0);
export function logMelNeMo(audio,fb){
 const frames=Math.floor(audio.length/HOP),stride=frames+1; if(frames<2)return {frames:0,data:new Float32Array(0),stride:0};
 const out=new Float32Array(80*stride),re=new Float64Array(N),im=new Float64Array(N),p=new Float64Array(257),emph=new Float64Array(audio.length);
 for(let i=0;i<audio.length;i++)emph[i]=audio[i]-(i?0.97*audio[i-1]:0);
 for(let t=0;t<frames;t++){for(let j=0;j<N;j++){const idx=t*HOP+j-N/2;re[reverse[j]]=(emph[idx]??0)*window[j];im[j]=0;}
  for(let size=2;size<=N;size*=2){const half=size/2,step=N/size;for(let base=0;base<N;base+=size)for(let j=0;j<half;j++){const a=base+j,b=a+half,k=j*step,rr=re[b]*cos[k]-im[b]*sin[k],ii=re[b]*sin[k]+im[b]*cos[k];re[b]=re[a]-rr;im[b]=im[a]-ii;re[a]+=rr;im[a]+=ii;}}
  for(let k=0;k<257;k++)p[k]=re[k]*re[k]+im[k]*im[k];
  for(let m=0;m<80;m++){let v=0;for(let k=0;k<257;k++)v+=fb[m*257+k]*p[k];out[m*stride+t]=Math.log(v+2**-24);}
 }
 for(let m=0;m<80;m++){const offset=m*stride;let sum=0,ss=0;for(let t=0;t<frames;t++)sum+=out[offset+t];const avg=sum/frames;for(let t=0;t<frames;t++)ss+=(out[offset+t]-avg)**2;const scale=Math.sqrt(ss/(frames-1))+1e-5;for(let t=0;t<frames;t++)out[offset+t]=(out[offset+t]-avg)/scale;}
 return {frames,data:out,stride};
}
function loadTokenList(s){const tokens=[];for(const line of s.split(/\r?\n/)){if(!line)continue;const m=/^(.*) (\d+)$/.exec(line);if(!m||Number(m[2])!==tokens.length)throw Error('Invalid transducer token list');tokens.push(m[1]);}if(tokens.length!==2049||tokens[2048]!=='<blk>')throw Error('Unexpected transducer token list');return tokens;}
export async function createOfflineAdapter(ort,files){
 const sessions=[];const tensor=(type,data,dims)=>new ort.Tensor(type,data,dims),open=async f=>{const s=await load(ort,f);sessions.push(s);return s;};
 async function close(){await Promise.allSettled(sessions.map(s=>s.release()));}
 try{
 const encoder=await open(files.graph);let transcribe;
 if(files.adapter==='visai-openspeech-ctc-offline-v1'){
  expect(encoder,['audio','audio_lens'],['enc','enc_lens','ctc_ids']);
  const spec=JSON.parse(fs.readFileSync(files.spec,'utf8')),vocab=readSentencePieces(fs.readFileSync(files.tokenizer));
  if(spec?.frontend?.sample_rate!==16000||spec?.encoder?.subsampling!==8||spec?.vocab?.blank!==0||spec?.vocab?.text0!==888||vocab.length!==21885)throw Error('Unexpected VISAI offline spec');
  transcribe=async audio=>{speechTokens(audio);if(audio.length<320)return '';const cuts=cutPoints(audio),ids=[];for(let i=1;i<cuts.length;i++){const clip=audio.subarray(cuts[i-1],cuts[i]);if(clip.length<320)continue;const out=await encoder.run({audio:tensor('float32',clip,[1,clip.length]),audio_lens:tensor('int64',i64([clip.length]),[1])});const count=Number(out.enc_lens.data[0]);ids.push(...ctcCollapse(out.ctc_ids.data,count,0,vocab.length));}
   return decodePieces(ids.filter(i=>i>=256&&!(i>=512&&i<888)),vocab);};
 } else if(['pathumma-rnnt-offline-v1','typhoon-nemo-transducer-offline-v1'].includes(files.adapter)){
  expect(encoder,['audio_signal','length'],['outputs','encoded_lengths']);const dec=await open(files.decoder),pathumma=files.adapter==='pathumma-rnnt-offline-v1';
  const fb=pathumma?readNpyFilterbank(fs.readFileSync(files.filterbank)):slaneyFilterbank();
  const vocab=pathumma?readSentencePieces(fs.readFileSync(files.tokenizer)):loadTokenList(fs.readFileSync(files.tokenizer,'utf8'));
  if(pathumma&&vocab.length!==2048)throw Error('Unexpected Pathumma vocabulary');
  let join;if(pathumma)expect(dec,['encoder_outputs','targets','target_length','input_states_1','input_states_2'],['outputs','prednet_lengths','output_states_1','output_states_2']);
  else{expect(dec,['targets','target_length','states.1','onnx::LSTM_3'],['outputs','prednet_lengths','states','74']);join=await open(files.joiner);expect(join,['encoder_outputs','decoder_outputs'],['outputs']);}
  transcribe=async audio=>{speechTokens(audio);const cuts=cutPoints(audio),texts=[];for(let w=1;w<cuts.length;w++){
    const {frames,data,stride}=logMelNeMo(audio.subarray(cuts[w-1],cuts[w]),fb);if(frames<2)continue;
    const out=await encoder.run({audio_signal:tensor('float32',data,[1,80,stride]),length:tensor('int64',i64([frames]),[1])});
    const enc=out.outputs,steps=Number(out.encoded_lengths.data[0]),encT=enc.dims[2];
    if(enc.dims[0]!==1||enc.dims[1]!==512||!Number.isInteger(steps)||steps<0||steps>encT||steps>1000)throw Error('Invalid transducer encoder output');
    let h=tensor('float32',new Float32Array(640),[1,1,640]),c=tensor('float32',new Float32Array(640),[1,1,640]),last=2048,ids=[];
    for(let t=0;t<steps;t++){const f=new Float32Array(512);for(let d=0;d<512;d++)f[d]=enc.data[d*encT+t];const frame=tensor('float32',f,[1,512,1]);for(let k=0;k<10;k++){
      const targets=tensor('int32',i32([last]),[1,1]),target_length=tensor('int32',i32([1]),[1]);let logits,h2,c2;
      if(pathumma){const o=await dec.run({encoder_outputs:frame,targets,target_length,input_states_1:h,input_states_2:c});logits=o.outputs.data;h2=o.output_states_1;c2=o.output_states_2;}
      else{const o=await dec.run({targets,target_length,'states.1':h,'onnx::LSTM_3':c});h2=o.states;c2=o['74'];logits=(await join.run({encoder_outputs:frame,decoder_outputs:o.outputs})).outputs.data;}
      if(logits.length!==2049)throw Error('Invalid transducer logits');let tok=0;for(let j=1;j<logits.length;j++)if(logits[j]>logits[tok])tok=j;if(tok===2048)break;
      ids.push(tok);last=tok;h=h2;c=c2;
    }}
    const text=decodePieces(ids,vocab);if(text)texts.push(text);
   }return texts.join(' ');};
 }else throw Error('Unsupported offline ONNX adapter');
 return {transcribe,close};
 }catch(e){await close();throw e;}
}
