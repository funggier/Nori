// Windows relocated Portable v0.21 acceptance: no Tool replay, source-linked Rollover.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const target=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(target,'Runtime','node.exe')));
const {createApp}=await import(pathToFileURL(path.join(target,'src/server.js')).href);
const mock={base:'mock://packaged',models:async()=>[{id:'mock',name:'Mock'}],
 chat:async({messages,format})=>{
  if(!format)throw Error('Rollover unexpectedly used regular Chat mode');
  const input=JSON.parse(messages[1].content);
  return JSON.stringify({summary:'The operator is building an agent and must confirm each Task and Tool action. Prior results are unverified and no old Tool call should be repeated.',
   sourceIds:[input.conversation.find(x=>x.role==='user').id],uncertainties:['Prior Tool effect not proven']});
 }};
const app=createApp({dataDir:path.join(target,'Data'),pluginDir:path.join(target,'Plugins'),
 webDir:path.join(target,'web'),modelBackend:mock,enableAutomaticMemory:false});
try{
 const store=app.store,g=store.createGroup('Portable synthetic safe rollover');
 const s=store.createSession(g.id,'Older Session','mock');
 const original=store.addMessage(g.id,s.id,'user','Continue Nori in a new Session without replaying Tool calls');
 store.addMessage(g.id,s.id,'assistant','A plan was proposed only',{status:'complete',model:'mock'});
 const task=app.durable.create(g.id,{goal:'Complete rollover',sessionId:s.id,steps:['Verify']});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 const call=async(route,body)=>fetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const endpoint='/api/groups/'+g.id+'/sessions/'+s.id+'/rollover';
 const previewRes=await call(endpoint+'/preview',{model:'mock',taskId:task.id});
 assert.equal(previewRes.status,200);
 const draft=(await previewRes.json()).preview;
 assert.deepEqual(draft.sourceMessageIds,[original.id]);
 assert.equal(store.listSessions(g.id).length,1);
 const denied=await call(endpoint+'/commit',{token:draft.token,confirmed:false});
 assert.equal(denied.status,400);
 const committed=await call(endpoint+'/commit',{token:draft.token,confirmed:true,
  title:'Continued Session',summary:draft.summary});
 assert.equal(committed.status,201);
 const created=(await committed.json()).session;
 assert.equal(store.messages(g.id,created.id).length,0);
 assert.equal(created.handoff.provenance.kind,'model_generated_operator_confirmed');
 assert.equal(created.handoff.taskId,task.id);
 assert.equal(app.durable.get(g.id,task.id).actions.length,0);
 assert.equal(app.durable.get(g.id,task.id).status,'planned');
 const replay=await call(endpoint+'/commit',{token:draft.token,confirmed:true,title:'Duplicate'});
 assert.equal(replay.status,404);
 const context=await fetch(base+'/api/groups/'+g.id+'/sessions/'+created.id+'/context').then(r=>r.json());
 assert.equal(context.context.historyMessageCount,0);
 assert.equal(typeof context.rollover.recommended,'boolean');
 console.log('PORTABLE_SAFE_ROLLOVER_PASS '+JSON.stringify({version:JSON.parse(fs.readFileSync(path.join(target,'package.json'),'utf8')).version,
  relocated:target,sourceId:original.id,confirmed:true,sourcePreserved:true,newSessionEmpty:true,toolReplays:0,taskUnchanged:true}));
}finally{
 if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
 for(const x of ['autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools'])
  await app[x]?.close?.();
 // Remove synthetic data only (fresh Group identified by name).
 for(const g of app.store.listGroups().filter(g=>g.name==='Portable synthetic safe rollover'))
  app.store.deleteGroup(g.id);
}
