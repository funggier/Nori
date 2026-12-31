import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImageResult,validateImageRequest} from '../src/core/provider-images.js';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
test('provider image bytes are decoded exactly and the actual format determines extension',()=>{
 const p=parseImageResult(png,{mime:'image/png'});
 assert.equal(p.mime,'image/png');assert.equal(p.extension,'png');assert.deepEqual(p.bytes,Buffer.from(png,'base64'));
 const jpeg=Buffer.from([255,216,255,224,0,4,0,0,255,217]);
 assert.equal(parseImageResult(jpeg.toString('base64')).extension,'jpg');
 const webp=Buffer.concat([Buffer.from('RIFF'),Buffer.from([12,0,0,0]),Buffer.from('WEBPVP8 '),Buffer.from([0,0,0,0])]);
 assert.equal(parseImageResult(webp.toString('base64')).extension,'webp');
});
test('provider image decoding rejects invalid, mismatched, oversized, URL-only or truncated results',()=>{
 for(const value of ['https://example.com/image.png','%%%','data:image/png;base64,'+png,'',png.slice(0,20),Buffer.from('<svg/>').toString('base64')])assert.throws(()=>parseImageResult(value),/image|base64|format/i);
 assert.throws(()=>parseImageResult(png,{mime:'image/jpeg'}),/format/i);
 assert.throws(()=>parseImageResult(png,{maxBytes:20}),/size|bytes/i);
});
test('provider image request validates bounded prompt and safe portable basename',()=>{
 assert.deepEqual(validateImageRequest({prompt:' A floating island ',name:'cozy.island'}),{prompt:'A floating island',name:'cozy.island'});
 for(const name of ['../escape','C:\\temp\\foo','CON','nul.png','x.','a/b',''])assert.throws(()=>validateImageRequest({prompt:'hello',name}),/name/i);
 for(const prompt of ['',null,' '.repeat(30),'x'.repeat(33000)])assert.throws(()=>validateImageRequest({prompt,name:'okay'}),/prompt/i);
});
import {createOpenRouter} from '../src/core/openrouter.js';
import {createOpenCode} from '../src/core/opencode.js';
const requestCall=(url,options)=>({url:new URL(url),method:options.method,body:options.body?JSON.parse(options.body):null,headers:options.headers});
test('OpenRouter image discovery is separated from chat and generates actual inline bytes via native API',async()=>{
 const calls=[],model={id:'vendor/image',name:'Native image',architecture:{input_modalities:['text'],output_modalities:['image']}};
 const p=createOpenRouter({apiKey:'fixture',fetchImpl:async(url,options)=>{
  const c=requestCall(url,options);calls.push(c);assert.equal(c.headers.Authorization,'Bearer fixture');assert.equal(c.url.origin,'https://openrouter.ai');
  if(c.url.pathname==='/api/v1/key')return Response.json({data:{}});
  if(c.url.pathname==='/api/v1/models')return Response.json({data:[model,{id:'vendor/chat',architecture:{output_modalities:['text']}}]});
  if(c.url.pathname==='/api/v1/images/models')return Response.json({data:[model]});
  assert.equal(c.url.pathname,'/api/v1/images');assert.deepEqual(c.body,{model:'vendor/image',prompt:'A small cozy island',response_format:'b64_json'});
  return Response.json({data:[{b64_json:png,media_type:'image/png'}],usage:{cost:0.02,total_tokens:7}});
 }});
 assert.deepEqual((await p.models()).map(x=>x.id),['vendor/chat']);
 assert.deepEqual((await p.imageModels()).map(x=>x.id),['vendor/image']);
 const generated=await p.generateImage({model:'vendor/image',prompt:'A small cozy island'});assert.deepEqual(generated.bytes,Buffer.from(png,'base64'));assert.equal(generated.usage.cost,0.02);
 await assert.rejects(p.generateImage({model:'vendor/chat',prompt:'do not send'}),/image model/i);
 assert.equal(calls.filter(x=>x.url.pathname==='/api/v1/images').length,1);
});
test('OpenRouter native provider quota failure is explicit and never retried',async()=>{
 let posts=0;const p=createOpenRouter({apiKey:'fixture',fetchImpl:async(url,options)=>new URL(url).pathname.endsWith('/models')?Response.json({data:[{id:'vendor/image'}]}):(posts++,Response.json({error:{message:'not enough'}},{status:429}))});
 await assert.rejects(p.generateImage({model:'vendor/image',prompt:'hi'}),error=>error.status===429);assert.equal(posts,1);
});
test('OpenCode Console image catalog and documented endpoint selection never use Go or guessed routes',async()=>{
 const calls=[];
 const image=(id,extra={})=>({id,type:'image',name:id,modalities:{input:['text'],output:['image']},...extra});
 const list=[image('gpt-image-2.5-sunburst'),image('gemini-nano-banana-3'),image('seedream-5.5'),image('unproven-image'),image('grok-imagine-image-2.0')];
 const p=createOpenCode({apiKey:'fixture',fetchImpl:async(url,options)=>{
  const c=requestCall(url,options);calls.push(c);assert.equal(c.url.origin,'https://opencode.ai');assert.equal(c.headers.Authorization,'Bearer fixture');
  if(c.url.pathname==='/inference/v1/models')return Response.json({data:list});
  if(c.url.pathname==='/console/api/v1/models')return Response.json({opencode:{models:{}},'opencode-go':{models:{image:image('gpt-image-2.5-sunburst')}}});
  const model=c.body.model;
  if(c.url.pathname==='/inference/google/v1beta/models/gemini-nano-banana-3:generateContent'){assert.equal(c.body.contents[0].parts[0].text,'island');return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:png}}]}}]});}
  if(c.url.pathname==='/inference/openai/v1/images/generations'){assert.equal(model,'gpt-image-2.5-sunburst');assert.equal(c.body.prompt,'island');return Response.json({data:[{b64_json:png}],output_format:'png',usage:{cost:0.1}});}
  if(c.url.pathname==='/inference/openrouter/api/v1/images'){assert.equal(model,'seedream-5.5');return Response.json({data:[{b64_json:png,media_type:'image/png'}]});}
  if(c.url.pathname==='/inference/xai/v1/images/generations'){assert.equal(model,'grok-imagine-image-2.0');return Response.json({data:[{b64_json:png}]});}
  throw Error('Unexpected image route');
 }});
 assert.deepEqual(await p.models(),[]);
 assert.deepEqual((await p.imageModels()).map(x=>x.id),['console/gpt-image-2.5-sunburst','console/gemini-nano-banana-3','console/seedream-5.5','console/grok-imagine-image-2.0']);
 for(const id of ['console/gpt-image-2.5-sunburst','console/gemini-nano-banana-3','console/seedream-5.5','console/grok-imagine-image-2.0'])assert.deepEqual((await p.generateImage({model:id,prompt:'island'})).bytes,Buffer.from(png,'base64'));
 for(const id of ['go/gpt-image-2.5-sunburst','console/unproven-image'])await assert.rejects(p.generateImage({model:id,prompt:'island'}),/image model/i);
 assert.equal(calls.filter(c=>c.method==='POST').length,4);
});


