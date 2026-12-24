import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nori-model-capability-'));
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

async function runCase({info,lookupError=false}={}){
 const folder=temp(),calls=[];
 const fake={
  async models(){return [{id:'fixture:latest',name:'Fixture'}];},
  async modelInfo(){if(lookupError)throw new Error('fixture lookup unavailable');return info;},
  async chat(options){
   calls.push({tools:options.tools,stream:options.stream});
   if(options.stream!==false){options.onToken?.('capability check complete');return 'capability check complete';}
   return JSON.stringify({summary:'fixture',decisions:[],facts:[],nextSteps:[]});
  }
 };
 const app=createApp({dataDir:path.join(folder,'Data'),pluginDir:path.join(project,'Plugins'),
  modelBackend:fake,enableUnderstandingLifecycle:false,enableAutomaticMemory:false});
 try{
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  const post=async(route,body)=>{
   const response=await fetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   return {status:response.status,text:await response.text()};
  };
  const groupResult=await post('/api/groups',{name:'Capability test'});
  const group=JSON.parse(groupResult.text).group;
  const sessionResult=await post('/api/groups/'+group.id+'/sessions',{model:'fixture:latest'});
  const session=JSON.parse(sessionResult.text).session;
  const response=await post('/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{content:'Check model tool capability',model:'fixture:latest',useTools:true});
  assert.equal(response.status,200,response.text);
  const startMatch=response.text.match(/event: start\ndata: ([^\n]+)/);
  assert.ok(startMatch,response.text);
  return {start:JSON.parse(startMatch[1]),calls};
 }finally{
  await new Promise(resolve=>app.server.close(resolve));
  await app.groupContinuity.close();
  await app.autoRollover.close();
  await app.memory.close();
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 }
}

test('Only explicit unsupported disables Model Tool Calling; unknown and lookup failure preserve tool schemas',async()=>{
 const unsupported=await runCase({info:{toolsAvailable:false}});
 assert.equal(unsupported.start.toolCallingCapability,'unsupported');
 assert.equal(unsupported.start.useTools,false);
 assert.ok(unsupported.calls.every(call=>!call.tools?.length));

 const unknown=await runCase({info:{toolsAvailable:null}});
 assert.equal(unknown.start.toolCallingCapability,'unknown');
 assert.equal(unknown.start.useTools,true);
 assert.ok(unknown.calls.some(call=>call.tools?.length>0));

 const failed=await runCase({lookupError:true});
 assert.equal(failed.start.toolCallingCapability,'unknown');
 assert.equal(failed.start.useTools,true);
 assert.match(failed.start.toolCallingReason,/lookup failed/i);
 assert.ok(failed.calls.some(call=>call.tools?.length>0));
});
