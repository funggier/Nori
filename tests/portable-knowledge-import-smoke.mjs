// Run with bundled Runtime/node.exe after extracting and relocating the full Portable ZIP.
// This verifies actual packaged files, not the development worktree.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const installed=path.resolve(process.argv[2]||'.');
const runtime=path.join(installed,'Runtime','node.exe');
assert.equal(path.resolve(process.execPath),path.resolve(runtime),'Use bundled runtime for this smoke');
const serverFile=path.join(installed,'src','server.js');
assert.ok(fs.existsSync(serverFile));
const {createApp}=await import(pathToFileURL(serverFile).href);
const app=createApp({dataDir:path.join(installed,'Data'),pluginDir:path.join(installed,'Plugins'),
 webDir:path.join(installed,'web'),modelBackend:{
  base:'mock://portable-knowledge',
  async models(){return[{id:'mock',name:'Packaged Mock'}]},
  async chat(){return JSON.stringify({claims:[{sourceIndex:0,subject:'PackagedNori',
   predicate:'supports',object:'ReviewedImport',verification:'verified',confidence:1}]})}
 }});
await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
const host='http://127.0.0.1:'+app.server.address().port;
async function request(route,method='GET',body){
 const res=await fetch(host+route,{method,headers:body?{'Content-Type':'application/json'}:{},
 body:body?JSON.stringify(body):undefined});
 return {status:res.status,data:await res.json()};
}
try{
 const health=await request('/api/health');
 assert.equal(health.data.version,JSON.parse(fs.readFileSync(path.join(installed,'package.json'),'utf8')).version);
 const a=app.store.createGroup('Packaged Knowledge A');
 const b=app.store.createGroup('Packaged Knowledge B');
 assert.equal(app.store.getPluginAccess(a.id).enabled.EpiWeave,true);
 assert.equal(app.store.getPluginAccess(b.id).enabled.EpiWeave,true);
 await app.memory.save(a.id,{expectedRevision:0,understanding:{
  goal:'Proof of packaged import',requirements:[],decisions:[],current_state:'',
  open_questions:[],next_steps:[],evidence:[{claim:'PackagedNori supports ReviewedImport',
   source:'portable acceptance test',status:'reported'}]
 },changeReason:'Portable relocation test'});
 const pathBase='/api/groups/'+a.id+'/plugins/EpiWeave';
 const preview=await request(pathBase+'/import-preview','POST',{model:'mock'});
 assert.equal(preview.status,200,JSON.stringify(preview.data));
 assert.equal(preview.data.preview.claims.length,1);
 assert.equal(preview.data.preview.claims[0].verification,'reported');
 const apply=await request(pathBase+'/import-apply','POST',{token:preview.data.preview.token,
   selected:[0],acknowledgedGlobalSharing:true});
 assert.equal(apply.status,200,JSON.stringify(apply.data));
 assert.equal(apply.data.savedCount,1);
 const ticket=await app.epiweaveBroker.prepare(b.id,'epiweave_search',{query:'PackagedNori'});
 const result=await app.epiweaveBroker.execute(b.id,ticket.ticketId,true);
 assert.equal(result.result.structuredContent.result.length,1);
 assert.ok(fs.existsSync(path.join(installed,'Data','Global','EpiWeave','epiweave.sqlite')));
 console.log('PACKAGED_KNOWLEDGE_IMPORT_PASS '+JSON.stringify({
  version:health.data.version,relocatedRoot:installed,verifiedMcp:true,
  source:'Nori OngoingUnderstanding',humanApproved:true,
  reportedOnly:true,globalReuse:true}));
}finally{
 await new Promise(resolve=>app.server.close(resolve));
 await app.epiweaveBroker.close();await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
}