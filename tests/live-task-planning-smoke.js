import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-plan-real-'));
const model=process.argv[2]||'qwen3.5:4b';
const app=createApp({dataDir:path.join(dir,'Data')});
await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+app.server.address().port;
async function api(url,data){
 const res=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const body=await res.json();
 if(!res.ok)throw new Error('Plan API '+res.status+': '+JSON.stringify(body));
 return body;
}
try{
 const group=app.store.createGroup('Real AI Task Planner');
 const task=app.durable.create(group.id,{goal:'Create a small portable local text-file organizer with tests and a Thai user guide',
   steps:[{title:'Confirm scope and folder structure',status:'verified'}]});
 const url='/api/groups/'+group.id+'/tasks/'+task.id;
 const {proposal}=await api(url+'/plan-preview',{expectedRevision:0,model});
 const unchanged=app.durable.get(group.id,task.id);
 if(unchanged.revision!==0||unchanged.steps.length!==1||unchanged.actions.length)
   throw new Error('AI preview unexpectedly mutated Task');
 const accepted=await api(url+'/plan-apply',{
   token:proposal.token,expectedRevision:proposal.expectedRevision,
   steps:proposal.steps,confirmed:true
 });
 const final=accepted.task;
 const ok=final.revision===1&&final.steps[0].status==='verified'&&
   final.steps.length>1&&final.steps.slice(1).every(x=>x.status==='pending')&&final.actions.length===0;
 console.log('REAL_AI_TASK_PLAN '+JSON.stringify({ok,model,stepsProposed:proposal.steps.length,
   stepsAccepted:final.lastPlanning?.addedSteps,verifiedPreserved:final.steps[0].status,
   sample:proposal.steps.slice(0,6),actions:final.actions.length}));
 if(!ok)process.exitCode=2;
}finally{
 await new Promise(resolve=>app.server.close(resolve));
 await app.tools.close();await app.creativeTools.close();await app.webTools.close();await app.memory.close();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
