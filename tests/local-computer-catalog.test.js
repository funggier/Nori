import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';
import {requestedExactFilePath,requestsExactFileText} from '../src/core/chat-steering.js';

const plugin={id:'LocalComputer',capabilities:{skill:true,tools:true}};
const catalog=Array.from({length:160},(_,i)=>({
  name:i===159?'mouse_drag':`inspect_fixture_${i}`,
  description:i===159?'Drag between two Windows desktop points.':'Inspect the named fixture and return its current status for verification.',
  inputSchema:{type:'object',properties:{x:{type:'integer'}},required:['x']},
  metadata:{family:i===159?'desktop-input':'system',safety:i===159?'desktop-input':'read-only'},
}));
const registry={discover:()=>[plugin],readSkill:()=>({...plugin,content:'# LocalComputer'})};
const tool=(name,args)=>({role:'assistant',content:'',tool_calls:[{function:{name,arguments:args}}]});
const done={role:'assistant',content:'Finished',tool_calls:[]};

test('LocalComputer first search exposes the full live catalog and targeted schema without reading skill.md',async()=>{
  const calls=[];
  const broker={
    tools:async(_group,query)=>query?catalog.filter(item=>item.name===query):catalog,
    prepare:async(_group,name,args)=>({toolName:name,arguments:args,ticketId:'ticket',risk:'desktop-input'}),
    execute:async()=>{calls.push('execute');return {success:true,toolName:'mouse_drag',actionId:'id',result:{}};},
  };
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool');
    if(!results.length)return tool('nori_find_tools',{pluginId:'LocalComputer',query:'mouse_drag'});
    if(results.length===1){
      const first=JSON.parse(results[0].content);
      assert.equal(first.localCatalog.total,160);
      assert.equal(Object.values(first.localCatalog.groups).flat().length,160);
      assert.match(first.localCatalog.groups['desktop-input'][0],/^mouse_drag.*Drag/);
      assert.ok(JSON.stringify(first.localCatalog).length<6000,'complete names and selected schema must not inject the full descriptions');
      assert.ok(first.localCatalog.groups.system.includes('inspect_fixture_0'),'unselected tools remain discoverable by exact name');
      assert.equal(first.localCatalog.availability.status,'permission_checked_at_execution');
      assert.deepEqual(first.tools[0].inputSchema.required,['x']);
      return tool('nori_use_tool',{pluginId:'LocalComputer',name:'mouse_drag',arguments:{x:0}});
    }
    return done;
  }};
  const result=await runAgentTurn({modelBackend,registry,broker,groupId:'fixture',messages:[]});
  assert.equal(result.content,'Finished');
  assert.deepEqual(calls,['execute']);
});

test('LocalComputer catalog errors stay in the agent loop and a disabled group cannot execute',async()=>{
  let calls=0;
  const broker={tools:async()=>{
    if(++calls===1)throw Object.assign(new Error('Connector timed out'),{blocker:{kind:'timeout'}});
    return catalog;
  },prepare:()=>{assert.fail('Disabled tool reached approval');}};
  const modelBackend={chat:async({messages})=>{
    const results=messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
    if(!results.length)return tool('nori_find_tools',{query:''});
    if(results.length===1){assert.equal(results[0].blocker.kind,'timeout');return tool('nori_find_tools',{query:''});}
    if(results.length===2){assert.equal(results[1].localCatalog.total,160);return tool('nori_use_tool',{name:'mouse_drag',arguments:{x:0}});}
    assert.match(results[2].error,/disabled/);
    return done;
  }};
  const result=await runAgentTurn({modelBackend,registry,broker,groupId:'fixture',messages:[],isPluginEnabled:()=>false});
  assert.equal(result.content,'Finished');
});

test('Other executable plugin catalogs also support direct search and authorized execution',async()=>{
  for(const [id,key] of Object.entries({CreativeApps:'creativeBroker',WebAccess:'webBroker',SearXNG:'searxngBroker',EpiWeave:'epiweaveBroker'})){
    let dispatched=0;
    const entry={...plugin,id};
    const broker={tools:async()=>[catalog[0]],
      prepare:async()=>({toolName:catalog[0].name,ticketId:'ticket',requiresConfirmation:true,risk:'read-only'}),
      execute:async(_group,_id,confirmed)=>{
        assert.equal(confirmed,true);dispatched++;
        return {success:true,toolName:catalog[0].name,actionId:'id',result:{}};
      }};
    const modelBackend={chat:async({messages})=>{
      const results=messages.filter(m=>m.role==='tool');
      if(!results.length)return tool('nori_find_tools',{pluginId:id,query:catalog[0].name});
      if(results.length===1){
        const found=JSON.parse(results[0].content);
        assert.equal(found.pluginId,id);
        assert.equal(found.tools[0].name,catalog[0].name);
        return tool('nori_use_tool',{pluginId:id,name:catalog[0].name,arguments:{x:0}});
      }
      return done;
    }};
    await runAgentTurn({modelBackend,registry:{discover:()=>[entry],readSkill:()=>({...entry,content:'Optional guidance'})},
      [key]:broker,groupId:'fixture',messages:[],requestApproval:async()=>true});
    assert.equal(dispatched,1,id);
  }
});

