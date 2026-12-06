import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {officeText} from './attachment-office.js';

const [root,mode,type,file,output]=process.argv.slice(2);
const require=createRequire(path.join(root,'package.json'));
const importPackage=name=>import(pathToFileURL(require.resolve(name)).href);
const MiB=1024*1024;
const maxImagePixels=32*1024*1024, maxText=140_000;
const reject=(message,status=422)=>Object.assign(new Error(message),{status,report:true});

async function boundedFile(file,maxBytes){
  const info=await fs.stat(file);
  if(!info.isFile())throw reject('Attachment is not a file',404);
  if(info.size>maxBytes)throw reject('Attachment exceeds the preview or extraction size limit',413);
  return info;
}

async function pdfText(){
  const {getDocument}=await importPackage('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfDir=path.dirname(require.resolve('pdfjs-dist/package.json'));
  const asset=name=>path.join(pdfDir,name).split(path.sep).join('/')+'/';
  const load=getDocument({
    data:new Uint8Array(await fs.readFile(file)),
    cMapUrl:asset('cmaps'),cMapPacked:true,standardFontDataUrl:asset('standard_fonts'),
    wasmUrl:asset('wasm'),iccUrl:asset('iccs'),disableFontFace:true,useSystemFonts:false,isEvalSupported:false,
  });
  try {
    const doc=await load.promise;
    let text='',originalTextLength=0;
    const pages=Math.min(doc.numPages,240);
    for(let pageNumber=1;pageNumber<=pages&&text.length<maxText;pageNumber++){
      const page=await doc.getPage(pageNumber);
      const {items}=await page.getTextContent();
      page.cleanup();
      let pageText='';
      for(const item of items){
        if(typeof item.str!=='string')continue;
        pageText+=item.str+(item.hasEOL?'\n':' ');
        if(pageText.length>maxText)break;
      }
      const section=pageText.trim();
      if(section){
        originalTextLength+=section.length+(text?2:0);
        text=(text+(text?'\n\n':'')+section).slice(0,maxText);
      }
    }
    return {text,type,truncated:doc.numPages>pages||text.length===maxText||originalTextLength>maxText};
  }finally{
    await load.destroy();
  }
}

function validateSvg(input){
  const {SaxesParser}=require('saxes');
  const xml=new SaxesParser({xmlns:true});
  const unsafe=()=>{throw reject('SVG preview requires local-only markup without active content');};
  const safeReference=value=>/^\s*#[^\s]+\s*$/.test(value)||
    /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(value);
  const inspectCss=value=>{
    if(/@\s*import/i.test(value))unsafe();
    for(const match of value.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi))
      if(!safeReference(match[2].trim()))unsafe();
  };
  let depth=0,inStyle=false;
  xml.on('doctype',unsafe);
  xml.on('processinginstruction',unsafe);
  xml.on('opentag',tag=>{
    depth++;
    if((depth===1&&tag.local!=='svg')||['script','foreignobject'].includes(tag.local.toLowerCase()))unsafe();
    if(tag.local==='style')inStyle=true;
    for(const attr of Object.values(tag.attributes)){
      if(/^on/i.test(attr.local)||attr.name==='xml:base')unsafe();
      if(['href','src'].includes(attr.local)&&!safeReference(attr.value))unsafe();
      inspectCss(attr.value);
    }
  });
  xml.on('closetag',tag=>{depth--;if(tag.local==='style')inStyle=false;});
  xml.on('text',value=>{if(inStyle)inspectCss(value);});
  xml.on('cdata',value=>{if(inStyle)inspectCss(value);});
  xml.write(new TextDecoder('utf-8',{fatal:true}).decode(input)).close();
}

