import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createPluginRegistry} from '../src/core/plugins.js';
import {thinkingGuidance,deferOptionalLearning,isPureGreeting} from '../src/core/understanding/thinking-policy.js';
import {analyzeUnderstanding} from '../src/core/understanding/analysis.js';
const registry=createPluginRegistry(fileURLToPath(new URL('../Plugins/',import.meta.url)));
test('Five complementary reasoning lenses share the existing analysis pass; full Skills remain on demand',async()=>{
 let calls=0;
 const thinking=thinkingGuidance(registry,{enabled:{}},{newestMessage:'Design an expandable system and test it'});
 for(const name of ['CNX:','AR:','EVO:','DFG:','FE:'])assert.ok(thinking.includes(name));
 assert.ok(thinking.length<1000);
 for(const step of ['Goal','Understanding','Knowledge','Self','Capability','Confidence','Plan','Action','Reflection'])assert.match(thinking,new RegExp('\\b'+step+'\\b'));
 assert.match(thinking,/Combine, revisit or skip as appropriate; no mandatory sequence/);
 assert.match(thinking,/Action and Reflection belong to existing execution and outcome review/);
 const result=await analyzeUnderstanding({model:'mock',context:{newestMessage:'Design an expandable system'},thinking,chat:async options=>{
  calls++;assert.ok(options.messages[0].content.includes(thinking));
  for(const id of ['ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency'])assert.ok(!options.messages[0].content.includes(registry.readSkill(id).content));
  return JSON.stringify({interpretation:'Design',goal:'Expandable system',context:'Existing architecture',uncertainty:'Requirements',approach:'Inspect and verify',continuation:false});
 }});
 assert.equal(calls,1);assert.equal(result.goal,'Expandable system');
 assert.doesNotMatch(thinkingGuidance(registry,{enabled:{ThinkingForEfficiency:false}},{newestMessage:'Design'}),/FE:/);
 assert.doesNotMatch(thinkingGuidance(registry,{enabled:{ThinkingDesignForGrowth:false}},{newestMessage:'Design'}),/DFG:/);
 assert.equal(thinkingGuidance(registry,{enabled:{WorkingMindset:false}},{newestMessage:'Design'}),'');
 assert.equal(thinkingGuidance(registry,{enabled:{}},{newestMessage:'สวัสดีครับ'}),'');
 assert.match(thinkingGuidance(registry,{enabled:{}},{newestMessage:'Hello',hasAttachments:true}),/DFG:/);
 const noLenses=Object.fromEntries(['ThinkingCNX','ThinkingAR','ThinkingEVO','ThinkingDesignForGrowth','ThinkingForEfficiency'].map(id=>[id,false]));
 const standalone=thinkingGuidance(registry,{enabled:noLenses},{newestMessage:'Check actual capability'});
 assert.match(standalone,/Capability/);
 assert.doesNotMatch(standalone,/CNX:|AR:|EVO:|DFG:|FE:/);
 assert.equal(thinkingGuidance(registry,{enabled:{...noLenses,WorkingMindset:false}},{newestMessage:'Check'}),'');
});
test('Optional learning deferral is narrow and never removes ordinary Understanding consolidation',()=>{
 const turn={userId:'u',userExcerpt:'Hello!',outcome:'success',toolActivity:false};
 const input={turn,recent:[turn],analysis:{continuation:false},effects:{unresolved:[]}};
 assert.equal(deferOptionalLearning(input),true);
 for(const message of ['ทำต่อ','ได้ครับ','สวัสดีครับ ทำงานต่อ','Remember this','Hi @DFG','ครับ','ขอบคุณครับ'])assert.equal(isPureGreeting(message),false);
 assert.equal(isPureGreeting('สวัสดีครับ'),true);
 for(const patch of [{hasAttachments:true},{analysis:{continuation:true}},{recent:[{userId:'older'},turn]},{effects:{unresolved:[{}]}},{turn:{...turn,toolActivity:true}},{turn:{...turn,userComplete:false}},{turn:{...turn,outcome:'error'}}])assert.equal(deferOptionalLearning({...input,...patch}),false);
});

test('Exploratory collaboration uses the same analysis pass without manufacturing a work goal',async()=>{
 let calls=0;
 for(const [newestMessage,goal] of [['I wonder whether a research agent could discover useful connections on its own','Explore the idea'],['Could we explore a design?','Explore a design'],['Yes, implement that proposal','Implement agreed proposal']]){
  await analyzeUnderstanding({model:'mock',context:{newestMessage},chat:async options=>{
   calls++;
   const system=options.messages[0].content;
   assert.match(system,/conversation can be the goal itself/i);
   assert.match(system,/casual banter, humor or friendly remarks/);
   assert.match(system,/not a problem to solve/);
   assert.match(system,/irrelevant or empty result leaves a question open/);
   assert.match(system,/proposal is not authorization/i);
   assert.match(system,/agreed scope/i); assert.match(system,/NOT continuing dialogue/); assert.match(system,/Assistant claims are unverified without receipts/);
   return JSON.stringify({interpretation:newestMessage,goal,context:'Prior conversation',uncertainty:'',approach:'Respond appropriately',continuation:false});
  }});
 }
 assert.equal(calls,3);
});
