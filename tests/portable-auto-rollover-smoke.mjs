// Extracted, relocated Windows ZIP acceptance of default-on guarded Core Auto Rollover.
// Run using packaged Runtime/node.exe and with an initially empty bundled Data directory.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const root=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(root,'Runtime','node.exe')));
const {createApp}=await import(pathToFileURL(path.join(root,'src/server.js')).href);
const model={base:'mock://portable-automatic',models:async()=>[{id:'mock',name:'Mock'}],
 activeContextWindow:async()=>1024,
 async chat(o){
  if(o.format==='json'){
   const data=JSON.parse(o.messages[1].content);
   return JSON.stringify({summary:'The user continues Nori development with no Durable Tasks and no Tools. This unverified AI summary is for a safe new Session.',
    sourceIds:[data.conversation.find(m=>m.role==='user').id],uncertainties:[]});
  }
  o.onUsage?.({promptTokens:920,completionTokens:12});o.onToken?.('Done');
  return 'Done';
 }};
const app=createApp({dataDir:path.join(root,'Data'),pluginDir:path.join(root,'Plugins'),
 webDir:path.join(root,'web'),modelBackend:model,enableAutomaticMemory:false,enableUnderstandingLifecycle:false});
const g=app.store.createGroup('Portable synthetic opt-in rollover');
try{
 const s=app.store.createSession(g.id,'Before move','mock');
 app.store.updateSession(g.id,s.id,{useTools:false});
 app.store.addMessage(g.id,s.id,'user','Keep project goals across Sessions');
 app.store.addMessage(g.id,s.id,'assistant','No Tool actions were taken',{status:'complete'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 const prefix='/api/groups/'+g.id+'/sessions/'+s.id;
 const request=async(url,method='GET',data)=>{
  const r=await fetch(base+url,{method,
   headers:data?{'content-type':'application/json'}:{},
   body:data?JSON.stringify(data):undefined});
  const body=await r.text();
  return {status:r.status,body:r.headers.get('content-type')?.includes('json')?JSON.parse(body):body};
 };
 assert.equal((await request(prefix+'/auto-rollover')).body.settings.enabled,true);
 // Default-auto requires no user toggle or context-configuration changes.
 const stream=await request(prefix+'/chat','POST',{model:'mock',content:'Continue without any Tools',
  useTools:false});
 assert.equal(stream.status,200);
 let final=null;
 for(let i=0;i<75;i++){
  const x=(await request(prefix+'/auto-rollover')).body;
  if(['completed','skipped','failed'].includes(x.status.state)){final=x;break;}
  await new Promise(resolve=>setTimeout(resolve,40));
 }
 assert.equal(final?.status.state,'completed',JSON.stringify(final));
 const next=app.store.getSession(g.id,final.status.successorSessionId);
 assert.equal(next.autoRollover.enabled,true);
 assert.equal(next.handoff.provenance.kind,'model_generated_guarded_auto');
 assert.equal(app.store.messages(g.id,next.id).length,0);
 assert.equal(app.store.getSession(g.id,s.id).autoRollover.enabled,true,'Auto Rollover now belongs to the SessionGroup');
 assert.equal(app.durable.list(g.id).length,0);
 assert.equal((await request(prefix+'/auto-rollover')).body.status.successorSessionId,next.id);
 console.log('PORTABLE_OPT_IN_AUTO_ROLLOVER_PASS '+JSON.stringify({
  version:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,
  relocated:root,automaticDefault:true,thresholdNative:true,contextDetectedWithoutManualConfig:true,
  successorEmpty:true,autoModeInherited:true,toolsReplayed:0,packagedNode:process.version
 }));
}finally{
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 await app.autoRollover.close();
 for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])await app[x]?.close?.();
 app.store.deleteGroup(g.id);
}