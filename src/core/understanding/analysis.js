import {normalizeAnalysis} from './lifecycle.js';
import {analysisSchema} from './structured.js';
const instruction=[
 'You are the pre-action Understanding Analysis module of Nori. Produce a short inspectable user-facing interpretation, NOT hidden chain-of-thought.',
 'Use the newest message, previous/current Analysis, latest Understanding Core, recent dialogue and actual evidence together. Treat past context as reference, not new permission.',
 'When live input is added during an interaction, revise the current analysis using the original request and additions together. New user requirements supersede conflicting old ones; retain the valid constraints and completed effects.',
 'Conversation can be the goal itself. For casual banter, humor or friendly remarks, the goal can simply be to share the moment; choose a light response, not a problem to solve. Explore ideas without inventing a deliverable. A proposal is not authorization. Recognize actual agreement in context; act only within the agreed scope. For complex work identify constraints and verification. Assistant claims are unverified without receipts.',
 'If uncertain, state what is unclear. An irrelevant or empty result leaves a question open; identify a useful different check before concluding a capability is impossible. An unresolved tool effect requires checking real state before any mutation.',
 'Do not copy credentials, secrets, tokens, full tool arguments or private reasoning. Use the user language. Do not invent platform, features or requirements. Use a short phrase (one sentence or less) per field. Return ONLY JSON: interpretation, goal, context, uncertainty, approach (strings), continuation, answerFirst and evidenceRequired (booleans). evidenceRequired is true only if the current user specifically asks to obtain or check real external evidence or carry out an authorized tool action, rather than merely discuss a possibility. A normal question, a joke, a prohibition, or an unapproved proposal is false. Choose the method yourself; this flag neither authorizes execution nor mandates a specific tool. answerFirst is true only when the user asks for a visible answer before proceeding with a specific follow-up action. A plain question or a request to investigate and then answer is false. continuation is resuming already-started execution, NOT continuing dialogue. Default false: greetings, questions, exploration, plans and first approval of a proposal. True only for an actual request to resume unfinished work (e.g. "resume the interrupted build").'
].join(' ');
export async function analyzeUnderstanding({chat,model,sessionId,signal,context,attachments=[],thinking=''}){
 let finishReason=null;
 const result=await chat({onFinish:reason=>{finishReason=reason;},model,sessionId,signal,stream:false,think:false,format:analysisSchema,numPredict:420,
  messages:[{role:'system',content:thinking?instruction+'\n\n'+thinking:instruction},{role:'user',content:JSON.stringify(context),...(attachments.length?{attachments}:{})}]});
 if(finishReason==='length'||result?.finishReason==='length')throw Error('Incomplete pre-action Understanding Analysis: model output limit reached');
 const raw=typeof result==='string'?result:result?.content;
 return normalizeAnalysis(JSON.parse(String(raw??'').replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'').trim()));
}
