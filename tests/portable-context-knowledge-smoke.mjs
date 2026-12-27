// Run with the bundled Nori Runtime/node.exe against an EXTRACTED, RELOCATED Portable ZIP.
// Creates synthetic Nori Data only in the temporary unpack folder; never touches user Data.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

const install=path.resolve(process.argv[2]||'.');
assert.equal(path.resolve(process.execPath),path.resolve(path.join(install,'Runtime','node.exe')));
const serverFile=path.join(install,'src','server.js');
assert.ok(fs.existsSync(serverFile),'Packaged server missing');
const {createApp}=await import(pathToFileURL(serverFile).href);
const app=createApp({dataDir:path.join(install,'Data'),pluginDir:path.join(install,'Plugins'),
  webDir:path.join(install,'web'),modelBackend:{
  base:'mock://packaged-context',
  async models(){return [{id:'mock',name:'Packaged Model'}]},
  async chat({messages}){
    assert.ok(!JSON.stringify(messages).includes('Assistant invented evidence'));
    return JSON.stringify({claims:[{sourceIndex:0,subject:'ContextOriginNori',predicate:'includes',object:'KnowledgeReview',
      verification:'verified',confidence:1}]});
  }
}});
let serving=false;
const fetchJson=async (url,method='GET',body)=>{
 const res=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:{},
  body:body?JSON.stringify(body):undefined});
 return {status:res.status,body:await res.json()};
};
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));serving=true;
 const host='http://127.0.0.1:'+app.server.address().port;
 const health=await fetchJson(host+'/api/health');
 assert.equal(health.body.version,JSON.parse(fs.readFileSync(path.join(install,'package.json'),'utf8')).version);
 const a=app.store.createGroup('Portable Context A');
 const b=app.store.createGroup('Portable Context B');
 const s=app.store.createSession(a.id,'Portable Context Source','mock');
 const msg=app.store.addMessage(a.id,s.id,'user','ContextOriginNori includes KnowledgeReview for opt-in knowledge extraction',{status:'complete'});
 app.store.addMessage(a.id,s.id,'assistant','Assistant invented evidence',{status:'complete'});
 assert.equal(app.store.getPluginAccess(a.id).enabled.EpiWeave,true);
 assert.equal(app.store.getPluginAccess(b.id).enabled.EpiWeave,true);
 const route=host+'/api/groups/'+a.id+'/plugins/EpiWeave';
 const preview=await fetchJson(route+'/import-preview','POST',{
  model:'mock',source:'session_context',sessionId:s.id,maxMessages:1,offset:0
 });
 assert.equal(preview.status,200,JSON.stringify(preview.body));
 const proposal=preview.body.preview;
 assert.equal(proposal.source,'Session Context');
 assert.equal(proposal.claims[0].verification,'reported');
 assert.match(proposal.claims[0].source.ref,new RegExp(msg.id));
 const first=await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'ContextOriginNori'});
 assert.equal((await app.epiweaveBroker.execute(b.id,first.ticketId,true)).result.structuredContent.result.length,0);
 const applied=await fetchJson(route+'/import-apply','POST',{
  token:proposal.token,selected:[0],acknowledgedGlobalSharing:true
 });
 assert.equal(applied.status,200,JSON.stringify(applied.body));
 assert.equal(applied.body.savedCount,1);
 await app.memory.closeGroup(a.id);
 app.store.deleteSession(a.id,s.id);
 app.store.deleteGroup(a.id);
 const after=await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'ContextOriginNori'});
 const found=(await app.epiweaveBroker.execute(b.id,after.ticketId,true)).result.structuredContent.result;
 assert.equal(found.length,1);
 assert.equal(found[0].sourceGroup,a.id);
 assert.equal(found[0].sourceSession,s.id);
 assert.equal(found[0].sourceKind,'context');
 assert.equal(found[0].verification,'reported');
 assert.equal(found[0].evidence[0].observedAt,msg.createdAt);
 // A research answer by Nori is a knowledge PROPOSAL, not a verified fact or task instruction.
 const aiGroup=app.store.createGroup('Portable AI Source');
 const aiSession=app.store.createSession(aiGroup.id,'Synthetic AI answer','mock');
 const aiMessage=app.store.addMessage(aiGroup.id,aiSession.id,'assistant',
  'Synthetic Nori conclusion: ContextOriginNori includes KnowledgeReview. Cited https://example.org/unverified',
  {status:'complete',provider:'ollama',model:'test-synthetic-model'});
 assert.equal(app.store.getPluginAccess(aiGroup.id).enabled.EpiWeave,true);
 const aiBase=host+'/api/groups/'+aiGroup.id+'/plugins/EpiWeave';
 const aiPreview=await fetchJson(aiBase+'/import-preview','POST',{
   model:'mock',source:'session_context',sessionId:aiSession.id,maxMessages:1,offset:0,messageRoles:'assistant'
 });
 assert.equal(aiPreview.status,200,JSON.stringify(aiPreview.body));
 assert.equal(aiPreview.body.preview.claims[0].source.kind,'agent_synthesis');
 assert.equal(aiPreview.body.preview.claims[0].verification,'reported');
 assert.equal(aiPreview.body.preview.claims[0].sourceModel,'test-synthetic-model');
 assert.match(aiPreview.body.preview.claims[0].source.ref,new RegExp(aiMessage.id));
 const aiWrite=await fetchJson(aiBase+'/import-apply','POST',{
   token:aiPreview.body.preview.token,selected:[0],acknowledgedGlobalSharing:true
 });
 assert.equal(aiWrite.status,200,JSON.stringify(aiWrite.body));
 assert.equal(aiWrite.body.savedCount,1);
 const aiTicket=await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'ContextOriginNori'});
 const aiKnowledge=(await app.epiweaveBroker.execute(b.id,aiTicket.ticketId,true)).result.structuredContent.result;
 assert.ok(aiKnowledge.some(c=>c.sourceKind==='agent_synthesis'&&c.sourceSession===aiSession.id&&c.verification==='reported'));

 console.log('PACKAGED_SESSION_CONTEXT_IMPORT_PASS '+JSON.stringify({
  version:health.body.version,relocated:install,
  realMcp:true,selectedImport:true,sourceSessionRetained:true,
  knowledgeSurvivesGroupDeletion:true
 }));
}finally{
 if(serving)await new Promise(resolve=>app.server.close(resolve));
 for(const name of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[name].close();
}