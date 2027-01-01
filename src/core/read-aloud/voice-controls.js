// Dependency-free, server-side voice processing. No external executable or
// browser DSP is necessary. A phase vocoder changes pitch without changing
// sentence duration; optional cepstrally smoothed spectral envelope preserves
// the approximate vocal tract/formant envelope during the pitch shift.
const fail=message=>Object.assign(new Error(message),{status:400});
export const VOICE_RANGES=Object.freeze({speed:[.6,5,1],gainDb:[-18,12,0],pitchSemitones:[-4,4,0],bassDb:[-12,12,0],trebleDb:[-12,12,0]});
export function voiceSettings(patch={},previous={}, {migrate=false}={}){
 const next={speed:1,gainDb:0,pitchSemitones:0,bassDb:0,trebleDb:0,formantPreserve:true,seed:100,volume:1,...previous};
 for(const [key,[min,max]] of Object.entries(VOICE_RANGES))if(Object.hasOwn(patch,key)){
  let v=patch[key];if(migrate&&key==='speed'&&v===.5)v=.6;
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw fail('Invalid '+key+' (range '+min+' to '+max+')');
  next[key]=v;
 }
 if(Object.hasOwn(patch,'volume')){
  const v=patch.volume;if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)throw fail('Invalid volume');
  next.volume=v;
  if(!Object.hasOwn(patch,'gainDb'))next.gainDb=Math.max(-18,Math.round(20*Math.log10(v)*100)/100);
 }
 if(Object.hasOwn(patch,'gainDb')&&!(migrate&&Object.hasOwn(patch,'volume')))next.volume=1;
 if(Object.hasOwn(patch,'formantPreserve')){if(typeof patch.formantPreserve!=='boolean')throw fail('Invalid formantPreserve');next.formantPreserve=patch.formantPreserve;}
 if(Object.hasOwn(patch,'seed')){if(!Number.isSafeInteger(patch.seed)||patch.seed<0||patch.seed>2147483647)throw fail('Invalid seed');next.seed=patch.seed;}
 return next;
}
const tau=2*Math.PI, wrap=x=>x-tau*Math.round(x/tau);
function fft(re,im,inverse=false){
 const n=re.length;for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
 for(let len=2;len<=n;len<<=1){const h=len>>1,a=(inverse?tau:-tau)/len,cr=Math.cos(a),ci=Math.sin(a);
  for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let j=i;j<i+h;j++){const k=j+h,r=re[k]*wr-im[k]*wi,v=re[k]*wi+im[k]*wr;re[k]=re[j]-r;im[k]=im[j]-v;re[j]+=r;im[j]+=v;const t=wr*cr-wi*ci;wi=wr*ci+wi*cr;wr=t;}}
 }
 if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
