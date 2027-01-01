import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createRoleJournal} from '../src/core/role-journal.js';
import {createRoleCoordinator} from '../src/core/role-coordinator.js';
import {supervisorSchema,runtimeWorkView,guardRoleReply,validateSupervisorSummary} from '../src/core/role-supervision.js';
const fixture=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-supervisor-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return {dir,j:createRoleJournal(dir)}};
const wait=async f=>{for(let i=0;i<300;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,5))}throw Error('wait timeout')};
test('Supervisor schema constrains new work authority to exact current user IDs and guidance to active job',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'create file'});j.append({id:'a1',kind:'conversation',content:'I created the file'});
 const c=j.claimUnderstanding();const schema=supervisorSchema(c,j.view());
 assert.deepEqual(schema.properties.work.items.properties.sourceIds.items.enum,['u1']);
 j.commitUnderstanding(c,{summary:'task pending',work:[{sourceIds:['u1'],content:'create file'}]});const job=j.claimWork('r1');
 j.recordWorkProgress(job.id,'r1',{kind:'tool_result',toolName:'read_text_file',success:false,status:'blocked'});
 const d=j.claimUnderstanding(),s=supervisorSchema(d,j.view());assert.equal(s.properties.work.maxItems,0);
 assert.deepEqual(s.properties.directives.items.properties.jobId.enum,[job.id]);assert.ok(s.properties.directives.items.properties.evidenceIds.items.enum.includes(d.events[0].id));
});
test('Core status and conversation guard reject the observed premature completion, without hiding normal conversation',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'Create a file'});const c=j.claimUnderstanding();j.commitUnderstanding(c,{summary:'task pending',work:[{sourceIds:['u1'],content:'create file'}]});const job=j.claimWork('r1');
 const v=j.view();assert.equal(runtimeWorkView(v).jobs[0].status,'running');
 const hallucination='The file has been created with the exact text. The read-back verification confirms the content is correct.';
 assert.notEqual(guardRoleReply(hallucination,v,'Create a file'),hallucination);assert.match(guardRoleReply(hallucination,v,'Create a file'),/not yet verified/i);
 assert.equal(guardRoleReply('READY.',v,'Say READY'), 'READY.');
 assert.throws(()=>validateSupervisorSummary('The previous task has been completed. A file was created and verified.',v),/verified/i);
 assert.equal(validateSupervisorSummary('User requested a file; the Worker is running.',v),'User requested a file; the Worker is running.');
 j.recordWorkProgress(job.id,'r1',{kind:'tool_result',toolName:'write_file',success:true,status:'success',actionId:'write'});
 j.finishWork(job.id,'r1',{status:'completed',content:'done'});assert.equal(runtimeWorkView(j.view()).jobs[0].status,'completed');
});
test('journal persists grounded guidance and report once; invented IDs and stale ownership cannot dispatch',t=>{
 const {dir,j}=fixture(t);j.append({id:'u1',kind:'user',content:'create file'});let c=j.claimUnderstanding();j.commitUnderstanding(c,{summary:'task',work:[{sourceIds:['u1'],content:'create file'}]});const job=j.claimWork('r1');
 const e=j.recordWorkProgress(job.id,'r1',{kind:'tool_result',toolName:'write_file',success:false,status:'blocked'});
 c=j.claimUnderstanding();assert.throws(()=>j.commitUnderstanding(c,{summary:'task',work:[],directives:[{jobId:job.id,evidenceIds:['invented'],action:'guide',instruction:'try schema'}]}),/evidence/i);
 const next=j.commitUnderstanding(c,{summary:'task pending',work:[],directives:[{jobId:job.id,evidenceIds:[e.id],action:'guide',instruction:'read the live schema first'}],report:{text:'The Worker hit a blocked tool.',evidenceIds:[e.id]}});
 assert.equal(next.directives.length,1);assert.equal(next.lastSupervisorReport.text,'The Worker hit a blocked tool.');
 const d=j.claimDirective();assert.equal(d.requestId,'r1');assert.equal(j.claimDirective(),null);
 const reopened=createRoleJournal(dir);assert.equal(reopened.claimDirective(),null);assert.equal(reopened.view().directives[0].status,'dispatching');
 reopened.finishDirective(d.id,'delivered');assert.equal(reopened.view().directives[0].status,'delivered');
 assert.throws(()=>reopened.recordWorkProgress(job.id,'wrong',{kind:'tool_result',toolName:'x',success:true}),/claim/i);
});
test('Supervisor receives live Worker receipts and guides it while conversation stays independent',async t=>{
 const {j}=fixture(t);let release,workerProgress;const done=new Promise(r=>release=r),guided=[],reports=[],forwarded=[];
 const c=createRoleCoordinator({journal:j,models:()=>({conversation:'talk',understanding:'supervisor',working:'worker'}),converse:async()=> 'ready',shouldSteer:()=>false,
 understand:async x=>{const event=x.events.find(e=>e.kind==='work_progress');if(event)return {summary:'blocked, still working',work:[],directives:[{jobId:event.sourceId,evidenceIds:[event.id],action:'guide',instruction:'look up exact schema'}],report:{text:'Correcting the method',evidenceIds:[event.id]}};return {summary:'goal',work:x.events.some(e=>e.id==='u1')?[{sourceIds:['u1'],content:'create file'}]:[]}},
 work:async x=>{workerProgress=x.progress;return done},steer:async x=>{forwarded.push(x);return true},supervise:async x=>{guided.push(x);return true},supervisorReport:r=>reports.push(r)});
 await c.input({id:'u1',content:'create file'},'a1');await wait(()=>workerProgress);
 await c.input({id:'u2',content:'hello'},'a2');assert.equal(forwarded.length,0);
 workerProgress({kind:'tool_result',toolName:'write_file',success:false,status:'blocked'});
 await wait(()=>guided.length);assert.equal(guided[0].directive.instruction,'look up exact schema');assert.equal(guided[0].job.status,'running');assert.ok(reports.length);
 release({status:'completed',content:'worker done'});await c.idle();assert.equal(j.view().work.length,1);assert.equal(j.view().directives[0].status,'delivered');
});

