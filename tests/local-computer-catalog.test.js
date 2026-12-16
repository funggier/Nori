import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentTurn} from '../src/core/agent.js';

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
