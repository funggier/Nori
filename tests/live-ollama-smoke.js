import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-live-'));
const { server }=createApp({dataDir:path.join(dir,'Data'),pluginDir:path.join(dir,'Plugins')});
const text=async (url,opt)=>{ const r=await fetch(url,opt); const body=await r.text(); if(!r.ok)throw Error('HTTP '+r.status+' '+body); return JSON.parse(body); };
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const status=await text(base+'/api/models');
  if(!status.online) throw Error('Ollama is not running: '+status.error);
  const chosen=process.argv[2] || status.models.find(m=>m.id.startsWith('qwen3.5:0.8b'))?.id;
  if(!chosen || !status.models.some(m=>m.id===chosen))throw Error('Desired chat model not installed: '+chosen);
  const group=(await text(base+'/api/groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Integration Test'})})).group;
  const session=(await text(base+'/api/groups/'+group.id+'/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:chosen})})).session;
  const response=await fetch(base+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'Reply in one short sentence: What is Nori?',model:chosen,thinkMode:'off',maxTokens:96,useTools:false})});
  assert.equal(response.status,200);
  const sse=await response.text();
  assert.match(sse,/event: start/);
  assert.match(sse,/event: token/);
  assert.match(sse,/event: done/);
  const h=await text(base+'/api/groups/'+group.id+'/sessions/'+session.id+'/messages');
  assert.equal(h.messages.length,2);
  assert.equal(h.messages[1].status,'complete');
  assert.ok(h.messages[1].content.trim().length>0);
  assert.equal(h.messages[1].model,chosen);
  console.log(JSON.stringify({ok:true,provider:'Ollama',model:chosen,reply:h.messages[1].content.slice(0,200),status:h.messages[1].status,history:h.messages.length},null,2));
} finally {
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(dir,{recursive:true,force:true});
}