import {createChatGPT} from '../src/core/chatgpt.js';
const imageChatProfile='profile-fixture';
test('ChatGPT image generation uses the selected OAuth profile and only the documented public Responses API',async()=>{
 const calls=[],auth={visible:()=>({sharing:true}),credentials:async id=>{assert.equal(id,imageChatProfile);return {profileId:id,access:'test-oauth'};}};
 const p=createChatGPT({auth,fetchImpl:async(url,options)=>{
  const c=requestCall(url,options);calls.push(c);assert.equal(c.url.origin,'https://api.openai.com');assert.equal(c.headers.Authorization,'Bearer test-oauth');
  if(c.url.pathname==='/v1/models')return Response.json({models:[
    {slug:'gpt-6.2-sol',visibility:'list',display_name:'Sol',supports_image_generation:true},
    {slug:'gpt-6-luna',visibility:'list',display_name:'Luna'},
    {slug:'gpt-6.3-astra',visibility:'list',supports_image_generation:false},
    {slug:'unproven',visibility:'list'}
  ]});
  assert.equal(c.url.pathname,'/v1/responses');assert.equal(c.body.model,'gpt-6-luna');assert.equal(c.body.store,false);assert.equal(c.body.stream,true);
  assert.equal(c.body.tools[0].type,'image_generation');assert.equal(c.body.tool_choice.type,'image_generation');assert.equal(c.body.input[0].content,'small island');
  return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[{type:'image_generation_call',result:png}],usage:{input_tokens:5,output_tokens:12}}})+'\n\n');
 }});
 assert.deepEqual((await p.imageModels({chatGPTProfileId:imageChatProfile})).map(x=>[x.id,x.capability]),[['gpt-6.2-sol','advertised'],['gpt-6-luna','unverified']]);
 const r=await p.generateImage({model:'gpt-6-luna',prompt:'small island',chatGPTProfileId:imageChatProfile});assert.deepEqual(r.bytes,Buffer.from(png,'base64'));assert.equal(r.usage.outputTokens,12);
 await assert.rejects(p.generateImage({model:'unproven',prompt:'do not dispatch',chatGPTProfileId:imageChatProfile}),/image model/i);
 assert.equal(calls.filter(x=>x.method==='POST').length,1);
});
test('ChatGPT image generation rejects partial-only, failed or incomplete stream; quota never retried',async()=>{
 for(const event of [{type:'response.image_generation_call.partial_image',partial_image_b64:png},{type:'response.incomplete',response:{status:'incomplete'}},{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}},{type:'response.completed',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'done'}]}]}}]){
  let posts=0;const p=createChatGPT({auth:{visible:()=>({sharing:true}),credentials:async()=>({profileId:imageChatProfile,access:'fixture'})},fetchImpl:async(url,options)=>{
   if(new URL(url).pathname==='/v1/models')return Response.json({models:[{slug:'gpt-6.2-sol',visibility:'list'}]});
   posts++;return new Response('data: '+JSON.stringify(event)+'\n\n');
  }});
  await assert.rejects(p.generateImage({model:'gpt-6.2-sol',chatGPTProfileId:imageChatProfile,prompt:'small island'}),err=>event.type==='response.failed'?err.status===429:err.status===502);
  assert.equal(posts,1);
 }
});


