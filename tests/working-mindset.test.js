import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {createPluginRegistry} from '../src/core/plugins.js';

const pluginsDir=fileURLToPath(new URL('../Plugins/',import.meta.url));

test('WorkingMindset is the default Chat style and can be turned off per SessionGroup',async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-working-mindset-'));
  const registry=createPluginRegistry(pluginsDir);
  const source=registry.readSkill('WorkingMindset');
  assert.deepEqual(source.capabilities,{skill:true,tools:false});
  assert.deepEqual(source.permissions,[]);
  const guidance=source.content.trim();
  assert.ok(guidance.length<=3500,'Chat reads the complete default guidance');
  assert.match(guidance,/Match the mood, not just the topic/);
  assert.match(guidance,/do not turn them into analysis, advice, lessons, or a task/);
  for(const step of ['Goal','Understanding','Knowledge','Self','Capability','Confidence','Plan','Action','Reflection'])assert.ok(guidance.includes(step+' — '),step+' must be in the default guidance');
  assert.match(guidance,/Use this workflow when useful/);
  assert.match(guidance,/combine, revisit, or skip steps as appropriate/);
  assert.match(guidance,/distinguish facts from assumptions or estimates/);
  assert.match(guidance,/do not invent missing information/);
  assert.ok(registry.readFile(source.id,'references/collaboration.md')?.content);

  const calls=[];
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),pluginDir:pluginsDir,
    enableAutomaticMemory:false,modelBackend:{
      base:'mock://working-mindset',
      async models(){return [{id:'mock',name:'Mock'}];},
      async chat({messages,tools,onToken,format}){
        if(format)return JSON.stringify({summary:'',nextSteps:[]});
        const userMessage=messages.findLast(message=>message.role==='user');
        const skillId=userMessage?.content.match(/^Use (ThinkingCNX|ThinkingAR|ThinkingEVO|ThinkingDesignForGrowth|ThinkingForEfficiency)\.$/)?.[1];
        const results=messages.filter(message=>message.role==='tool').map(message=>JSON.parse(message.content));
        calls.push({prompt:messages[0].content,tools,results});
        if(tools?.length){
          if(skillId&&!results.length)return {content:'',tool_calls:[
            {function:{name:'nori_find_plugins',arguments:{query:skillId}}}
          ]};
          if(skillId&&results.length===1)return {content:'',tool_calls:[
            {function:{name:'nori_read_skill',arguments:{pluginId:skillId}}}
          ]};
          return {content:'Here is another way to look at it.',tool_calls:[]};
        }
        const content='Here is another way to look at it.';
        onToken?.(content);
        return content;
      }
    }
  });
  t.after(async()=>{
    if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
    for(const key of ['groupContinuity','autoRollover','autoMemory','epiweaveBroker','memory','tools','creativeTools','webTools']){
      await app[key].close?.();
    }
    fs.rmSync(folder,{recursive:true,force:true});
  });
  await listenFetchSafe(app.server);
  const base='http://127.0.0.1:'+app.server.address().port;
  const group=app.store.createGroup('Conversation');
  const otherGroup=app.store.createGroup('Other conversation');
  async function chat(target,content,useTools=false,session=app.store.createSession(target.id,'Fresh Session',{model:'mock'})){
    const response=await fetch(base+'/api/groups/'+target.id+'/sessions/'+session.id+'/chat',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({content,model:'mock',useTools})
    });
    assert.equal(response.status,200);
    assert.match(await response.text(),/event: done/);
    assert.equal(app.durable.list(target.id).length,0);
    return calls.at(-1);
  }
  const beforeDirect=calls.length;
  const direct=await chat(group,'What if an AI could learn from its previous work?');
  assert.equal(calls.length,beforeDirect+1,'WorkingMindset must not add a model call');
  assert.ok(direct.prompt.includes(guidance));
  assert.ok(!direct.tools?.length);
  const agent=await chat(group,'What if the model kept the reasoning rules from experience?',true);
  assert.ok(agent.prompt.includes(guidance));
  assert.ok(agent.tools.some(tool=>tool.function.name==='nori_read_skill'));
  assert.deepEqual(agent.results,[]);

  for(const skillId of ['ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency']){
    const result=await chat(group,'Use '+skillId+'.',true);
    assert.ok(result.prompt.includes(guidance));
    assert.ok(result.results[0].plugins.some(plugin=>plugin.id===skillId&&plugin.enabled));
    assert.equal(result.results[1].content,registry.readSkill(skillId).content);
  }

  async function setEnabled(enabled,expectedRevision){
    const response=await fetch(base+'/api/groups/'+group.id+'/plugins/WorkingMindset/enable',{
      method:'PUT',headers:{'content-type':'application/json'},
      body:JSON.stringify({enabled,expectedRevision})
    });
    assert.equal(response.status,200);
  }
  const session=app.store.createSession(group.id,'Skill mentions',{model:'mock'});
  const explicit=await chat(group,'@ThinkingAR and @thinkingcnx, then @thinkingar.',false,session);
  for(const id of ['ThinkingAR','ThinkingCNX']){
    assert.ok(explicit.prompt.includes('Referenced Skill @'+id+'\n'+registry.readSkill(id).content));
    assert.equal(explicit.prompt.split('Referenced Skill @'+id).length,2);
  }
  const combined=await chat(group,'@CNX @AR @EVO @DFG @ThinkingDesignForGrowth @ThinkingFE @FE',false,session);
  for(const id of ['ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency']){
    assert.ok(combined.prompt.includes('Referenced Skill @'+id+'\n'+registry.readSkill(id).content));
    assert.equal(combined.prompt.split('Referenced Skill @'+id).length,2);
  }
  const next=await chat(group,'Email a note to name@ThinkingAR.com? Just asking.',false,session);
  assert.ok(!next.prompt.includes('Referenced Skill @ThinkingAR'),'No inherited mention or email match');
  const revision=app.store.getPluginAccess(group.id).revision;
  app.store.setPluginAccess(group.id,'ThinkingDesignForGrowth',false,revision);
  const disabledDfg=await chat(group,'@DFG @ThinkingDesignForGrowth');
  assert.ok(!disabledDfg.prompt.includes('Referenced Skill @ThinkingDesignForGrowth'));
  assert.match(disabledDfg.prompt,/Skills disabled in this SessionGroup: @ThinkingDesignForGrowth/);
  assert.ok((await chat(otherGroup,'@DFG')).prompt.includes('Referenced Skill @ThinkingDesignForGrowth'));
  app.store.setPluginAccess(group.id,'ThinkingDesignForGrowth',true,revision+1);
  app.store.setPluginAccess(group.id,'ThinkingEVO',false,revision+2);
  const disabledMention=await chat(group,'@EVO Can we think about testing this?');
  assert.ok(!disabledMention.prompt.includes('Referenced Skill @ThinkingEVO'));
  assert.match(disabledMention.prompt,/Skills disabled in this SessionGroup: @ThinkingEVO/);

  await setEnabled(false,revision+3);
  const disabled=await chat(group,'Let us talk about this.',true);
  assert.ok(!disabled.prompt.includes('Default collaboration style for this SessionGroup.'));
  assert.ok(!disabled.prompt.includes(guidance));
  assert.match(disabled.prompt,/WorkingMindset=off/);
  assert.ok((await chat(otherGroup,'Any thoughts?')).prompt.includes(guidance));
  await setEnabled(true,revision+4);
  assert.ok((await chat(group,'Let us think this through.')).prompt.includes(guidance));
});
