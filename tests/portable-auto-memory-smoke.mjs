// Portable relocation acceptance: automatic Memory without any human confirmation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const folder=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(folder,'Runtime','node.exe')));
const {createApp}=await import(pathToFileURL(path.join(folder,'src','server.js')).href);
const source='I prefer Thai explanations in every project, and for this specific group I prefer detailed logs.';
const backend={base:'mock://auto-packaged',models:async()=>[{id:'mock',name:'Mock'}],
 chat:async ({format,onToken})=>{
  if(format?.properties?.interpretation)return JSON.stringify({
   interpretation:'The user shared stable preferences for response language and project logs.',
   goal:'Acknowledge the preferences and preserve only the explicitly stated details.',
   context:'Thai explanations apply globally; detailed logs apply to this group.',
   uncertainty:'None.',
   approach:'Respond briefly and let automatic memory extract the supported preferences.',
   continuation:false,answerFirst:false,evidenceRequired:false,workIntent:'conversation'
  });
  if(format?.properties?.summary&&format?.properties?.nextSteps)return JSON.stringify({summary:'The user shared stable preferences.',nextSteps:[],userQuotes:[]});
  if(format)return JSON.stringify({items:[
   {scope:'global',kind:'explicit',topic:'preferred-language',text:'User prefers Thai explanations in every project',
    sourceQuote:'I prefer Thai explanations in every project',confidence:null},
   {scope:'group',kind:'explicit',topic:'local-logs',text:'User requests detailed logs in this group',
    sourceQuote:'for this specific group I prefer detailed logs',confidence:null}
  ]});
  onToken?.('Done');return 'Done';
 }};
const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(folder,'Plugins'),
 webDir:path.join(folder,'web'),modelBackend:backend});
try{
 const g=app.store.createGroup('Portable Autonomous Memory');
 const s=app.store.createSession(g.id,'Chat','mock');
 await new Promise(done=>app.server.listen(0,'127.0.0.1',done));
 const origin='http://127.0.0.1:'+app.server.address().port;
 const response=await fetch(origin+'/api/groups/'+g.id+'/sessions/'+s.id+'/chat',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({content:source,model:'mock',useTools:false})});
 assert.equal(response.status,200);
 assert.match(await response.text(),/event: done/);
 await app.autoMemory.idle();
 const global=app.store.getGlobal(),group=app.store.getGroupMemory(g.id);
 assert.equal(group.entries.at(-1).status,'active');
 assert.equal(global.entries.at(-1).status,'active');
 const user=app.store.messages(g.id,s.id).find(m=>m.role==='user');
 assert.equal(group.entries.at(-1).sourceMessageId,user.id);
 assert.equal(global.entries.at(-1).sourceMessageId,user.id);
 assert.equal(app.store.verifyGlobalMemory().valid,true);
 assert.equal(app.store.verifyGroupMemory(g.id).valid,true);
 const status=await fetch(origin+'/api/groups/'+g.id+'/memory/auto').then(r=>r.json());
 assert.equal(status.status.done,1);
 await app.memory.closeGroup?.(g.id);
 app.store.deleteSession(g.id,s.id);app.store.deleteGroup(g.id);
 assert.equal(app.store.getGlobal().entries.at(-1).status,'active');
 console.log('PORTABLE_AUTOMATIC_MEMORY_NO_REVIEW_PASS '+JSON.stringify({
  relocated:folder,globalRevision:app.store.getGlobal().revision,
  groupedSourceDeleted:true,automaticNoApproval:true,queueRecovered:true}));
}finally{
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 await app.autoMemory.close();
 for(const key of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[key].close();
}