test('Supervised Worker receives focused actionable schemas and can request the complete unchanged catalog in the same turn',async t=>{
 const {runAgentTurn}=await import('../src/core/agent.js');
 const captures=[];const backend={chat:async o=>{captures.push(o.tools.map(x=>x.function.name));if(captures.length===1)return {content:'',tool_calls:[{function:{name:'nori_load_tools',arguments:{}}}]};return {content:'done',tool_calls:[]};}};
 const registry={discover:()=>[]};
 const result=await runAgentTurn({modelBackend:backend,model:'fixture',messages:[{role:'user',content:'Inspect available tools'}],registry,groupId:'fixture',supervisedWorker:true});
 assert.equal(result.content,'done');assert.ok(captures[0].includes('nori_find_tools'));assert.ok(captures[0].includes('nori_use_tool'));assert.ok(captures[0].includes('nori_load_tools'));
 assert.ok(captures[1].length>captures[0].length);assert.ok(captures[1].includes('nori_search_chat_history'));assert.ok(captures[0].every(n=>captures[1].includes(n)));
});

test('HTTP Supervisor corrects invalid source and publishes evidence-bound report; Conversation cannot claim a file was created',async t=>{
 const {createApp}=await import('../src/server.js'),{listenFetchSafe}=await import('./helpers/fetch-safe-port.mjs');const crypto=await import('node:crypto');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-supervisor-http-')),target=path.join(dir,'fixture.txt');
 const handlerCalls=[],formats=[],workerSteps=[];
 const adapter={async listLocalComputerTools(){return [{name:'write_file',description:'Write exact text',inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']},metadata:{family:'filesystem',safety:'local-mutation'}},{name:'read_text_file',description:'Read exact text',inputSchema:{type:'object',properties:{path:{type:'string'}},required:['path']},metadata:{family:'filesystem',safety:'read-only'}}]},async invokeLocalComputer(name,args){handlerCalls.push(name);assert.equal(args.path,target);if(name==='write_file'){fs.writeFileSync(target,args.content);return {isError:false,content:[{type:'text',text:'verified fixture write'}]}}return {isError:false,content:[{type:'text',text:fs.readFileSync(target,'utf8')}]}}};
 const backend={base:'mock://supervision',models:async()=>['talk','supervisor','worker'].map(id=>({id,name:id})),async chat(o){
  const sys=o.messages[0]?.content??'';
  if(sys.includes('Nori Role Understanding')){
   const p=JSON.parse(o.messages[1].content);formats.push(p);
   const newUser=p.events.find(e=>e.kind==='user');
   if(newUser&&!p.working.length){const id=p.correction?newUser.id:'invented';return JSON.stringify({summary:'Task is waiting for Worker',work:[{sourceIds:[id],content:'Write exactly '+target}]});}
   const discovery=p.events.find(e=>e.kind==='work_progress'&&e.receipt?.kind==='discovery'&&e.receipt?.detail?.includes('write_file'));const active=p.working.find(j=>j.status==='running');if(discovery&&active)return JSON.stringify({summary:'Use the exact observed schema',work:[],directives:[{jobId:active.id,evidenceIds:[discovery.id],action:'guide',instruction:'Use the observed write_file schema and then verify with read_text_file.'},{jobId:active.id,evidenceIds:[discovery.id],action:'delegate',title:'Review A',instruction:'Review the plan only; do not write any files.'},{jobId:active.id,evidenceIds:[discovery.id],action:'delegate',title:'Review B',instruction:'Review the readback plan only; do not write any files.'}]});
   const receipt=p.events.find(e=>e.kind==='work_progress'&&e.receipt?.kind==='tool_result'&&e.receipt.success===true);
   if(receipt&&p.working.some(j=>j.status==='running'))return JSON.stringify({summary:'Tool receipt received; inspect current status',work:[],report:{text:'The write was observed by the Core.',evidenceIds:[receipt.id]}});
   return JSON.stringify({summary:'Status recorded',work:[]});
  }
  if(sys.includes('pre-action Understanding Analysis module')&&o.model==='supervisor'&&o.messages.some(m=>String(m.content).includes('Supervisor sub-task: Review')))return JSON.stringify({interpretation:'Review plan',goal:'Explain plan in text only',context:'No file action',uncertainty:'none',approach:'Return review text',continuation:false,answerFirst:true,workIntent:'discussion',evidenceRequired:false});
  if(sys.includes('pre-action Understanding Analysis module')&&o.model==='supervisor')return JSON.stringify({interpretation:'Create requested file',goal:'Create exact file',context:'User authorized one file',uncertainty:'Verify tools',approach:'Write exact content',continuation:false,answerFirst:false,workIntent:'new',evidenceRequired:true});
  if(sys.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'File action receipt recorded',nextSteps:[],userQuotes:[]});
  if(o.model==='talk')return 'The file has been created and verified.';
  if(o.model==='supervisor'&&!o.format)return o.returnMessage?{content:'Plan review only, no external effects.',tool_calls:[]}:'Plan review only, no external effects.';
  if(o.format)return JSON.stringify({summary:'fixture',nextSteps:[]});
  if(o.returnMessage){const n=o.messages.filter(m=>m.role==='tool').length;workerSteps.push(n);
    if(!handlerCalls.includes('write_file')){if(!workerSteps.slice(0,-1).length)return {content:'',tool_calls:[{function:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'write_file'}}}]};return {content:'',tool_calls:[{function:{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'write_file',arguments:{path:target,content:'fixture'}}}}]};}
    if(!handlerCalls.includes('read_text_file')){const found=o.messages.some(m=>m.role==='tool'&&String(m.content).includes('"name":"read_text_file"'));return {content:'',tool_calls:[{function:found?{name:'nori_use_tool',arguments:{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:target}}}:{name:'nori_find_tools',arguments:{pluginId:'LocalComputer',query:'read_text_file'}}}]};}
    await new Promise(r=>setTimeout(r,50));return {content:'File write recorded and read back.',tool_calls:[]};}
  return 'Worker';
 }};
 const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,toolAdapter:adapter,enableScopedSessions:true,enableAutomaticMemory:false});
 try{await listenFetchSafe(app.server);const g=app.store.createGroup('Supervisor HTTP');app.store.ensureRootSession(g.id);app.store.activateSessionExecution(g.id);const sid=app.store.getGroup(g.id).rootSessionId;app.store.updateSession(g.id,sid,{model:'talk'});
 app.store.setPluginAccess(g.id,'LocalComputer',true,0);app.store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 app.store.updateWorkspace(g.id,{expectedRevision:app.store.getWorkspace(g.id).revision,roleConfiguration:{mode:'split_all',conversation:'talk',understanding:'supervisor',working:'worker'}});
 app.ollama.update({expectedRevision:0,provider:'scheduler',scheduler:{mode:'provider_parallel',capacities:{ollama:3}}});
 const base='http://127.0.0.1:'+app.server.address().port+'/api';
 const response=await fetch(base+'/groups/'+g.id+'/sessions/'+sid+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:'Create the exact fixture file',requestId:crypto.randomUUID(),model:'talk'})});
 const wire=await response.text();assert.match(wire,/not yet verified/);assert.doesNotMatch(wire,/has been created and verified/);
 try{await wait(()=>app.store.roleJournal(g.id).view().work.some(j=>j.status==='completed'));}catch(error){console.log('DEBUG_SUPERVISOR_HTTP',JSON.stringify({view:app.store.roleJournal(g.id).view(),formats,handlerCalls,workerSteps,roles:await(await fetch(base+'/groups/'+g.id+'/roles')).json()}));throw error;}
 if(!fs.existsSync(target))console.log('GUIDE_DEBUG',JSON.stringify({view:app.store.roleJournal(g.id).view(),handlerCalls,workerSteps,formats}));assert.equal(fs.readFileSync(target,'utf8'),'fixture');assert.deepEqual(handlerCalls,['write_file','read_text_file']);
 assert.ok(formats.some(f=>f.correction?.includes('original user events')));assert.ok(formats.some(f=>f.events.some(e=>e.kind==='work_progress'&&e.authority==='core')));
 assert.equal(app.store.roleJournal(g.id).view().work.length,1);assert.ok(app.store.roleJournal(g.id).view().directives.some(d=>d.action==='guide'&&d.status==='delivered'));await wait(()=>app.store.roleJournal(g.id).view().directives.filter(d=>d.action==='delegate').length===2&&app.store.roleJournal(g.id).view().directives.filter(d=>d.action==='delegate').every(d=>d.status==='delivered'));assert.equal(app.store.listSessions(g.id).filter(s=>['Review A','Review B'].includes(s.title)).length,2);await wait(()=>new Set(formats.flatMap(f=>f.events.filter(e=>e.receipt?.kind==='child_terminal').map(e=>e.receipt.childSessionId))).size===2);
 const messages=app.store.messages(g.id,sid,30);assert.ok(messages.some(m=>m.coreReportSource==='supervisor'&&m.model==='supervisor'));
 }finally{if(app.server.listening)await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100});}
});

