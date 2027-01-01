import crypto from 'node:crypto';import {crc32} from 'node:zlib';
export const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
export function zipFixture(entries){
 let offset=0;const locals=[],central=[];
 for(const [name,value] of entries){const n=Buffer.from(name),b=Buffer.from(value),crc=crc32(b),l=Buffer.alloc(30),c=Buffer.alloc(46);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(0x0800,6);l.writeUInt32LE(crc,14);l.writeUInt32LE(b.length,18);l.writeUInt32LE(b.length,22);l.writeUInt16LE(n.length,26);
 c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x0800,8);c.writeUInt32LE(crc,16);c.writeUInt32LE(b.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(0x81a40000,38);c.writeUInt32LE(offset,42);locals.push(l,n,b);central.push(c,n);offset+=l.length+n.length+b.length;}
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,cd,end]);
}
export function fixture({graph=Buffer.from('synthetic test fixture'),changeManifest=()=>{},extra=[]}={}){
 const assets=[['assets/model.int8.onnx',graph],['LICENSE',Buffer.from('Test fixture license')]];
 const manifest={format:'nori.model-package',format_version:1,package:{id:'test-paxa',version:'1.0.0',kind:'stt',title:'Test Paxa',languages:['th','en']},runtime:{provider:'localonnx',adapter:'paxa-poopeyasr-ctc-v1',model:'assets/model.int8.onnx'},rights:{spdx:'CC-BY-SA-4.0',url:'https://example.com/license',attribution:'Test only',source:'https://example.com/model',review_status:'user_provided',usage:'personal-only'},files:Object.fromEntries(assets.map(([n,b])=>[n,{sha256:hash(b),size:b.length}]))};
 changeManifest(manifest);
 return zipFixture([['manifest.json',JSON.stringify(manifest)],...assets,...extra]);
}
