// Live local Ollama model acceptance, isolated synthetic Session and Nori Data.
// Does NOT commit a claim to the user's real Global Knowledge.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createApp} from '../src/server.js';

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ai-answers-ollama-'));
const model=process.argv[2]||'qwen3.5:0.8b';
const app=createApp({dataDir:path.join(temp,'Data'),pluginDir:path.resolve('Plugins')});
try{
 const group=app.store.createGroup('Synthetic Context Knowledge');
 const session=app.store.createSession(group.id,'Synthetic Chat',model);
 app.store.addMessage(group.id,session.id,'user','Find facts about RNNoise',{status:'complete'});
 app.store.addMessage(group.id,session.id,'assistant','RNNoise audio denoising generally processes at 48 kHz. Source: https://example.org/placeholder',{status:'complete',provider:'ollama',model});
 app.store.setPluginAccess(group.id,'EpiWeave',true,0);
 const beginning=Date.now();
 const preview=await app.knowledgeIngestion.preview(group.id,{model,source:'session_context',sessionId:session.id,messageRoles:'assistant'});
 if(preview.claims.length<1||preview.claims.some(c=>c.verification!=='reported'||c.source.kind!=='agent_synthesis'))
   throw Error('Live model produced untrusted or invalid verification');
 const stats=await app.epiweaveBroker.execute(group.id,
  (await app.epiweaveBroker.prepare(group.id,'epiweave_stats',{})).ticketId,true);
 if(stats.result.structuredContent.result.counts.claims!==0)throw Error('Preview made an unauthorized write');
 console.log('LIVE_AI_ANSWER_OLLAMA_PREVIEW_PASS '+JSON.stringify({
  model,elapsedMs:Date.now()-beginning,claims:preview.claims.map(c=>({
   subject:c.subject.name,predicate:c.predicate,object:c.object,
   verification:c.verification,groundingWarnings:c.groundingWarnings
  })),globalWrites:0
 }));
}finally{
 for(const b of ['epiweaveBroker','memory','tools','creativeTools','webTools'])await app[b].close();
 fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}