import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';
import { createPluginRegistry, isPluginEnabled, mentionedSkillGuidance } from '../src/core/plugins.js';
import { runAgentTurn } from '../src/core/agent.js';
import { createStore } from '../src/core/storage.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pluginsDir=path.join(root,'Plugins');
const plugins=[
  ['ThinkingCNX',3],
  ['ThinkingAR',3],
  ['ThinkingEVO',5],
  ['ThinkingDesignForGrowth',1],
  ['ThinkingForEfficiency',1],
  ['MakePortableProgram',4],
  ['MakeModularProgram',8]
];
test('Seven imported Skill-only Plugins preserve original skill.md and all reference files',()=>{
  const registry=createPluginRegistry(pluginsDir);
  const all=registry.discover();
  for(const [name,n] of plugins){
    const plugin=all.find(p=>p.id===name);
    assert.ok(plugin, name+' must be discovered in Nori');
    assert.deepEqual(plugin.capabilities,{skill:true,tools:false});
    assert.equal(plugin.references.length,n,name+' reference count');
    const source=registry.readSkill(name);
    assert.ok(source.content.length>1000,name+' skill documentation available on demand');
    assert.match(source.content,new RegExp(name,'i'));
    for(const file of plugin.references){
      const ref=registry.readFile(name,file);
      assert.ok(ref&&ref.content.length>0,name+'/'+file+' must be copied');
    }
  }
  assert.equal(registry.readFile('MakePortableProgram','../../src/server.js'),null);
  assert.equal(registry.readFile('MakePortableProgram','references/not-existent.md'),null);
  assert.equal(registry.readFile('MakePortableProgram','skill.md'),null,'Only explicitly declared reference paths may be served');
});

test('Skill-only Plugin metadata, skill, reference API remain readable while group disabled',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-skills-api-'));
  const {server,store,tools}=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),pluginDir:pluginsDir,
    modelBackend:{base:'fake://local',async models(){return[];},async chat(){return 'ok'}}});
  try{
    await listenFetchSafe(server);
    const url='http://127.0.0.1:'+server.address().port;
    const group=store.createGroup('Skills');
    const all=await (await fetch(url+'/api/plugins')).json();
    assert.ok(all.plugins.some(p=>p.id==='MakeModularProgram'&&p.capabilities.skill&&!p.capabilities.tools));
    const skills=await (await fetch(url+'/api/plugins/MakePortableProgram/skill')).json();
    assert.match(skills.plugin.content,/Portable/i);
    const refs=await (await fetch(url+'/api/plugins/MakePortableProgram/files')).json();
    assert.equal(refs.files.length,4);
    const file=await (await fetch(url+'/api/plugins/MakePortableProgram/file?path='+encodeURIComponent('references/validation.md'))).json();
    assert.ok(file.content.length>200);
    const no=await fetch(url+'/api/plugins/MakePortableProgram/file?path='+encodeURIComponent('../src/server.js'));
    assert.equal(no.status,404);
    const deny=await fetch(url+'/api/groups/'+group.id+'/plugins/MakePortableProgram/enable',{
      method:'PUT',headers:{'content-type':'application/json'},
      body:JSON.stringify({enabled:false,expectedRevision:0})
    });
    assert.equal(deny.status,200);
    assert.equal(store.getPluginAccess(group.id).enabled.MakePortableProgram,false);
    assert.equal((await fetch(url+'/api/plugins/MakePortableProgram/skill')).status,200);
    assert.equal((await fetch(url+'/api/plugins/MakePortableProgram/files')).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));await tools.close();fs.rmSync(folder,{recursive:true,force:true})}
});

