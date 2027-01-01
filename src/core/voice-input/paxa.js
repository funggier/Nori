// Model-specific whole-clip adapter, based on the published Paxa PoopeyASR
// Apache-2.0 reference algorithm (examples/onnx_transcribe.py).
const FFT=400,HOP=160,MELS=128;
const tau=2*Math.PI;
const hann=Float32Array.from({length:FFT},(_,j)=>.5-.5*Math.cos(tau*j/FFT));
const pairs=(n)=>Array.from({length:n},(_,k)=>Array.from({length:n},(_,j)=>[Math.cos(-tau*k*j/n),Math.sin(-tau*k*j/n)]));
const small=pairs(25),large=pairs(16);
const twiddle=Array.from({length:25},(_,k)=>Array.from({length:16},(_,j)=>[Math.cos(-tau*k*j/FFT),Math.sin(-tau*k*j/FFT)]));
const logstep=Math.log(6.4)/27;
const hz=m=>m<15?200*m/3:1000*Math.exp(logstep*(m-15));
const top=15+Math.log(8)/logstep;
const pts=Array.from({length:MELS+2},(_,i)=>hz(top*i/(MELS+1)));
const filters=Array.from({length:MELS},(_,i)=>{
 const bins=[];
 for(let k=0;k<=200;k++){const f=k*40,w=Math.max(0,Math.min((f-pts[i])/(pts[i+1]-pts[i]),(pts[i+2]-f)/(pts[i+2]-pts[i+1])))*2/(pts[i+2]-pts[i]);if(w>0)bins.push([k,Math.fround(w)]);}
 return bins;
});
function fftPower(window,stageR,stageI,power){
 for(let k=0;k<25;k++)for(let j=0;j<16;j++){
   let r=0,i=0;
   for(let q=0;q<25;q++){const s=window[j+q*16], [c,d]=small[k][q];r+=s*c;i+=s*d;}
   const [c,d]=twiddle[k][j],p=k*16+j;stageR[p]=r*c-i*d;stageI[p]=r*d+i*c;
 }
 for(let k=0;k<=200;k++){
   const row=k%25, col=Math.floor(k/25);
   let r=0,i=0;
   for(let j=0;j<16;j++){const p=row*16+j,[c,d]=large[col][j];r+=stageR[p]*c-stageI[p]*d;i+=stageR[p]*d+stageI[p]*c;}
   power[k]=r*r+i*i;
 }
}
// Raw log-mel over an already padded streaming buffer (same FFT/Hann/Slaney as whole clip).
export function rawMelRows(padded,m0,m1){
 const count=Math.max(0,Math.min(m1-m0,Math.floor((padded.length-FFT)/HOP)+1-m0));
 const out=new Float32Array(count*MELS),frame=new Float32Array(FFT),r=new Float64Array(FFT),i=new Float64Array(FFT),power=new Float32Array(201);
 for(let m=0;m<count;m++){
  const start=(m0+m)*HOP;
  for(let j=0;j<FFT;j++)frame[j]=padded[start+j]*hann[j];
  fftPower(frame,r,i,power);
  for(let f=0;f<MELS;f++){let sum=0;for(const [k,w] of filters[f])sum+=power[k]*w;out[m*MELS+f]=Math.log10(Math.max(sum,1e-10));}
 }
 return out;
}
export function features(samples){
 const n=Math.floor(samples.length/HOP), padded=Math.max(100,Math.ceil(n/100)*100)*HOP;
 const out=new Float32Array(n*MELS),frame=new Float32Array(FFT),r=new Float64Array(FFT),i=new Float64Array(FFT),power=new Float32Array(201);
 let peak=-Infinity;
 for(let m=0;m<n;m++){
  for(let j=0;j<FFT;j++){let k=m*HOP+j-FFT/2;if(k<0)k=-k;else if(k>=padded)k=2*padded-2-k;frame[j]=(samples[k]??0)*hann[j];}
  fftPower(frame,r,i,power);
  for(let f=0;f<MELS;f++){let sum=0;for(const [k,w] of filters[f])sum+=power[k]*w;const v=Math.log10(Math.max(sum,1e-10));out[m*MELS+f]=v;peak=Math.max(peak,v);}
 }
 for(let j=0;j<out.length;j++)out[j]=(Math.max(out[j],peak-8)+4)/4;
 return {data:out,rows:n};
}
export function cutPoints(wav){
 const cuts=[0], hop=1600;
 while(wav.length-cuts.at(-1)>480000){
  const start=cuts.at(-1)+240000, end=cuts.at(-1)+480000-hop;
  let best=start, min=Infinity;
  for(let k=start;k+hop<=end;k+=hop){let e=0;for(let j=k;j<k+hop;j++)e+=wav[j]*wav[j];if(e<min){min=e;best=k;}}
  cuts.push(best+hop/2);
 }
 return [...cuts,wav.length];
}
export function decode(logits,slots,chars){
 const [rows,columns]=logits.dims;
 if(logits.dims.length!==2||!Number.isInteger(rows)||columns!==chars.length||slots.data.length!==rows)throw Error('Unexpected Paxa graph output shape');
 const groups=new Map();let prev=0;
 for(let i=0;i<rows;i++){
  let t=0;for(let j=1;j<columns;j++)if(logits.data[i*columns+j]>logits.data[i*columns+t])t=j;
  const slot=Number(slots.data[i]);if(!Number.isSafeInteger(slot)||slot<0)throw Error('Invalid Paxa slot output');
  if(t>1&&t!==prev)groups.set(slot,(groups.get(slot)||'')+chars[t]);
  prev=t;
 }
 return [...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([,s])=>s).join('');
}
// Parse just the top-level metadata entries of the ONNX protobuf. This
// avoids a separate metadata dependency; the public model embeds its config.
function* fields(bytes){
 let pos=0;
 function varint(){let n=0,m=1;for(let i=0;i<8;i++){if(pos>=bytes.length)throw Error('Truncated ONNX metadata');const b=bytes[pos++];n+=(b&127)*m;if(!(b&128))return n;m*=128;}throw Error('Invalid ONNX metadata');}
 while(pos<bytes.length){const key=varint(),id=Math.floor(key/8),wire=key%8;let data;
  if(wire===0)data=varint();
  else if(wire===2){const length=varint();if(length>bytes.length-pos)throw Error('Truncated ONNX metadata entry');data=bytes.subarray(pos,pos+length);pos+=length;}
  else if(wire===1||wire===5){pos+=wire===1?8:4;if(pos>bytes.length)throw Error('Truncated ONNX metadata');}
  else throw Error('Unsupported ONNX metadata wire type');
  yield {id,wire,data};
 }
}
export function readEmbeddedConfig(bytes){
 for(const f of fields(bytes))if(f.id===14&&f.wire===2){
  let key,value;
  for(const m of fields(f.data))if(m.wire===2){if(m.id===1)key=m.data.toString('utf8');if(m.id===2)value=m.data.toString('utf8');}
  if(key==='config')return JSON.parse(value);
 }
 throw Error('Paxa model has no embedded config; import matching config.json');
}