test('a rejected Supervisor draft gets one correction and waits for fresh runtime evidence before another attempt',async t=>{
 const {j}=fixture(t);let progress,release,invalid=0,good=0;const gate=new Promise(r=>release=r);
 const c=createRoleCoordinator({journal:j,repairUnderstanding:true,models:()=>({conversation:'talk',understanding:'sup',working:'worker'}),converse:async()=> 'ready',
 understand:async x=>{if(x.events.some(e=>e.id==='first'))return {summary:'task',work:[{sourceIds:['first'],content:'work'}]};
  if(x.events.some(e=>e.kind==='work_progress')){good++;return {summary:'runtime receipt considered',work:[]};}
  if(x.events.some(e=>e.id==='new')){invalid++;return {summary:'bad',work:[{sourceIds:['wrong'],content:'invalid'}]};}
  return {summary:'waiting',work:[]};},work:async x=>{progress=x.progress;return gate;}});
 await c.input({id:'first',content:'work'},'answer1');await wait(()=>progress);await c.input({id:'new',content:'hello'},'answer2');
 await wait(()=>c.status().understanding.state==='failed');assert.equal(invalid,2);const prior=j.view().through;
 await new Promise(r=>setTimeout(r,30));assert.equal(invalid,2);assert.equal(j.view().through,prior);
 progress({kind:'discovery',toolName:'discover_tools',status:'observed',detail:'live tools'});
 await wait(()=>good===1);await wait(()=>j.view().through>prior);release({status:'completed',content:'done'});await c.idle();assert.equal(j.view().work.length,1);
});

