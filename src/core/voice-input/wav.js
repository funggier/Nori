const fail=(message)=>Object.assign(new Error(message),{status:400});
export const MAX_VOICE_SECONDS=120;
export const MAX_WAV_BYTES=44+32000*MAX_VOICE_SECONDS+65536;
export function validateWav(value){
 if(!Buffer.isBuffer(value)&&!(value instanceof Uint8Array))throw fail('Voice input must be PCM WAV bytes');
 const b=Buffer.from(value);
 if(b.length<44||b.length>MAX_WAV_BYTES||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE'||b.readUInt32LE(4)!==b.length-8)throw fail('Invalid or oversized WAV');
 let fmt=null, data=null;
 for(let p=12;p<b.length;){
   if(p+8>b.length)throw fail('Malformed WAV chunk');
   const id=b.toString('ascii',p,p+4),size=b.readUInt32LE(p+4),end=p+8+size;
   if(end+(size%2)>b.length)throw fail('Malformed WAV chunk size');
   if(id==='fmt '){if(fmt||size<16)throw fail('Invalid WAV format chunk');fmt=b.subarray(p+8,end);}
   if(id==='data'){if(data)throw fail('Duplicate WAV data chunk');data=b.subarray(p+8,end);}
   p=end+(size%2);
 }
 if(!fmt||!data||fmt.readUInt16LE(0)!==1||fmt.readUInt16LE(2)!==1||fmt.readUInt32LE(4)!==16000||fmt.readUInt32LE(8)!==32000||fmt.readUInt16LE(12)!==2||fmt.readUInt16LE(14)!==16)throw fail('WAV must be mono PCM16 at 16000 Hz (16 kHz)');
 if(!data.length||data.length%2||data.length>32000*MAX_VOICE_SECONDS)throw fail('Invalid WAV sample length');
 const bytes=Buffer.alloc(44+data.length);
 b.copy(bytes,0,0,12);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('fmt ',12);bytes.writeUInt32LE(16,16);fmt.copy(bytes,20,0,16);bytes.write('data',36);bytes.writeUInt32LE(data.length,40);data.copy(bytes,44);
 const samples=new Float32Array(data.length/2);
 for(let i=0;i<samples.length;i++)samples[i]=data.readInt16LE(i*2)/32768;
 return {bytes,samples};
}