test('A LocalComputer text read preserves the file text separately from the broker wrapper',async()=>{
 const exact='บรรทัดแรก\nORCHID-7426\n';
 const entry={...catalog[0],name:'read_text_file'};
 const broker={tools:async()=>[entry],
   prepare:async()=>({toolName:entry.name,ticketId:'ticket',risk:'read-only'}),
   execute:async()=>({success:true,toolName:entry.name,actionId:'observed',
    result:{content:[{type:'text',text:exact}]}})
 };
 const modelBackend={chat:async({messages})=>{
   const results=messages.filter(message=>message.role==='tool');
   if(!results.length)return tool('nori_find_tools',{pluginId:'LocalComputer',query:entry.name});
   if(results.length===1)return tool('nori_use_tool',{pluginId:'LocalComputer',name:entry.name,arguments:{path:'fixture.txt'}});
   const receipt=JSON.parse(results.at(-1).content);
   assert.equal(receipt.output,exact);
   assert.equal(receipt.outputFormat,'file_text');
   assert.equal(receipt.outputTruncated,undefined);
   assert.equal(receipt.actionId,'observed');
   return done;
 }};
 const result=await runAgentTurn({modelBackend,registry,broker,groupId:'fixture',messages:[]});
 assert.equal(result.content,'Finished');
});

test('An answer-first request for exact text from one named file delivers the read result without another draft',async()=>{
 const exact='ORCHID-7426',filename='T:\\fixture.txt';
 const item={...catalog[0],name:'read_text_file'};
 const broker={tools:async()=>[item],prepare:async(_group,name,args)=>{
   assert.equal(name,item.name);
   assert.deepEqual(args,{path:filename});
   return {toolName:name,ticketId:'read',risk:'read-only',requiresConfirmation:true};
 },execute:async(_group,_ticket,confirmed)=>{
   assert.equal(confirmed,true);
   return {success:true,toolName:item.name,actionId:'observed',result:{content:[{type:'text',text:exact}]}};
 }};
 const published=[];
 let calls=0,observations=0,approvals=0;
 const modelBackend={chat:async options=>{
   assert.equal(++calls,1);
    assert.ok(options.tools.some(item=>item.function.name==='nori_find_tools'),'Answer-first retains tool visibility');
   return {content:'I will check the named fixture.',tool_calls:[]};
 }};
 const result=await runAgentTurn({modelBackend,registry,broker,groupId:'fixture',prepareAnswerFirst:async()=>true,
  messages:[{role:'system',content:'Follow the request.'},{role:'user',content:'First reply, then read '+filename+' and tell me its exact contents. Only read this one file.'}],
  publishResponse:answer=>{published.push(answer);return {id:'first'};},onLearningOutcome:()=>observations++,
  requestApproval:async()=>{approvals++;return true;}
 });
 assert.equal(result.content,exact);
 assert.equal(result.trace[0].actionId,'observed');
 assert.deepEqual(published,['I will check the named fixture.']);
 assert.equal(calls,1);
 assert.equal(approvals,1);
 assert.equal(observations,1);
});

test('Direct file delivery requires the exact authorized filename and a literal single-file request',()=>{
 const filename='T:\\A Project\\fixture.txt';
 const thai='ขอคำตอบก่อน จากนั้นอ่านไฟล์ '+filename+' จริง แล้วส่งเนื้อหาในคำตอบสุดท้ายครับ อ่านไฟล์นี้ไฟล์เดียว';
 assert.equal(requestsExactFileText(thai,filename),true);
 assert.equal(requestedExactFilePath(thai),filename);
 assert.equal(requestedExactFilePath('First provide what you know. Then actually read the fixture file '+filename+' and tell me its exact contents. Only read this one file.'),filename);
 assert.equal(requestsExactFileText('Read '+filename+'.bak and tell me its exact contents. Only read this one file.',filename),false);
 assert.equal(requestsExactFileText('Read '+filename+' and summarize its contents. Only read this one file.',filename),false);
 assert.equal(requestsExactFileText('Read '+filename+' and tell me its exact contents, then review two other files.',filename),false);
});
