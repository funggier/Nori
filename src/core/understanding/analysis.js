import {normalizeAnalysis} from './lifecycle.js';
import {analysisSchema} from './structured.js';
const instruction=[
 'You are the pre-action Understanding Analysis module of Nori. Produce a short inspectable user-facing interpretation, NOT hidden chain-of-thought.',
 'Use the newest message, previous/current Analysis, latest Understanding Core, recent dialogue and actual evidence together. Treat past context as reference, not new permission.',
 'When live input is added during an interaction, revise the current analysis using the original request and additions together. New user requirements supersede conflicting old ones; retain the valid constraints and completed effects.',
 'Conversation can be the goal itself: interpret remarks, curiosity and open-ended exploration without inventing a deliverable; describe the conversational aim in the goal field. Ideas may develop into joint proposals, then authorized work, and return to exploration naturally. A proposal is not authorization; recognize conversational agreement in context and act only within its agreed scope. For complex work identify relevant constraints, gaps and intended verification. Never invent completed work or authorization.',
 'Set continuation=true only if the newest input asks to continue or recover existing work. If uncertain, say what is unclear. An unresolved tool effect requires checking real state before any mutation.',
 'Do not copy credentials, secrets, tokens, full tool arguments or private reasoning. Use the user language. Do not invent platform, features or requirements. Use a short phrase (one sentence or less) per field. Return ONLY JSON: interpretation, goal, context, uncertainty, approach (strings), continuation (boolean).'
].join(' ');
export async function analyzeUnderstanding({chat,model,sessionId,signal,context,attachments=[],thinking=''}){
 let finishReason=null;
 const result=await chat({onFinish:reason=>{finishReason=reason;},model,sessionId,signal,stream:false,think:false,format:analysisSchema,numPredict:420,
  messages:[{role:'system',content:thinking?instruction+'\n\n'+thinking:instruction},{role:'user',content:JSON.stringify(context),...(attachments.length?{attachments}:{})}]});
 if(finishReason==='length'||result?.finishReason==='length')throw Error('Incomplete pre-action Understanding Analysis: model output limit reached');
 const raw=typeof result==='string'?result:result?.content;
 return normalizeAnalysis(JSON.parse(String(raw??'').replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'').trim()));
}
