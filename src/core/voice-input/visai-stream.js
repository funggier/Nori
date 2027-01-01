// VISAI OpenSpeech cache-aware CTC streaming. Algorithm adapted from
// PyThaiASR visai_openspeech.py and typhoon_edge.py (Apache-2.0),
// commit 8baf780fa2a9a12ef12b153ee5d0da9838b27a80.
// Model weights are separate CC BY-SA 4.0, VISAI AI + PyThaiNLP conversion.
const MAX=16000*120;
const cat=(a,b)=>{const out=new Float32Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
function* protobuf(data){
 let pos=0;
 function n(){let value=0,mul=1;for(let i=0;i<8;i++){if(pos>=data.length)throw Error('Truncated tokenizer protobuf');const b=data[pos++];value+=(b&127)*mul;if(!(b&128))return value;mul*=128;}throw Error('Invalid tokenizer protobuf');}
 while(pos<data.length){const tag=n(),field=Math.floor(tag/8),wire=tag%8;let value;if(wire===0)value=n();else if(wire===2){const len=n();if(len>data.length-pos)throw Error('Truncated tokenizer protobuf');value=data.subarray(pos,pos+len);pos+=len;}else if(wire===1||wire===5){pos+=wire===1?8:4;if(pos>data.length)throw Error('Truncated tokenizer protobuf');}else throw Error('Invalid tokenizer protobuf wire');yield {field,wire,value};}
}
export function readSentencePieces(data){
 const pieces=[];if(!Buffer.isBuffer(data)||data.length>2_000_000)throw Error('Invalid tokenizer data');
 for(const row of protobuf(data))if(row.field===1&&row.wire===2){let piece='';for(const x of protobuf(row.value))if(x.field===1&&x.wire===2)piece=x.value.toString('utf8');pieces.push(piece);if(pieces.length>65536)throw Error('Tokenizer vocabulary too large');}
 if(!pieces.length)throw Error('Empty tokenizer vocabulary');return pieces;
}
const i64=values=>BigInt64Array.from(values,BigInt);
function zero(type,shape,tensor){const n=shape.reduce((a,b)=>a*b,1);if(!shape.every(Number.isSafeInteger)||shape.some(x=>x<0)||n>16_000_000||!['int64','float32'].includes(type))throw Error('Invalid VISAI cache metadata');return tensor(type,type==='int64'?new BigInt64Array(n):new Float32Array(n),shape);}
export function createVisaiStream({spec,vocab,frontend,encoder,encoderMeta,tensor}){
 const f=spec?.frontend,blank=spec?.vocab?.blank??0,text0=spec?.vocab?.text0??888,hop=160,half=256,mels=80,step=40;
 if(f?.sample_rate!==16000||f.hop_length!==hop||f.n_fft!==half*2||f.n_mels!==mels||!Array.isArray(vocab))throw Error('Unsupported VISAI stream feature configuration');
 const attrs=encoderMeta.filter(x=>!['mel','n_valid','pos'].includes(x.name));
 let state=Object.fromEntries(attrs.map(x=>[x.name,zero(x.type,x.shape,tensor)])),audio=new Float32Array(0),audio0=0,n=0,k=0,pending=new Float32Array(0),pos=0,prev=blank,done=false,busy=false;
 const ids=[];
 function text(){return {text:ids.filter(i=>i>=256&&!(i>=512&&i<text0)).map(i=>vocab[i]||'').join('').replaceAll('▁',' ').trim()};}
 async function melTo(b,last){
  if(b<=k)return;
  const a=k<2?0:(k-2)*hop;
  let seg=audio.subarray(a-audio0);
  if(!last)seg=seg.subarray(0,(b-1)*hop+half-a);
  const out=await frontend.run({audio:tensor('float32',seg,[1,seg.length]),audio_lens:tensor('int64',i64([seg.length]),[1])});
  if(out.mel.dims.length!==3||out.mel.dims[0]!==1||out.mel.dims[2]!==80)throw Error('Unexpected VISAI frontend shape');
  const drop=Math.floor((k*hop-a)/hop),rows=b-k,mel=out.mel.data.subarray(drop*mels,(drop+rows)*mels);
  if(mel.length!==rows*mels)throw Error('VISAI frontend did not return required frames');
  pending=cat(pending,mel);k=b;
  const keep=Math.max(0,(k-2)*hop);audio=audio.slice(keep-audio0);audio0=keep;
 }
 async function encode(rows){
  const chunk=new Float32Array(step*mels);chunk.set(pending.subarray(0,rows*mels));pending=pending.slice(rows*mels);
  const o=await encoder.run({mel:tensor('float32',chunk,[1,step,mels]),n_valid:tensor('int64',i64([rows]),[]),pos:tensor('int64',i64([pos]),[]),...state});
  const count=Number(o.n_out?.data[0]);if(!Number.isInteger(count)||count<0||count>5||o.ctc_ids?.data.length<count)throw Error('Invalid VISAI CTC output');
  for(let i=0;i<count;i++){const tok=Number(o.ctc_ids.data[i]);if(!Number.isSafeInteger(tok)||tok<0||tok>=vocab.length)throw Error('Invalid VISAI token');if(tok!==blank&&tok!==prev)ids.push(tok);prev=tok;}pos+=count;
  state=Object.fromEntries(attrs.map(x=>{const t=o['new_'+x.name];if(!t||t.type!==x.type||JSON.stringify(t.dims)!==JSON.stringify(x.shape))throw Error('Invalid VISAI stream cache output');return [x.name,t];}));
 }
 return {
  async push(piece){if(done||busy)throw Error('VISAI stream finished or busy');if(!(piece instanceof Float32Array)||n+piece.length>MAX)throw Error('Invalid VISAI audio length');busy=true;
   try{audio=cat(audio,piece);n+=piece.length;const b=Math.min(n>=half?Math.floor((n-half)/hop)+1:0,Math.floor(n/hop)+1);await melTo(b,false);while(pending.length>=step*mels)await encode(step);return text();}finally{busy=false;}},
  async finish(){if(done||busy)throw Error('VISAI stream finished or busy');done=true;busy=true;try{if(n)await melTo(Math.floor(n/hop)+1,true);while(pending.length>step*mels)await encode(step);if(pending.length)await encode(pending.length/mels);return text();}finally{busy=false;}}
 };
}
