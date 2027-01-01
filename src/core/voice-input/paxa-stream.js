// Cache-aware Paxa 50M streaming reference port to ONNX Runtime Node.
// Adapted from Paxa PoopeyASR by Paxa Labs, Apache-2.0, official
// examples/onnx_transcribe.py @ 26d86bd5278c104311cfb3eba140cbf1915dd7aa.
// Weights are separate CC BY-SA 4.0: https://huggingface.co/paxalabs/paxa-poopeyasr-50m
import {rawMelRows} from './paxa.js';
const SR=16000,HOP=160,MELS=128,BACK=12,SLOTS=8,MAX=120*SR,MAX_I64=9223372036854775807n;
const i64=values=>BigInt64Array.from(values,BigInt);
const concat=(a,b)=>{const out=new a.constructor(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
const countBefore=(ends,x)=>{let n=0;while(n<ends.length&&ends[n]+1<x)n++;return n;};
function signature(t,dims){if(!t||!Array.isArray(t.dims)||t.dims.length!==dims.length||dims.some((d,i)=>d!==null&&t.dims[i]!==d))throw Error('Unexpected Paxa streaming graph shape');return t.data;}
export function createPaxaStream({cfg,step,reader,tensor}){
 const {df,lf,chars}=cfg,ch=(cfg.chunk_ms??640)/20;
 if(!Number.isSafeInteger(df)||df<1||df>2048||!Number.isSafeInteger(lf)||lf<1||lf>64||ch!==32||!Array.isArray(chars)||chars.length<3||chars.length>4096)throw Error('Invalid Paxa stream configuration');
 const padded=new Float32Array(MAX+SR+400),rows=new Float32Array((MAX/HOP+200)*MELS);
 let length=0,have=0,peak=-1e9,s=0,done=false,busy=false,projection=new Float32Array(0),cache=new Float32Array(0),cc=[],verdict=[];
 const states=[],tokens=[],slots=[];
 const wrap=(type,data,dims)=>tensor(type,data,dims);
 function text(){
  const per=new Map();let prev=0;
  for(let i=0;i<tokens.length;i++){const t=tokens[i],k=slots[i];if(t>1&&t!==prev)per.set(k,(per.get(k)||'')+chars[t]);prev=t;}
  return {text:[...per.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>v).join('')};
 }
 function mel(upto,m0,target){
  const tail=done?Math.ceil(length/SR)*SR+400:length+200;
  if(upto>have){
   const raw=rawMelRows(padded.subarray(0,tail),have,upto);
   rows.set(raw,have*MELS);have+=raw.length/MELS;
   for(const value of raw)peak=Math.max(peak,value);
  }
  const result=new Float32Array(target*MELS),read=Math.max(0,Math.min(have,upto)-m0);
  for(let i=0;i<read*MELS;i++)result[i]=(Math.max(rows[m0*MELS+i],peak-8)+4)/4;
  return result;
 }
 async function read(u1,olen){
  const last=olen!==null,u0=Math.max(0,(s-1)*ch),n=Math.floor(length/HOP),m0=Math.max(0,2*u0-4),base=m0/2,upto=last?Math.min(n,2*u1+2):2*u1+2;
  const target=2*(u1+1)-m0,features=mel(upto,m0,target),q=u1-u0,c=cc.length;
  const qc=Array.from({length:q},(_,i)=>Math.floor((u0+i)/ch)),kc=cc.concat(qc),mask=new Uint8Array(q*(c+q));
  for(let i=0;i<q;i++)for(let j=0;j<kc.length;j++)mask[i*kc.length+j]=qc[i]-kc[j]<=BACK&&(!last||j<c||u0+j-c<olen)?1:0;
  const fin=qc.filter(x=>x<s).length,prev=s>=2?states[s-2].slice(-df):new Float32Array(0);
  const past=projection.slice(Math.max(0,u0-30)*df,u0*df);
  const out=await step.run({
   features:wrap('float32',features,[target,MELS]),skip:wrap('int64',i64([u0-base]),[]),limit:wrap('int64',i64([last?olen-base:MAX_I64]),[]),
   past_front:wrap('float32',past,[past.length/df,df]),past_cache:wrap('float32',cache,[lf,c,df]),mask:wrap('bool',mask,[q,c+q]),prev_state:wrap('float32',prev,[prev.length/df,df])
  });
  const front=signature(out.front,[q,df]),cacheNew=signature(out.cache,[lf,q,df]),h=signature(out.states,[q,df]),cut=signature(out.cut,[q+prev.length/df,2]);
  projection=concat(projection.slice(0,u0*df),front);
  const fullCc=cc.concat(qc.slice(0,fin)),keep=[];for(let j=0;j<fullCc.length;j++)if(fullCc[j]>=s-BACK)keep.push(j);
  const nextCache=new Float32Array(lf*keep.length*df);
  for(let l=0;l<lf;l++)for(let j=0;j<keep.length;j++){const k=keep[j],from=k<c?cache:cacheNew,offset=(k<c?l*c+k:l*q+k-c)*df;nextCache.set(from.subarray(offset,offset+df),(l*keep.length+j)*df);}
  cache=nextCache;cc=keep.map(i=>fullCc[i]);if(fin)states.push(h.slice(0,fin*df));
  const e=last?olen:u1,w0=Math.max(0,(s-1)*ch-1),v=Array.from({length:cut.length/2},(_,j)=>cut[j*2+1]>0);
  if(!last)v[v.length-1]=false;verdict=verdict.slice(0,w0).concat(v);
  let ends=[];for(let j=0;j<e;j++)if(verdict[j])ends.push(j);if(last&&!ends.length)ends=[e-1];
  const m=last?ends.length:countBefore(ends,e),a=s>=1?countBefore(ends,(s-1)*ch):0,z=last?m:(s>=1?countBefore(ends,s*ch):0);
  if(z>a){
   const s0=Math.max(a-SLOTS,0),f0=s0?ends[s0-1]+1:0,f1=last?e:ends[m-1]+1,c0=Math.floor(f0/ch);
   const available=states.slice(c0).concat([h.slice(fin*df)]),total=available.reduce((n,x)=>n+x.length,0),merged=new Float32Array(total);
   let pos=0;for(const ar of available){merged.set(ar,pos);pos+=ar.length;}
   const st=merged.slice((f0-c0*ch)*df,(f1-c0*ch)*df);
   if(st.length!==(f1-f0)*df)throw Error('Invalid Paxa stream state length');
   let k=s0;const seg=new BigInt64Array(f1-f0);
   for(let j=0;j<seg.length;j++){while(k<m-1&&ends[k]<f0+j)k++;seg[j]=BigInt(k-s0);}
   const read=await reader.run({states:wrap('float32',st,[f1-f0,df]),segments:wrap('int64',seg,[seg.length])});
   const logits=signature(read.logits,[null,chars.length]),slot=signature(read.slots,[read.logits.dims[0]]);
   for(let i=0;i<slot.length;i++){
    const k=Number(slot[i]);if(!Number.isSafeInteger(k)||k<0)throw Error('Invalid Paxa stream slot');
    if(k<a-s0||k>=z-s0)continue;
    let t=0;for(let j=1;j<chars.length;j++)if(logits[i*chars.length+j]>logits[i*chars.length+t])t=j;
    tokens.push(t);slots.push(k+s0);
   }
  }
  s++;
 }
 return {
  async push(piece){
   if(done||busy)throw Error('Paxa stream closed, finished or busy');
   if(!(piece instanceof Float32Array)||length+piece.length>MAX)throw Error('Invalid Paxa streaming audio length');
   busy=true;try{
    padded.set(piece,200+length);length+=piece.length;if(length>=1)for(let i=0;i<200;i++)padded[i]=200-i<length?padded[400-i]:0;
    for(;;){const u1=(s+1)*ch;if((2*u1+1)*HOP+200>length||(2*u1+2)*HOP>length)break;await read(u1,null);}
    return text();
   }finally{busy=false;}
  },
  async finish(){
   if(done||busy)throw Error('Paxa stream closed, finished or busy');done=true;busy=true;
   try{
    const tail=Math.ceil(length/SR)*SR;for(let i=0;i<200;i++){const from=tail-2-i;padded[tail+200+i]=from>=0?padded[200+from]:0;}
    const n=Math.floor(length/HOP),olen=n>=2?Math.floor((n-1)/2)+1:0;
    if(olen){const C=Math.ceil(olen/ch);while(s<C)await read(Math.min((s+1)*ch,olen),s===C-1?olen:null);}
    return text();
   }finally{busy=false;}
  }
 };
}
