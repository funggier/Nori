import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=';
const draft=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const args={provider:'openrouter',model:'openrouter://vendor/image',prompt:'tiny cozy island',name:'island'};
async function fixture(t,{failure=false,permission='allow'}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-provider-image-'));
 let posts=0,seen=[],schemas=[];
 const backend={base:'mock://image-controller',models:async()=>[{id:'controller'}],async chat(o){
  const sys=o.messages[0]?.content??'';
  if(sys.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'One image requested',goal:'Generate one requested image and verify file',context:'User selected OpenRouter',uncertainty:'none',approach:'Use native provider image capability',continuation:false,answerFirst:false,workIntent:'new',evidenceRequired:true});
  if(o.format)return JSON.stringify({summary:'Provider image result recorded',nextSteps:[],userQuotes:[]});
  if(!o.returnMessage)return 'Image work result recorded';
  schemas.push(o.tools.map(x=>x.function.name));
  const results=o.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));seen=results;
  if(!results.length)return draft('nori_find_tools',{pluginId:'ProviderImages',query:'nori_generate_image'});
  if(results.length===1)return draft('nori_list_image_models',{provider:'openrouter'});
  if(results.length===2)return draft('nori_generate_image',args);
  if(results.length===3)return draft('nori_generate_image',{...args,name:'second-name'});
  return {content:'Native image operation settled. See actual file or error.',tool_calls:[]};
 }};
 const app=createApp({dataDir:dir,modelBackend:backend,openRouterKey:'fixture',enableAutomaticMemory:false,openRouterFetch:async(url,opts)=>{
  if(new URL(url).pathname.endsWith('/images/models'))return Response.json({data:[{id:'vendor/image',name:'Fixture image'}]});
  assert.equal(new URL(url).pathname,'/api/v1/images');posts++;
  if(failure)throw new Error('connection lost after provider dispatch');
  return Response.json({data:[{b64_json:png,media_type:'image/png'}],usage:{cost:0.02}});
 }});
 t.after(async()=>{app.server.closeAllConnections();if(app.server.listening)await new Promise(r=>app.server.close(r));await app.memory.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});});
 await listenFetchSafe(app.server);
 const g=app.store.createGroup('Provider image fixture'),s=app.store.createSession(g.id,'Image test','controller');
 app.store.setPluginAccess(g.id,'ProviderImages',true,app.store.getPluginAccess(g.id).revision);
 app.store.setPluginPermission(g.id,'ProviderImages',permission,app.store.getPluginAccess(g.id).revision,permission==='allow');
 const base='http://127.0.0.1:'+app.server.address().port+'/api/groups/'+g.id,url=base+'/sessions/'+s.id;
 return {app,dir,g,s,base,url,counts:()=>({posts,seen,schemas}),chat:()=>fetch(url+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content:'Generate exactly one tiny cozy island image using OpenRouter vendor/image and save it.',model:'controller',useTools:true})})};
}
test('native image tools publish verified real file bytes and prevent duplicate generation in the same turn',async t=>{
 const f=await fixture(t);const response=await f.chat();const wire=await response.text();assert.match(wire,/event: done/);
 const {posts,seen,schemas}=f.counts();
 assert.ok(schemas.some(names=>names.includes('nori_generate_image')));
 assert.equal(posts,1);assert.equal(seen[0].tools[0].nativeTool,'nori_generate_image');assert.equal(seen[1].models[0].id,args.model);
 assert.equal(seen[2].attachment.name,'island.png');assert.equal(seen[3].alreadyGenerated,true);assert.equal(seen[3].attachment.id,seen[2].attachment.id);
 assert.doesNotMatch(JSON.stringify(seen),/iVBORw0KGgo/);
 const saved=f.app.store.messages(f.g.id,f.s.id).flatMap(m=>m.attachments??[]);assert.equal(saved.length,1);assert.equal(saved[0].id,seen[2].attachment.id);
 const downloaded=await fetch(f.url+'/attachments/'+saved[0].id+'/download');assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),Buffer.from(png,'base64'));
 const outputs=(await (await fetch(f.base+'/outputs')).json()).outputs;assert.equal(outputs.length,1);assert.equal(outputs[0].name,'island.png');
 const outputDownloaded=await fetch(new URL(outputs[0].downloadUrl,f.base));assert.deepEqual(Buffer.from(await outputDownloaded.arrayBuffer()),Buffer.from(png,'base64'));
});
test('image transport uncertainty never retries the charged dispatch, and produces no fabricated image file',async t=>{
 const f=await fixture(t,{failure:true});await (await f.chat()).text();
 const {posts,seen}=f.counts();assert.equal(posts,1);
 assert.ok(seen.some(r=>r.status==='uncertain'||/unknown|uncertain/i.test(r.error??'')));
 const outputs=(await (await fetch(f.base+'/outputs')).json()).outputs;assert.equal(outputs.length,0);
 assert.equal(f.app.store.messages(f.g.id,f.s.id).flatMap(m=>m.attachments??[]).length,0);
});

test('the ProviderImages Ask setting exposes the provider cost approval and denial prevents dispatch',async t=>{
 const f=await fixture(t,{permission:'ask'}),response=await f.chat();
 let approved=false,wire='';for await(const chunk of response.body){wire+=Buffer.from(chunk).toString('utf8');
  const frame=wire.match(/event: approval_required\r?\ndata: ([^\n]+)/);if(frame&&!approved){approved=true;const request=JSON.parse(frame[1]);assert.equal(request.toolName,'nori_generate_image');assert.match(request.risk,/quota or charges/);assert.equal(request.arguments.provider,'openrouter');assert.equal(f.counts().posts,0);
   const res=await fetch(f.url+'/chat/approve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ticketId:request.ticketId,approved:false})});assert.equal(res.status,200);
  }
 }
 assert.equal(approved,true);assert.equal(f.counts().posts,0);assert.match(wire,/declined/i);
});
test('disabled image capability is discoverable but cannot generate or contact the provider',async t=>{
 const f=await fixture(t);f.app.store.setPluginAccess(f.g.id,'ProviderImages',false,f.app.store.getPluginAccess(f.g.id).revision);
 await (await f.chat()).text();const {posts,seen}=f.counts();assert.equal(posts,0);assert.equal(seen[0].tools[0].availability.status,'plugin_disabled');assert.equal(seen[1].status,'disabled');assert.equal(seen[2].status,'blocked');
});