test('Supervisor cannot turn an explicitly conversational check into work or normalize duplicate source IDs',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'Create a file'});let c=j.claimUnderstanding();
 assert.throws(()=>j.commitUnderstanding(c,{summary:'task pending',work:[{sourceIds:['u1','u1'],content:'Create a file'}]}),/duplicate/i);
 j.commitUnderstanding(c,{summary:'task pending',work:[{sourceIds:['u1'],content:'Create a file'}]});const job=j.claimWork('r1');
 j.append({id:'u2',kind:'user',content:'Just a brief conversational check while the existing task continues: say READY. This is not a new task and must not change or stop the ongoing file task.'});
 c=j.claimUnderstanding();assert.equal(supervisorSchema(c,j.view()).properties.work.maxItems,0);
 assert.throws(()=>j.commitUnderstanding(c,{summary:'status only',work:[{sourceIds:['u2'],content:'say READY'}]}),/conversational|no new work/i);
 assert.throws(()=>j.commitUnderstanding(c,{summary:'status only',work:[],directives:[{jobId:job.id,evidenceIds:['u2'],action:'pause',instruction:'pause'}]}),/conversational|evidence/i);
 j.commitUnderstanding(c,{summary:'status only',work:[],report:{text:'Still working.',evidenceIds:['u2']}});assert.equal(j.view().work.length,1);assert.equal(j.view().work[0].status,'running');
});


test('an explicit no-new-work declaration in Thai does not grant new work authority',t=>{
 const {j}=fixture(t);j.append({id:'u1',kind:'user',content:'\u0e02\u0e49\u0e2d\u0e04\u0e27\u0e32\u0e21\u0e19\u0e35\u0e49\u0e44\u0e21\u0e48\u0e43\u0e0a\u0e48\u0e07\u0e32\u0e19\u0e43\u0e2b\u0e21\u0e48 \u0e41\u0e04\u0e48\u0e17\u0e31\u0e01\u0e17\u0e32\u0e22'});const c=j.claimUnderstanding();
 assert.equal(supervisorSchema(c,j.view()).properties.work.maxItems,0);
 assert.throws(()=>j.commitUnderstanding(c,{summary:'chat only',work:[{sourceIds:['u1'],content:'new work'}]}),/conversational/i);
});

