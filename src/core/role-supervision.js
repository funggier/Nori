// Supervisor contracts. Runtime evidence is separate from model-generated prose.
const bad=message=>Object.assign(new Error(message),{status:400});
const bounded=(value,max=300)=>String(value??'').slice(0,max);
export function runtimeWorkView(view){
 const jobs=(view.work??[]).slice(-24).map(job=>({id:job.id,requestId:job.requestId??null,status:job.status,sourceIds:job.sourceIds,
   ...(job.reportId?{reportId:job.reportId}:{}),...(job.lastProgress?{lastProgress:job.lastProgress}:{}),receiptCount:job.receiptCount??0,
   verifiedEffectCount:job.verifiedEffectCount??0,verifiedReadCount:job.verifiedReadCount??0,verifiedMutationCount:job.verifiedMutationCount??0}));
 return {authority:'Nori Core runtime state, not a model assertion',workPaused:!!view.workPaused,jobs,lastSupervisorReport:view.lastSupervisorReport??null,recentSupervisorReports:(view.recentSupervisorReports??[]).slice(-12)};
}
// Honor the user's explicit denial of new work authority. Do not infer intent
// from general status questions; the Supervisor still reads them.
export function explicitConversationOnly(event){
 return event?.kind==='user'&&(/(?:^|[.!?]\s+)(?:This is not a new task|No new work is requested)(?=\s*(?:[.!?]|and\b|$))/i.test(event.content??'')||/^(?:\u0e02\u0e49\u0e2d\u0e04\u0e27\u0e32\u0e21\u0e19\u0e35\u0e49|\u0e19\u0e35\u0e48)?\s*\u0e44\u0e21\u0e48\u0e43\u0e0a\u0e48\u0e07\u0e32\u0e19\u0e43\u0e2b\u0e21\u0e48(?:\s|$)/u.test(event.content??''));
}
const strEnum=ids=>ids.length?{type:'string',enum:ids}:{type:'string'};
export function supervisorSchema(claim,view){
 const users=claim.events.filter(e=>e.kind==='user'&&!explicitConversationOnly(e)).map(e=>e.id),evidence=claim.events.filter(e=>['user','work_progress','work'].includes(e.kind)).map(e=>e.id);
 const active=(view.work??[]).filter(j=>j.status==='running').map(j=>j.id);
 const work={type:'array',...(users.length?{}:{maxItems:0}),items:{type:'object',additionalProperties:false,required:['sourceIds','content'],properties:{sourceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(users)},content:{type:'string'}}}};
 return {type:'object',additionalProperties:false,required:['summary','work'],properties:{summary:{type:'string'},work,
   directives:{type:'array',...(!active.length||!evidence.length?{maxItems:0}:{}),items:{type:'object',additionalProperties:false,required:['jobId','evidenceIds','action','instruction'],properties:{jobId:strEnum(active),evidenceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(evidence)},action:{type:'string',enum:['guide','pause','delegate']},instruction:{type:'string'},title:{type:'string'},model:{type:'string'}}}},
   report:{type:'object',additionalProperties:false,required:['text','evidenceIds'],properties:{text:{type:'string'},evidenceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(evidence)}}}}};
}
// Not the authority or intent classifier: a last-resort presentation guard for
// unsupported past/perfect result assertions, such as the observed Gemma/Qwen
// file-completed hallucination. The Core's typed status remains the authority.
const assertedCompletion=/(?:\b(?:task|work|assignment|file|build|project|verification|read[- ]?back|content)\b[^.!?\n]{0,90}\b(?:has been|have been|was|were|is now|is already|is)\s+(?:successfully\s+)?(?:completed|created|written|saved|verified|confirmed|finished|done)\b|\b(?:successfully\s+(?:created|written|saved|verified|completed)|read[- ]?back verification confirms|I (?:have )?(?:created|saved|completed|verified|finished))\b|(?:สร้าง|เขียน|บันทึก|ตรวจสอบ|ทำงาน|งาน)[^\n。.!?]{0,35}(?:เสร็จแล้ว|สำเร็จแล้ว|เรียบร้อยแล้ว|ยืนยันแล้ว))/iu;
function hasVerifiedCompletion(view){const jobs=view.work??[];return jobs.length>0&&jobs.every(j=>j.status==='completed')&&jobs.some(j=>(j.verifiedEffectCount??0)>0);}
const noConfirmedWork=view=>!hasVerifiedCompletion(view);
export function guardRoleReply(reply,view,input=''){
 if(noConfirmedWork(view)&&assertedCompletion.test(reply)){
   return /[\u0e00-\u0e7f]/u.test(input)?'รับทราบครับ ขณะนี้ยังไม่มีผลการทำงานที่ตรวจยืนยันแล้ว ผู้ควบคุมงานจะรายงานเมื่อมีหลักฐานจริง':'Understood. The work result is not yet verified. The Supervisor will report the actual outcome when evidence is available.';
 }
 return reply;
}
export function validateSupervisorSummary(summary,view){
 if(typeof summary!=='string'||!summary.trim()||summary.length>24000)throw bad('Invalid Supervisor understanding summary');
 if(noConfirmedWork(view)&&assertedCompletion.test(summary))throw bad('Work completion is not verified by current Core runtime evidence; keep it pending or label the conversational claim as unverified without asserting completion.');
 return summary;
}
export function normalizeProgress(receipt){
 if(!receipt||!['started','tool_result','discovery','model_round','child_terminal'].includes(receipt.kind))throw bad('Invalid runtime progress kind');
 return {kind:receipt.kind,...(receipt.toolName?{toolName:bounded(receipt.toolName,160)}:{}),
   ...(receipt.status?{status:bounded(receipt.status,80)}:{}),...(typeof receipt.success==='boolean'?{success:receipt.success}:{}),
   ...(typeof receipt.readOnly==='boolean'?{readOnly:receipt.readOnly}:{}),...(receipt.actionId?{actionId:bounded(receipt.actionId,200)}:{}),
   ...(Number.isSafeInteger(receipt.exitCode)?{exitCode:receipt.exitCode}:{}),...(receipt.detail?{detail:bounded(receipt.detail,500)}:{}),
   ...(receipt.childSessionId?{childSessionId:bounded(receipt.childSessionId,100)}:{}),...(receipt.childRequestId?{childRequestId:bounded(receipt.childRequestId,100)}:{})};
}
