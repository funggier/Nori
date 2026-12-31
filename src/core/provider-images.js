// Provider-native images are binary artifacts, never model text.
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const maxImageBytes=32*1024*1024;
export function validateImageRequest({prompt,name='generated-image'}={}){
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>32000)throw fail('Invalid image prompt (1-32000 characters)');
 if(typeof name!=='string'||!name.trim()||name.length>160||name==='.'||name==='..'||/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(name)||/[. ]$/.test(name)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:[.]|$)/i.test(name))throw fail('Invalid image basename');
 return {prompt:prompt.trim(),name};
}
function identify(bytes){
 if(bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(8)===13&&bytes.toString('ascii',12,16)==='IHDR'&&bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0&&bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND')return {mime:'image/png',extension:'png'};
 if(bytes.length>=10&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)return {mime:'image/jpeg',extension:'jpg'};
 if(bytes.length>=20&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(bytes.toString('ascii',12,16))&&bytes.readUInt32LE(4)===bytes.length-8)return {mime:'image/webp',extension:'webp'};
 throw fail('Unsupported or truncated raster image format',502);
}
export function parseImageResult(base64,{mime,maxBytes=maxImageBytes}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>maxImageBytes)throw fail('Invalid image size limit');
 if(typeof base64!=='string'||!base64||!(/^[A-Za-z0-9+/]+={0,2}$/.test(base64))||base64.length%4===1)throw fail('Provider did not return valid inline base64 image bytes',502);
 if(base64.length>Math.ceil(maxBytes/3)*4)throw fail('Image size exceeds the byte limit',413);
 const bytes=Buffer.from(base64,'base64');
 if(bytes.length>maxBytes)throw fail('Image size exceeds the byte limit',413);
 if(bytes.toString('base64').replace(/=+$/,'')!==base64.replace(/=+$/,''))throw fail('Invalid base64 image data',502);
 const actual=identify(bytes);
 if(mime&&String(mime).toLowerCase().replace(/^image\/jpg$/,'image/jpeg')!==actual.mime)throw fail('Provider image format does not match returned bytes',502);
 return {...actual,bytes};
}
export function providerImageUsage(value){
 if(!value||typeof value!=='object')return {};
 const number=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:undefined;
 const entries={inputTokens:number(value.input_tokens??value.prompt_tokens??value.promptTokenCount),outputTokens:number(value.output_tokens??value.completion_tokens??value.candidatesTokenCount),cost:number(value.cost),totalTokens:number(value.total_tokens??value.totalTokenCount)};
 return Object.fromEntries(Object.entries(entries).filter(([,v])=>v!==undefined));
}

// Bound the JSON transport before allocating/decoding the inline image.
// Catalog responses use the normal provider transport; this is for image jobs.
export async function readImageJson(response){
 const limit=Math.ceil(maxImageBytes/3)*4+1024*1024;
 const declared=Number(response.headers.get('content-length')??0);
 if(declared>limit){await response.body?.cancel().catch(()=>{});throw fail('Provider image response exceeds size limit',413);}
 const chunks=[];let count=0;
 for await(const chunk of response.body??[]){count+=chunk.length;if(count>limit)throw fail('Provider image response exceeds size limit',413);chunks.push(chunk);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw fail('Invalid provider image response',502);}
}
export function singleImageResult(payload){
 if(!Array.isArray(payload?.data)||payload.data.length!==1)throw fail('Provider did not return exactly one image',502);
 const row=payload.data[0];
 const format=payload.output_format;
 const mime=row.media_type??(format==='jpg'||format==='jpeg'?'image/jpeg':['png','webp'].includes(format)?'image/'+format:undefined);
 return {...parseImageResult(row.b64_json,{mime}),usage:providerImageUsage(payload.usage)};
}