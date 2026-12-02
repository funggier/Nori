import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const model=process.argv[2]||'qwen3.5:0.8b';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-context-ollama-'));
const app=createApp({dataDir:path.join(dir,'Data')});
try{
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const g=app.store.createGroup('Live Context Test');
 const s=app.store.createSession(g.id,'Context Test',model);
 app.store.updateSession(g.id,s.id,{contextWindow:4096,useTools:false});
 const response=await fetch('http://127.0.0.1:'+app.server.address().port+
   '/api/groups/'+g.id+'/sessions/'+s.id+'/chat',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({content:'Please answer with exactly one short word: OK',model,thinkMode:'off',useTools:false,maxTokens:32})
 });
 if(!response.ok)throw Error('HTTP '+response.status+': '+await response.text());
 const stream=await response.text();
 if(!stream.includes('event: done'))throw Error('Ollama did not complete: '+stream.slice(-1200));
 const result=app.store.getSession(g.id,s.id);
 if(!(result.lastUsage?.promptTokens>0)||!(result.lastUsage?.completionTokens>0))
   throw Error('Native provider token counts missing '+JSON.stringify(result.lastUsage));
 const messages=app.store.messages(g.id,s.id);
 console.log('REAL_OLLAMA_CONTEXT '+JSON.stringify({model,numCtx:result.contextWindow,
   promptTokens:result.lastUsage.promptTokens,completionTokens:result.lastUsage.completionTokens,
   reply:messages.at(-1).content.slice(0,130),source:result.lastUsage.source}));
}finally{
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
