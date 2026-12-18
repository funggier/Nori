// One lifecycle, complementary optional reasoning lenses. This is routing
// guidance, not a replacement for the installed Skills or a new model pass.
import {isPluginEnabled} from '../plugins.js';
const lenses={
 ThinkingCNX:'CNX: preserve goal and testable criteria; inspect, act, verify.',
 ThinkingAR:'AR: scale depth to uncertainty and impact.',
 ThinkingEVO:'EVO: compare tested refinements to baseline and best; retain best.',
 ThinkingDesignForGrowth:'DFG: usable increment, evidence-based extension paths; preserve scope.',
 ThinkingForEfficiency:'FE: reuse validated results and generalize tested principles; preserve quality and evidence.'
};
export function isPureGreeting(value){
 if(typeof value!=='string')return false;
 const normalized=value.normalize('NFKC').trim().toLowerCase().replace(/[!?.。！？]+$/u,'').trim();
 return /^(?:hi|hello|hey|good morning|good afternoon|good evening|สวัสดี(?:ครับ|ค่ะ|คะ|ฮะ)?)$/u.test(normalized);
}
export function thinkingGuidance(registry,access,{newestMessage,hasAttachments=false,live=false}={}){
 if(!hasAttachments&&!live&&isPureGreeting(newestMessage))return '';
 const installed=registry.discover();
 const mindset=installed.find(x=>x.id==='WorkingMindset');
 if(!mindset||!isPluginEnabled(mindset,access))return '';
 const enabled=installed.filter(x=>lenses[x.id]&&x.capabilities.skill&&isPluginEnabled(x,access));
 // WorkingMindset remains useful even when all optional reasoning Skills are off.
 // Guide the existing analysis, not a new phase or a nine-field schema.
 const mindsetHint='When useful consider Goal (objective), Understanding (context/constraints), Knowledge (known/uncertain), Self (limits/assumptions), Capability (methods/tools), Confidence (reliability), Plan (approach). Action and Reflection belong to existing execution and outcome review. Combine, revisit or skip as appropriate; no mandatory sequence. Separate facts, assumptions and estimates; never invent missing information. For ordinary chat answer simply; for banter match the mood, not a task.';
 return [mindsetHint,...(enabled.length?['For substantial work combine relevant enabled lenses; read full Skills on demand, never claim use merely because listed.',...enabled.map(x=>lenses[x.id])]:[])].join(' ');
}
export function deferOptionalLearning({turn,recent,analysis,effects,hasAttachments=false}){
 // Narrow positive match only: never infer that a short substantive request
 // or a user's approval is trivial. Never discard pending older work.
 return !hasAttachments&&turn?.outcome==='success'&&!turn.toolActivity&&turn.userComplete!==false&&
  !analysis?.continuation&&!effects?.unresolved?.length&&isPureGreeting(turn.userExcerpt)&&
  recent.length===1&&recent[0]?.userId===turn.userId;
}
