// Windows acceptance against the REAL bundled LocalComputer MCP adapter.
// All effects remain in a disposable synthetic project under this worktree's dist.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixture=path.join(root,'dist','real-managed-knowledge-'+crypto.randomUUID());
const project=path.join(fixture,'Synthetic Project');
fs.mkdirSync(project,{recursive:true});
fs.writeFileSync(path.join(project,'package.json'),JSON.stringify({
 name:'nori-evidence-qa',version:'1.0.0',private:true,
 scripts:{test:'node fixture-run.mjs'}
},null,2));
fs.writeFileSync(path.join(project,'fixture-run.mjs'),`
import fs from 'node:fs';
const f=new URL('./run-count.txt',import.meta.url);
const count=fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0;
fs.writeFileSync(f,String(count+1));
await new Promise(resolve=>setTimeout(resolve,350));
`);
const app=createApp({dataDir:path.join(fixture,'Data'),enableAutomaticMemory:false});
let group;
try{
 group=app.store.createGroup('Actual managed process isolated acceptance');
 const session=app.store.createSession(group.id,'Actual MCP','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);
 app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 const args={project_path:project,manager:'npm',script:'test'};
 const approval=await app.tools.prepare(group.id,'run_tests',args);
 assert.equal(approval.permission,'allow');
 const execution=await app.tools.execute(group.id,approval.ticketId,false);
 assert.equal(execution.success,true);
 assert.equal(execution.toolName,'run_tests');
 const data=JSON.parse(execution.result.content[0].text);
 assert.equal(data.started,true);
 assert.equal(data.operation,'test');
 assert.ok(data.session.session_id.startsWith('proc-'));
 assert.equal(app.workspaceKnowledge.observe(group.id,{
  sessionId:session.id,taskId:null,pluginId:'LocalComputer',execution,args
 }),true);
 assert.equal(app.processObserver.track(group.id,execution.actionId),true);
 const end=Date.now()+60000;
 let status;
 while(Date.now()<end){
  status=app.workspaceKnowledge.listProcesses(group.id)[0];
  if(status?.status!=='started')break;
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 assert.equal(status?.status,'passed','Test must be completed with an audited real MCP receipt');
 assert.equal(status.exitCode,0);
 assert.ok(status.source.startActionId&&status.source.endActionId);
 assert.equal(fs.readFileSync(path.join(project,'run-count.txt'),'utf8'),'1',
  'Observer must NEVER execute the actual test again');
 assert.equal(app.processObserver.pendingCount(),0);
 const audit=fs.readFileSync(path.join(fixture,'Data','SessionGroups',group.id,'Tools','audit.jsonl'),'utf8');
 const lines=audit.trim().split(/\r?\n/).map(JSON.parse);
 assert.equal(lines.filter(x=>x.toolName==='run_tests').length,1);
 assert.ok(lines.some(x=>x.toolName==='read_process_events'&&x.success===true));
 assert.ok(!audit.includes(project));
 console.log('REAL_MCP_AUTO_PROCESS_KNOWLEDGE_PASS '+JSON.stringify({
  testRuns:1,exitCode:0,processType:status.kind,readAudits:lines.filter(x=>x.toolName==='read_process_events').length,
  groupScoped:true,privateEvidence:true
 }));
}finally{
 app.processObserver.close();
 await app.tools.close();
 await app.autoRollover.close();await app.groupContinuity.close();await app.memory.close();
 app.workspaceKnowledge.close();
 fs.rmSync(fixture,{recursive:true,force:true,maxRetries:8,retryDelay:200});
}
