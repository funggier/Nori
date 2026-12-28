import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/core/storage.js';
import {createToolBroker} from '../src/core/plugin-tools.js';
import {synthesizeContextHandoff} from '../src/core/understanding/context-handoff.js';

test('Workspace map persists scoped successful file facts without file bodies; complete listings and deletes update observations',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-map-')); t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const data=path.join(folder,'Data'),pluginDir=path.join(folder,'Plugins'),project=path.join(folder,'project');
 fs.mkdirSync(path.join(pluginDir,'LocalComputer'),{recursive:true});fs.writeFileSync(path.join(pluginDir,'LocalComputer','plugin.json'),'{}');
 const store=createStore(data), a=store.createGroup('A'),b=store.createGroup('B');
 for(const g of [a,b])store.setPluginAccess(g.id,'LocalComputer',true,0);
 const names=['write_file','create_directory','list_directory','delete_path','move_file','read_text_file'];
 let entries=[{name:'index.html',kind:'file'},{name:'css',kind:'directory'}],complete=true;
 const adapter={async listLocalComputerTools(){return names.map(name=>({name,description:name,inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'},source:{type:'string'},destination:{type:'string'}}},metadata:{family:'filesystem',safety:['list_directory','read_text_file'].includes(name)?'local-read':'local-mutation'}}));},async invokeLocalComputer(name,args){
 if(args.path?.endsWith('denied.txt'))return {isError:true,content:[{type:'text',text:'denied'}]};
 if(name==='list_directory')return {content:[{type:'text',text:'list'}],structuredContent:{contract:'nori.directory-list.v1',path:args.path,entries,total:entries.length+(complete?0:1),complete}};
 if(name==='write_file')return {content:[{type:'text',text:'Successfully wrote '+args.content.length+' characters to '+args.path}]};
 if(name==='create_directory')return {content:[{type:'text',text:'Directory ready: '+args.path}]};
 if(name==='delete_path')return {content:[{type:'text',text:JSON.stringify({path:args.path,removed:true,type:'file'})}]};
 if(name==='move_file')return {content:[{type:'text',text:'Moved '+args.source+' -> '+args.destination}]};
 return {content:[{type:'text',text:'PRIVATE_BODY_NOT_IN_MAP'}]};
 }};
 let broker=createToolBroker({store,pluginDir,adapter});
 const call=async(name,args)=>{const t=await broker.prepare(a.id,name,args);return broker.execute(a.id,t.ticketId,true)};
 const index=path.join(project,'index.html'),style=path.join(project,'css','styles.css'),moved=path.join(project,'css','theme.css');
 await call('create_directory',{path:project});
 const w=await call('write_file',{path:index,content:'PRIVATE_BODY_NOT_IN_MAP'});
 await call('write_file',{path:style,content:'styles'});
 await call('write_file',{path:path.join(project,'denied.txt'),content:'do not track'});
 await call('list_directory',{path:project});
 const map=broker.readWorkspaceMap(a.id,{root:project,limit:20});
 assert(map.entries.some(e=>e.path===index&&e.kind==='file'&&e.lastMutation?.receiptId===w.actionId));
 assert(map.entries.some(e=>e.path===style&&e.kind==='file'));
 assert(!JSON.stringify(map).includes('PRIVATE_BODY_NOT_IN_MAP'));
 assert(!map.entries.some(e=>e.path.endsWith('denied.txt')));
 assert.equal(broker.readWorkspaceMap(b.id,{}).entries.length,0);
 broker=createToolBroker({store:createStore(data),pluginDir,adapter});
 assert(broker.readWorkspaceMap(a.id,{root:project,limit:20}).entries.some(e=>e.path===style));
 await call('move_file',{source:style,destination:moved});
 await call('delete_path',{path:moved});
 let after=broker.readWorkspaceMap(a.id,{root:project,limit:20});
 assert(after.entries.some(e=>e.path===style&&e.status==='absent'));
 assert(after.entries.some(e=>e.path===moved&&e.status==='absent'));
 entries=[{name:'css',kind:'directory'}];complete=false;
 await call('list_directory',{path:project});
 assert(broker.readWorkspaceMap(a.id,{root:project,limit:20}).entries.some(e=>e.path===index&&e.status==='observed'));
 complete=true;await call('list_directory',{path:project});
 assert(broker.readWorkspaceMap(a.id,{root:project,limit:20}).entries.some(e=>e.path===index&&e.status==='absent'));
 assert.equal(broker.readWorkspaceMap(a.id,{root:project,limit:1}).entries.length,1);
 const rev=store.getPluginAccess(a.id).revision;store.setPluginAccess(a.id,'LocalComputer',false,rev);
 assert.throws(()=>broker.readWorkspaceMap(a.id,{}),e=>e.status===403);
});

test('Semantic handoff sees bounded verified workspace facts (not only opaque receipt IDs)',async()=>{
 let input;
 const workspaceMap={entries:[{path:'project/index.html',kind:'file',status:'observed',receiptId:'receipt-1'}],total:1,more:false};
 const result=await synthesizeContextHandoff({chat:async args=>{input=JSON.parse(args.messages[1].content);return JSON.stringify({progress:'index exists',nextStep:'write missing lesson',uncertainties:'none'})},model:'mock',sessionId:'session',record:{analysis:{goal:'website'}},outcomes:[],recentResults:[],transcript:[],baseMessages:[{role:'user',content:'make website'}],roundsCompleted:10,workspaceMap});
 assert.deepEqual(input.workspaceMap,workspaceMap);
 assert.equal(result.nextStep,'write missing lesson');
});

test('Actual Windows LocalComputer directory observation is available to the model through the scoped map tool',async t=>{
 if(process.platform!=='win32'){t.skip('Windows LocalComputer runtime');return;}
 const {createPluginRegistry}=await import('../src/core/plugins.js');
 const {runAgentTurn}=await import('../src/core/agent.js');
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-live-map-')), project=path.join(folder,'project');
 const store=createStore(path.join(folder,'Data')),g=store.createGroup('Workspace map actual runtime');
 store.setPluginAccess(g.id,'LocalComputer',true,0);store.setPluginPermission(g.id,'LocalComputer','allow',1,true);
 const pluginDir=path.resolve('Plugins'),broker=createToolBroker({store,pluginDir,unifiedPermission:true});
 try{
  fs.mkdirSync(path.join(project,'chapter'),{recursive:true});
  fs.writeFileSync(path.join(project,'chapter','lesson.txt'),'PRIVATE_FIXTURE_CONTENT');
  fs.writeFileSync(path.join(project,'index.html'),'fixture');
  const ticket=await broker.prepare(g.id,'list_directory',{path:project});
  assert.equal((await broker.execute(g.id,ticket.ticketId,true)).success,true);
  const map=broker.readWorkspaceMap(g.id,{root:project,limit:20});
  assert(map.entries.some(e=>e.path===path.join(project,'chapter')&&e.kind==='directory'));
  assert(map.entries.some(e=>e.path===path.join(project,'index.html')&&e.kind==='file'));
  let rounds=0;
  const modelBackend={chat:async({messages,tools})=>{
   rounds++;const received=messages.filter(m=>m.role==='tool');
   if(!received.length){assert(tools.some(t=>t.function.name==='nori_read_workspace_map'));return {content:'',tool_calls:[{function:{name:'nori_read_workspace_map',arguments:{root:project,limit:20}}}]};}
   const view=JSON.parse(received.at(-1).content);assert(view.entries.some(e=>e.path===path.join(project,'chapter')));assert(!JSON.stringify(view).includes('PRIVATE_FIXTURE_CONTENT'));
   return {content:'Workspace map inspected',tool_calls:[]};
  }};
  const turn=await runAgentTurn({modelBackend,model:'fixture',messages:[{role:'user',content:'What workspace folders are known?'}],registry:createPluginRegistry(pluginDir),broker,groupId:g.id,isPluginEnabled:()=>true});
  assert.equal(rounds,2);assert.match(turn.content,/Workspace map inspected/);
 }finally{await broker.close();fs.rmSync(folder,{recursive:true,force:true});}
});
