// One lifecycle, complementary optional reasoning lenses. This is routing
// guidance, not a replacement for the installed Skills or a new model pass.
import {isPluginEnabled} from '../plugins.js';
const lenses={
 ThinkingCNX:'CNX: preserve goal and observable acceptance criteria; inspect, act and verify.',
 ThinkingAR:'AR: choose the least sufficient depth and raise it for uncertainty or impact.',
 ThinkingEVO:'EVO: when iterative refinement is requested or useful, compare tested candidates to baseline and best; retain the best.',
 ThinkingDesignForGrowth:'DFG: use a small complete usable increment and evidence-based extension seams; preserve full scope.',
 ThinkingForEfficiency:'FE: reduce avoidable total effort by reusing validated results and generalizing tested principles; preserve quality and evidence.'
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
 if(!enabled.length)return '';
 return ['For substantial work use the relevant enabled reasoning lenses together in the existing Understanding lifecycle. These are selection hints, not mandatory passes; for ordinary conversation answer simply; for playful banter match the mood without treating it as a task. The action phase can read full Skill instructions on demand. Do not claim a Skill was applied merely because it is listed.',...enabled.map(x=>lenses[x.id])].join(' ');
}
export function deferOptionalLearning({turn,recent,analysis,effects,hasAttachments=false}){
 // Narrow positive match only: never infer that a short substantive request
 // or a user's approval is trivial. Never discard pending older work.
 return !hasAttachments&&turn?.outcome==='success'&&!turn.toolActivity&&turn.userComplete!==false&&
  !analysis?.continuation&&!effects?.unresolved?.length&&isPureGreeting(turn.userExcerpt)&&
  recent.length===1&&recent[0]?.userId===turn.userId;
}
