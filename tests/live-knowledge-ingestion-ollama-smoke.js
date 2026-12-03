// Live Ollama extraction, isolated per-test Nori Global DB. No real Nori group/user data touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-knowledge-ollama-'));
const model=process.argv[2]||'qwen3.5:0.8b';
const app=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.resolve('Plugins')});
try{
 const group=app.store.createGroup('Live Knowledge Experiment');
 app.store.setPluginAccess(group.id,'EpiWeave',true,0);
 await app.memory.save(group.id,{expectedRevision:0,understanding:{
  goal:'Knowledge extraction test',requirements:[],decisions:[],current_state:'',open_questions:[],next_steps:[],
  evidence:[{claim:'RNNoise is used as a microphone noise reduction filter in the project AuralWeave.',source:'documented synthetic test statement',status:'reported'}]
 },changeReason:'Synthetic Ollama smoke test'});
 const started=Date.now();
 const proposal=await app.knowledgeIngestion.preview(group.id,{model});
 if(!proposal.claims.length)throw Error('No proposed claims');
 const review=proposal.claims.map(x=>({subject:x.subject.name,predicate:x.predicate,object:x.object,verification:x.verification,groundingWarnings:x.groundingWarnings,excerpt:x.evidence[0].excerpt}));
 if(review.some(x=>x.verification!=='reported'))throw Error('Model forged verification');
 console.log('LIVE_OLLAMA_KNOWLEDGE_PREVIEW '+JSON.stringify({model,elapsedMs:Date.now()-started,claims:review,globalWrites:0}));
}finally{
 await app.epiweaveBroker.close();await app.memory.close();await app.tools.close();await app.creativeTools.close();await app.webTools.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}