import {createModelProviders} from '../src/core/model-providers.js';
test('Core dispatches images only through the explicitly selected configured provider, and rejects a mismatching model prefix',async()=>{
 let remote=0,settings={revision:0};const p=createModelProviders({store:{readModelProviderSettings:()=>settings,writeModelProviderSettings:x=>{settings=x}},ollama:{},openRouterKey:'fixture',openCodeKey:'',chatGPTAuth:{visible:()=>({sharing:false})},openRouterFetch:async(url,options)=>{
  if(new URL(url).pathname.endsWith('/models'))return Response.json({data:[{id:'vendor/image'}]});
  remote++;return Response.json({data:[{b64_json:png,media_type:'image/png'}]});
 }});
 assert.deepEqual((await p.imageModels('openrouter')).map(x=>x.id),['openrouter://vendor/image']);
 await assert.rejects(p.generateImage({provider:'opencode',model:'openrouter://vendor/image',prompt:'do not send'}),/provider/i);
 await assert.rejects(p.imageModels('ollama'),/image generation/i);
 assert.equal(remote,0);
 const img=await p.generateImage({provider:'openrouter',model:'openrouter://vendor/image',prompt:'island',scheduling:{groupId:'g',mode:'single'}});
 assert.equal(remote,1);assert.deepEqual(img.bytes,Buffer.from(png,'base64'));
});


test('ChatGPT plan explicitly rejected native image capability is reported and not automatically retried',async()=>{
 let posts=0;const p=createChatGPT({auth:{visible:()=>({sharing:true}),credentials:async()=>({profileId:imageChatProfile,access:'fixture'})},fetchImpl:async(url,opts)=>{
  if(new URL(url).pathname==='/v1/models')return Response.json({models:[{slug:'gpt-6-luna',visibility:'list'}]});
  posts++;return Response.json({error:{code:'subscription_sharing_unsupported_capability'}},{status:400});
 }});
 const o={model:'gpt-6-luna',prompt:'island',chatGPTProfileId:imageChatProfile};
 await assert.rejects(p.generateImage(o),err=>err.providerCode==='subscription_sharing_unsupported_capability');
 const [m]=await p.imageModels({chatGPTProfileId:imageChatProfile});assert.equal(m.capability,'unsupported');assert.match(m.reason,/plan/i);
 await assert.rejects(p.generateImage(o),err=>err.providerCode==='subscription_sharing_unsupported_capability');assert.equal(posts,1);
});