async function imagePreview(){
  const sharp=require('sharp');
  const input=await fs.readFile(file);
  let image;
  const options={limitInputPixels:maxImagePixels,failOn:'error'};
  if(type==='heic'||type==='heif'){
    const {HeifDecoder}=require('libheif-js/wasm-bundle.js');
    const decoder=new HeifDecoder();
    const frame=decoder.decode(input)[0];
    if(!frame)throw reject('HEIC file has no image frame');
    const width=frame.get_width(),height=frame.get_height();
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>maxImagePixels)
      throw reject('Image dimensions exceed the preview pixel limit',413);
    const rgba=await new Promise((resolve,rejectDisplay)=>frame.display(
      {data:new Uint8ClampedArray(width*height*4),width,height},result=>{
        if(result?.data)resolve(result.data);
        else rejectDisplay(reject('Unable to decode the HEIC image frame'));
      }));
    image=sharp(Buffer.from(rgba.buffer,rgba.byteOffset,rgba.byteLength),{...options,raw:{width,height,channels:4}});
  }else{
    if(type==='svg')validateSvg(input);
    else if(!['49492a00','4d4d002a','49492b00','4d4d002b'].includes(input.subarray(0,4).toString('hex')))
      throw reject('Attachment does not contain a TIFF image');
    image=sharp(input,options);
  }
  await image.autoOrient().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true}).png().toFile(output);
}

const codecs=new Map([
  ['aif','aiff'],['aiff','aiff'],['aifc','aiff'],['caf','caf'],['amr','amr'],
  ['qoa','qoa'],['wv','wavpack'],['tta','tta'],['mpc','mpc'],
]);
async function audioPreview(codec){
  const {default:decode}=await importPackage('@audio/decode-'+codec);
  const {channelData,sampleRate}=await decode(await fs.readFile(file));
  const length=channelData?.[0]?.length??0;
  if(!Number.isInteger(sampleRate)||sampleRate<1000||sampleRate>384000||
    !length||channelData.length>8||channelData.some(channel=>channel.length!==length))
    throw reject('Audio decoder did not return usable PCM');
  const channels=Math.min(2,channelData.length);
  const frames=Math.min(length,sampleRate*180,Math.floor(32*MiB/(channels*2)));
  const dataBytes=frames*channels*2;
  const wave=Buffer.allocUnsafe(dataBytes+44);
  wave.write('RIFF',0);wave.writeUInt32LE(dataBytes+36,4);wave.write('WAVEfmt ',8);
  wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(channels,22);
  wave.writeUInt32LE(sampleRate,24);wave.writeUInt32LE(sampleRate*channels*2,28);
  wave.writeUInt16LE(channels*2,32);wave.writeUInt16LE(16,34);
  wave.write('data',36);wave.writeUInt32LE(dataBytes,40);
  let offset=44;
  for(let i=0;i<frames;i++){
    for(let ch=0;ch<channels;ch++){
      const sample=Math.max(-1,Math.min(1,channelData[ch][i]||0));
      wave.writeInt16LE(Math.round(sample*(sample<0?32768:32767)),offset);
      offset+=2;
    }
  }
  await fs.writeFile(output,wave,{flag:'wx'});
}

async function main(){
  if(mode==='text'){
    await boundedFile(file,64*MiB);
    return type==='pdf'?pdfText():officeText(require,file,type);
  }
  if(mode==='preview'){
    const codec=codecs.get(type);
    await boundedFile(file,type==='svg'?4*MiB:32*MiB);
    if(codec)await audioPreview(codec);
    else await imagePreview();
    return {};
  }
  throw reject('Unsupported attachment processing operation',415);
}

try {
  // Dependency warnings (e.g. malformed PDF font diagnostics) cannot corrupt
  // the worker's machine-readable result line.
  console.log=console.warn;
  const result=await main();
  process.stdout.write(JSON.stringify(result));
}catch(error){
  const category=mode==='text'?(type==='pdf'?'PDF':'document'):codecs.has(type)?'audio':'image';
  const message=error.report||error.status===413||error.message==='Document XML must not contain a DTD'
    ?error.message:'Unable to process the '+category+' attachment';
  process.stdout.write(JSON.stringify({error:message,status:error.status??422}));
}
