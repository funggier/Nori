
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('Interrupted website resumes from real existing CSS, parks uncheckable past write, and verifies actual new file without replay',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-resume-web-')),project=path.join(root,'web');
 fs.mkdirSync(project);const css=path.join(project,'styles.css'),js=path.join(project,'main.js');
 const original='body { color: white; background: #111; }',wanted='document.body.dataset.ready = "yes";';
 fs.writeFileSync(css,original);fs.writeFileSync(path.join(project,'index.html'),'<link rel="stylesheet" href="styles.css"><script defer src="main.js"></script>');
 let id,group,stage=0,writes=0,readbacks=0,checked=false,initialInspection=false,analysisRequest=false;
 const tool=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
 const backend={base:'mock://resume',models:async()=>[{id:'mock',name:'Mock'}],activeContextWindow:async()=>214016,async chat(options){
  const system=options.messages[0].content;
  assert.match(system,/Current Nori runtime environment/);
  if(system.includes('pre-action Understanding Analysis module')){
   const context=JSON.parse(options.messages[1].content);analysisRequest=context.recentUserRequests.some(v=>v.includes('keep CSS'));
   return JSON.stringify({interpretation:'Continue actual site',goal:'Preserve CSS and finish JS',context:'Existing files',uncertainty:'Past write unknown',approach:'Inspect first',continuation:true,evidenceRequired:true});
  }
  if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'CSS preserved and JS checked',nextSteps:[],userQuotes:[]});
  if(options.format)return '{}';
  assert.ok(options.tools.some(t=>t.function.name==='nori_resume_inspected_project'));
  const last=options.messages.findLast(m=>m.role==='tool');const result=last?JSON.parse(last.content):null;
  stage++;
  if(stage===1)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'write_file'});
  if(stage===2)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:css,content:'erase existing CSS'}});
  if(stage===3){assert.match(result.error,/inspect current project files/i);return tool('nori_find_tools',{pluginId:'LocalComputer',query:'list_directory'});}
  if(stage===4)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'list_directory',arguments:{path:project}});
  if(stage===5){initialInspection=true;return tool('nori_resume_inspected_project',{effectId:id,receiptId:result.actionId,reason:'Current project has original CSS and no JS. Preserve existing CSS.'});}
  if(stage===6){assert.equal(result.status,'superseded_unverified');return tool('nori_use_tool',{pluginId:'LocalComputer',name:'write_file',arguments:{path:js,content:wanted}});}
  if(stage===7){assert.equal(result.automaticReadback.matched.length,1);return {content:'Done',tool_calls:[]};}
  if(stage===8){assert.match(system,/Completion check/);checked=true;return tool('nori_find_tools',{pluginId:'LocalComputer',query:'read_text_file'});}
  if(stage===9)return tool('nori_use_tool',{pluginId:'LocalComputer',name:'read_text_file',arguments:{path:js}});
  return {content:'Verified existing CSS and JS',tool_calls:[]};
 }};
 const report=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
 const adapter={async listLocalComputerTools(){return ['write_file','list_directory','file_hash','read_text_file'].map(name=>({name,description:name,inputSchema:{type:'object'},metadata:{family:'filesystem',safety:name==='write_file'?'local-mutation':'read-only'}}));},
  async invokeLocalComputer(name,args){
   if(name==='write_file'){writes++;assert.equal(args.path,js);fs.writeFileSync(js,args.content);return {isError:true,content:[{type:'text',text:'Lost tool result after write'}]};}
   if(name==='file_hash'){readbacks++;return report({algorithm:'sha256',path:args.path,digest:crypto.createHash('sha256').update(fs.readFileSync(args.path)).digest('hex'),stability:{stable_observed:true,path_identity_stable:true}});}
   if(name==='list_directory')return report({files:fs.readdirSync(project)});
   if(name==='read_text_file')return {content:[{type:'text',text:fs.readFileSync(args.path,'utf8')}]};
   throw Error('unexpected tool');
  }};
 const app=createApp({dataDir:path.join(root,'Data'),modelBackend:backend,toolAdapter:adapter,enableAutomaticMemory:false});
 t.after(async()=>{if(app.server.listening)await new Promise(done=>app.server.close(done));for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();fs.rmSync(root,{recursive:true,force:true});});
 group=app.store.createGroup('Website');const session=app.store.createSession(group.id,'Tutorial','mock');
 app.store.setPluginAccess(group.id,'LocalComputer',true,0);app.store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
 app.store.addMessage(group.id,session.id,'user','Finish tutorial and keep CSS that already works.');
 app.store.addMessage(group.id,session.id,'assistant','Planned: CSS and JS finished',{status:'milestone'});
 const life=await app.memory.lifecycle(group.id);life.begin({turnId:'earlier',sessionId:session.id,baseRevision:0});life.update('earlier',{phase:'acting',analysis:{interpretation:'Start website',goal:'Tutorial',approach:'Create files',continuation:false}});
 id=life.beforeEffect('earlier',{pluginId:'LocalComputer',toolName:'write_file',args:{path:'main.js',content:'previous'},risk:'local-mutation'}).id;
 life.effectState('earlier',id,'dispatching');life.effectState('earlier',id,'uncertain');life.update('earlier',{phase:'interrupted'});
 await listenFetchSafe(app.server);
 const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),content:'ทำต่อ',model:'mock',useTools:true})});
 const output=await response.text();assert.equal(response.status,200);assert.match(output,/event: done/);assert.equal(initialInspection,true);assert.equal(checked,true);assert.equal(analysisRequest,true);
 assert.equal(writes,1);assert.equal(readbacks,1);assert.equal(fs.readFileSync(css,'utf8'),original);assert.equal(fs.readFileSync(js,'utf8'),wanted);
 const effects=life.effects();assert.equal(effects.unresolved.length,0);assert.equal(effects.dismissed[0].status,'superseded_unverified');
 assert.equal(effects.recent.find(e=>e.id!==id).status,'succeeded');
});