test('Agent uses Skill only after discovery and reads reference on demand, honors group disable',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-skill-loop-'));
  try{
    const store=createStore(dir),group=store.createGroup('Software');
    const registry=createPluginRegistry(pluginsDir);
    const calls=[
      {function:{name:'nori_find_plugins',arguments:{query:'portable'}}},
      {function:{name:'nori_read_skill',arguments:{pluginId:'MakePortableProgram'}}},
      {function:{name:'nori_read_plugin_file',arguments:{pluginId:'MakePortableProgram',path:'references/validation.md'}}}
    ];
    const observed=[];
    const backend={async chat({messages}) {
      const count=messages.filter(m=>m.role==='tool').length;
      const last=messages.filter(m=>m.role==='tool').at(-1);
      if(last)observed.push(JSON.parse(last.content));
      if(count<calls.length)return {role:'assistant',content:'',tool_calls:[calls[count]]};
      return {role:'assistant',content:'Reviewed actual portable validation reference.',tool_calls:[]};
    }};
    const check=()=>store.getPluginAccess(group.id).enabled.MakePortableProgram!==false;
    const first=await runAgentTurn({
      modelBackend:backend,model:'fake',messages:[{role:'user',content:'Make my program portable'}],
      registry,broker:{},groupId:group.id,isPluginEnabled:()=>check()
    });
    assert.match(first.content,/Reviewed/);
    assert.ok(observed[1].content.includes('Relocatable')||observed[1].content.includes('portable'));
    assert.equal(observed[2].path,'references/validation.md');
    observed.length=0;
    store.setPluginAccess(group.id,'MakePortableProgram',false,0);
    await runAgentTurn({
      modelBackend:backend,model:'fake',messages:[{role:'user',content:'Make my program portable'}],
      registry,broker:{},groupId:group.id,isPluginEnabled:()=>check()
    });
    assert.match(observed[0].plugins[0].name,/MakePortableProgram/);
    assert.match(observed[1].error,/disabled/i);
    assert.match(observed[2].error,/Discover and read/);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('Disabling a Skill during a Chat turn blocks a subsequent reference read',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-skill-disable-'));
  try{
    const store=createStore(dir),group=store.createGroup('Workspace');
    const registry=createPluginRegistry(pluginsDir);
    const pluginId='MakePortableProgram';
    const call=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
    let reference;
    const backend={async chat({messages}){
      const results=messages.filter(message=>message.role==='tool').map(message=>JSON.parse(message.content));
      if(!results.length)return call('nori_find_plugins',{query:pluginId});
      if(results.length===1)return call('nori_read_skill',{pluginId});
      if(results.length===2){
        assert.ok(results[1].content,'the initial Skill read succeeded while enabled');
        store.setPluginAccess(group.id,pluginId,false,0);
        return call('nori_read_plugin_file',{pluginId,path:'references/validation.md'});
      }
      reference=results[2];
      return {content:'Finished',tool_calls:[]};
    }};
    await runAgentTurn({modelBackend:backend,model:'fake',messages:[{role:'user',content:'Use the installed Skill'}],
      registry,broker:{},groupId:group.id,isPluginEnabled:p=>isPluginEnabled(p,store.getPluginAccess(group.id))});
    assert.match(reference?.error??'',/disabled/i);
    assert.equal(reference.content,undefined);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('Thinking Skill aliases resolve exact canonical IDs and respect group settings',()=>{
  const registry=createPluginRegistry(pluginsDir);
  const names={CNX:'ThinkingCNX',AR:'ThinkingAR',EVO:'ThinkingEVO',DFG:'ThinkingDesignForGrowth',FE:'ThinkingForEfficiency',TFE:'ThinkingForEfficiency',ThinkingFE:'ThinkingForEfficiency'};
  for(const [alias,id] of Object.entries(names)){
    assert.deepEqual(registry.discover(alias.toLowerCase()).map(p=>p.id),[id]);
    assert.deepEqual(registry.discover(id).map(p=>p.id),[id]);
    assert.ok(registry.readSkill(id).aliases.includes(alias));
  }
  const access={enabled:{ThinkingDesignForGrowth:false}};
  const prompt=mentionedSkillGuidance(registry,access,['@CNX @AR @EVO @DFG @ThinkingDesignForGrowth']);
  assert.match(prompt,/Skills disabled in this SessionGroup: @ThinkingDesignForGrowth/);
  assert.ok(!prompt.includes('Referenced Skill @ThinkingDesignForGrowth'));
  assert.equal(mentionedSkillGuidance(registry,{enabled:{}},['name@DFG.com']), '');
  const fe=registry.readSkill('ThinkingForEfficiency');
  assert.deepEqual(fe.permissions,[]);
  assert.equal(mentionedSkillGuidance(registry,{enabled:{}},['@FE @TFE @ThinkingFE @ThinkingForEfficiency']).split('Referenced Skill @ThinkingForEfficiency').length,2);
  assert.match(mentionedSkillGuidance(registry,{enabled:{ThinkingForEfficiency:false}},['@ThinkingFE']),/Skills disabled in this SessionGroup: @ThinkingForEfficiency/);
  const dfg=registry.readSkill('ThinkingDesignForGrowth');
  assert.equal(isPluginEnabled(dfg,{enabled:{}}),true);
  assert.deepEqual(dfg.permissions,[]);
  assert.ok(registry.readFile(dfg.id,'references/examples.md')?.content.length>100);
});