// Formant correction: smooth the log magnitude by removing the higher
// quefrencies from its real cepstrum. Compare original envelope at k and
// destination at ratio*k. This preserves approximate broad speech resonances
// while moving harmonic pitch. Gain is bounded for stability.
function envelope(re,im,er,ei,rate){
 const n=re.length;for(let k=0;k<n;k++){er[k]=Math.log(Math.max(1e-7,Math.hypot(re[k],im[k])));ei[k]=0;}
 fft(er,ei,true);const keep=Math.min(n/4,Math.max(12,Math.round(rate*.0025)));
 for(let i=1;i<n;i++){const q=Math.min(i,n-i),t=q<=keep*.7?1:q>=keep?0:.5+.5*Math.cos(Math.PI*(q-keep*.7)/(keep*.3));er[i]*=t;ei[i]*=t;}
 fft(er,ei);
}
function shiftPitch(samples,rate,semitones,preserve){
 const ratio=2**(semitones/12),len=samples.length;if(len===0||ratio===1)return samples;
 const n=rate<=32000?1024:rate<=64000?2048:4096,ha=n/4,hs=ha*ratio,half=n/2;
 const frames=Math.ceil((len+n)/ha),stretchLen=Math.ceil(frames*hs+n+2),out=new Float32Array(stretchLen),norm=new Float32Array(stretchLen);
 const re=new Float64Array(n),im=new Float64Array(n),envR=new Float64Array(n),envI=new Float64Array(n),prev=new Float64Array(half+1),phase=new Float64Array(half+1),win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(tau*i/n));
 for(let frame=0;frame<frames;frame++){
  const pos=frame*ha-half,dest=Math.round(frame*hs);for(let i=0;i<n;i++){const j=pos+i;re[i]=(j>=0&&j<len?samples[j]:0)*win[i];im[i]=0;}fft(re,im);
  if(preserve)envelope(re,im,envR,envI,rate);
  for(let k=0;k<=half;k++){
   const p=Math.atan2(im[k],re[k]),omega=tau*k/n,delta=wrap(p-prev[k]-omega*ha);if(frame===0)phase[k]=p;else phase[k]=wrap(phase[k]+(omega+delta/ha)*hs);prev[k]=p;
   let mag=Math.hypot(re[k],im[k]);if(k*ratio>half)mag=0;
   else if(preserve){const x=k*ratio,a=Math.floor(x),b=Math.min(half,a+1),e=envR[a]+(envR[b]-envR[a])*(x-a);mag*=Math.exp(Math.max(-1.4,Math.min(1.4,e-envR[k])));}
   re[k]=mag*Math.cos(phase[k]);im[k]=k===0||k===half?0:mag*Math.sin(phase[k]);if(k>0&&k<half){re[n-k]=re[k];im[n-k]=-im[k];}
  }
  fft(re,im,true);for(let i=0;i<n;i++){const j=dest+i,v=win[i];out[j]+=re[i]*v;norm[j]+=v*v;}
 }
 const result=new Float32Array(len);
 // Analysis begins half a window before the sentence; resampling removes
 // that padding and gives precisely the original number of PCM frames.
 const offset=half*ratio;
 for(let i=0;i<len;i++){
  const pos=offset+i*ratio,j=Math.floor(pos),frac=pos-j;
  const a=norm[j]>1e-8?out[j]/norm[j]:0,b=norm[j+1]>1e-8?out[j+1]/norm[j+1]:0;result[i]=a+(b-a)*frac;
 }
 return result;
}
// RBJ shelf biquad, with the same nominal cutoff frequencies as VoxWeaveTTS.
function shelf(rate,f,db,high){
 if(!db)return x=>x;
 const A=10**(db/40),w=tau*Math.min(f,rate*.45)/rate,c=Math.cos(w),s=Math.sin(w),a=s/Math.sqrt(2),x=2*Math.sqrt(A)*a;
 let b0,b1,b2,a0,a1,a2;
 if(high){b0=A*((A+1)+(A-1)*c+x);b1=-2*A*((A-1)+(A+1)*c);b2=A*((A+1)+(A-1)*c-x);a0=(A+1)-(A-1)*c+x;a1=2*((A-1)-(A+1)*c);a2=(A+1)-(A-1)*c-x;}
 else{b0=A*((A+1)-(A-1)*c+x);b1=2*A*((A-1)-(A+1)*c);b2=A*((A+1)-(A-1)*c-x);a0=(A+1)+(A-1)*c+x;a1=-2*((A-1)+(A+1)*c);a2=(A+1)+(A-1)*c-x;}
 b0/=a0;b1/=a0;b2/=a0;a1/=a0;a2/=a0;let x1=0,x2=0,y1=0,y2=0;
 return input=>{const y=b0*input+b1*x1+b2*x2-a1*y1-a2*y2;x2=x1;x1=input;y2=y1;y1=y;return y;};
}
export function processVoicePCM(pcm,rate,controls){
 if(!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>32_000_000||!Number.isSafeInteger(rate)||rate<8000||rate>96000)throw fail('Invalid TTS PCM');
 const {gainDb,pitchSemitones,bassDb,trebleDb,formantPreserve,volume}=controls;
 // Retain an old volume=0 mute or unusually low legacy linear level until
 // the user explicitly adjusts the new gain control.
 const gain=volume===0?0:volume>0&&volume<10**(-18/20)&&gainDb===-18?volume:10**(gainDb/20);
 if(gain===1&&!pitchSemitones&&!bassDb&&!trebleDb)return pcm;
 if(gain===0)return Buffer.alloc(pcm.length);
 let samples=null;if(pitchSemitones){samples=new Float32Array(pcm.length/2);for(let i=0;i<samples.length;i++)samples[i]=pcm.readInt16LE(i*2)/32768;samples=shiftPitch(samples,rate,pitchSemitones,formantPreserve);}
 const low=shelf(rate,180,bassDb,false),high=shelf(rate,3500,trebleDb,true),result=Buffer.allocUnsafe(pcm.length);
 for(let i=0;i<pcm.length/2;i++){const source=samples?samples[i]*32768:pcm.readInt16LE(i*2),v=Math.round(high(low(source))*gain);result.writeInt16LE(Math.max(-32768,Math.min(32767,v)),i*2);}
 return result;
}
