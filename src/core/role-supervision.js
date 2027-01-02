// Supervisor contracts. Runtime evidence is separate from model-generated prose.
const bad=message=>Object.assign(new Error(message),{status:400});
const bounded=(value,max=300)=>String(value??'').slice(0,max);
export function runtimeWorkView(view){
 const all=view.work??[],selected=[...new Map([...all.filter(j=>['queued','running','failed','paused','interrupted'].includes(j.status)).slice(-16),...all.slice(-8)].map(j=>[j.id,j])).values()];
 const jobs=selected.map(job=>({id:job.id,requestId:job.requestId??null,status:job.status,sourceIds:job.sourceIds,task:bounded(job.originalContent??job.content,800),
   ...(job.reportId?{reportId:job.reportId}:{}),...(job.recoveryEligible?{recoveryEligible:true}:{}),...(job.recoveryOf?{recoveryOf:job.recoveryOf}:{}),...(job.lastProgress?{lastProgress:job.lastProgress}:{}),receiptCount:job.receiptCount??0,
   verifiedEffectCount:job.verifiedEffectCount??0,verifiedReadCount:job.verifiedReadCount??0,verifiedMutationCount:job.verifiedMutationCount??0}));
 return {authority:'Nori Core runtime state, not a model assertion',...(view.roleStates?{roleStates:view.roleStates}:{}),workPaused:!!view.workPaused,jobs,lastSupervisorReport:view.lastSupervisorReport??null,recentSupervisorReports:(view.recentSupervisorReports??[]).slice(-12)};
}
// Honor the user's explicit denial of new work authority. Do not infer intent
// from general status questions; the Supervisor still reads them.
export function explicitConversationOnly(event){
 return event?.kind==='user'&&(capabilityInquiryOnly(event.content)||/(?:^|[.!?]\s+)(?:This is not a new task|No new work is requested)(?=\s*(?:[.!?]|and\b|$))/i.test(event.content??'')||/^(?:\u0e02\u0e49\u0e2d\u0e04\u0e27\u0e32\u0e21\u0e19\u0e35\u0e49|\u0e19\u0e35\u0e48)?\s*\u0e44\u0e21\u0e48\u0e43\u0e0a\u0e48\u0e07\u0e32\u0e19\u0e43\u0e2b\u0e21\u0e48(?:\s|$)/u.test(event.content??''));
}
const strEnum=ids=>ids.length?{type:'string',enum:ids}:{type:'string'};
export const conversationReplySchema={type:'object',additionalProperties:false,required:['reply','handoff'],properties:{reply:{type:'string'},handoff:{type:'string',enum:['none','answer','work','status']}}};
// A question about real capabilities is an answer request, not an assignment or a generic greeting.
export function capabilityQuestion(text){return /(?:\b(?:what|which)\b[^.!?\n]{0,100}\b(?:tools?|capabilit(?:y|ies))\b|\bwhat can you do\b|\bcan you\b[^.!?\n]{0,80}\b(?:create|write|access)\b[^.!?\n]{0,40}\bfiles?\b|เครื่องมือ(?:อะไร|ไหน|.*ได้บ้าง|.*ได้ไหม)|(?:มี|เข้าถึง)[^\n]{0,25}เครื่องมือ[^\n]{0,25}(?:บ้าง|ไหม)|ทำอะไรได้บ้าง|สร้างไฟล์[^\n]{0,20}ได้ไหม)/iu.test(String(text??''));}
// A narrow, positive classification: asking which capabilities exist is not permission
// to use them. An independently expressed action in the same message is still eligible.
export function capabilityInquiryOnly(text){
 const value=String(text??'');
 const inquiry=/(?:\b(?:what|which)\b[^.!?\n]{0,100}\b(?:tools?|capabilit(?:y|ies))\b|\bwhat can you do\b|เครื่องมือ(?:อะไร|ไหน|.*ได้บ้าง|.*ได้ไหม)|(?:มี|เข้าถึง)[^\n]{0,25}เครื่องมือ[^\n]{0,25}(?:บ้าง|ไหม)|ทำอะไรได้บ้าง)/iu.test(value);
 const independentAction=/(?:\b(?:please|then|also|and)\s+(?:create|write|make|build|edit|run|delete|open|test|install|execute)\b|\b(?:help me|go ahead and)\s+(?:create|write|make|build|edit|run|delete|open|test|install|execute)\b|(?:ช่วย|แล้ว(?:ก็)?|กรุณา|ลอง)\s*(?:สร้าง|เขียน|ทำ|แก้|รัน|ลบ|เปิด|ทดสอบ|ติดตั้ง|ดำเนินการ)|(?:สร้าง|เขียน|ทำ|แก้|รัน|ลบ|เปิด|ทดสอบ|ติดตั้ง)[^\n]{0,45}ให้(?:ผม|หน่อย|ที))/iu.test(value);
 return inquiry&&!independentAction;
}
// Follow a narrowly worded explanatory question back to the preceding user's
// capability inquiry, not to model-authored (possibly wrong) interpretation.
export function capabilityFollowUpQuestion(text,previous){
 const value=String(text??'').trim();
 if(!capabilityInquiryOnly(previous))return false;
 return /^(?:what (?:kind|type) of [^.!?\n]{1,70}\??|what (?:does that mean|is that about)\??|(?:เป็น)?(?:สคริปต์|โค้ด|เครื่องมือ|โปรแกรม|ระบบ)?\s*(?:เกี่ยวกับอะไร|หมายถึงอะไร|ใช้ทำอะไร)(?:ครับ|คะ|ค่ะ|เหรอครับ|หรือครับ)?\s*[?？]?)$/iu.test(value);
}
export function capabilityAcknowledgment(text,question){
 const value=String(text??'').trim();
 // Small Conversation models may ignore a forced handoff schema and infer a
 // capability from its brand/name. Only a brief checking acknowledgment is
 // appropriate here; the Supervisor has the live catalog.
 if(value.length<=200&&!/[\n]|(?:\b(?:can|is able to|is an? (?:app|tool))\b|เป็น(?:แอป|โปรแกรม|เครื่องมือ)|สามารถ(?:สร้าง|เขียน|รัน|แต่ง))/iu.test(value)&&/(?:\b(?:check|verify|look into|find out)\b|ตรวจสอบ|เช็ค|เช็ก|ขอดูก่อน|สอบถาม)/iu.test(value))return value;
 return /[\u0e00-\u0e7f]/u.test(question)?'ขอผมตรวจสอบความสามารถของเครื่องมือจริงก่อนนะครับ':'Let me check the actual tool capabilities.';
}
// Names remain the compact inventory. Add exact short descriptions only for
// matching tools, or a few representative families for broad capability
// questions. Never send execution schemas or claim a tool is authorized.
export function roleCapabilityToolDetails(list,focusText=''){
 const families=[...new Set(list.map(t=>t.metadata?.family).filter(x=>typeof x==='string'&&x))].slice(0,32);
 const stop=new Set(['what','which','tools','tool','can','you','your','does','that','the','and','for','have','use','using','kind','type','about','please','with','from','this','help','could','would','mean']);
 const terms=[...new Set((String(focusText).toLowerCase().match(/[a-z][a-z0-9]{2,}/g)??[]).filter(t=>!stop.has(t)))].slice(0,24);
 const words=t=>[t.name,t.metadata?.family].join(' ').toLowerCase().split(/[^a-z0-9]+/);
 const named=list.filter(t=>terms.some(x=>words(t).includes(x)));
 const matched=named.length?named:list.filter(t=>terms.some(x=>String(t.description??'').toLowerCase().split(/[^a-z0-9]+/).includes(x)));
 const representative=[...new Map(list.filter(t=>t.description).map(t=>[t.metadata?.family??t.name,t])).values()].slice(0,4);
 const selected=matched.length?matched.slice(0,12):representative;
 const details=selected.filter(t=>typeof t.description==='string'&&t.description.trim()).map(t=>({name:t.name,description:bounded(t.description,matched.length?320:180),...(t.metadata?.family?{family:t.metadata.family}:{}),...(t.metadata?.safety?{safety:t.metadata.safety}:{}),...(t.metadata?.gatewayCatalogStatus?{gatewayCatalogStatus:t.metadata.gatewayCatalogStatus}:{})}));
 return {toolFamilies:families,toolDescriptions:details,descriptionOmitted:Math.max(0,list.length-details.length)};
}
export function supervisorSchema(claim,view,{requireReport=false,capabilityInquiryIds=[]}={}){
 const users=claim.events.filter(e=>e.kind==='user'&&!explicitConversationOnly(e)&&!capabilityInquiryIds.includes(e.id)).map(e=>e.id),evidence=claim.events.filter(e=>['user','work_progress','work','runtime_notice'].includes(e.kind)).map(e=>e.id);
 const active=(view.work??[]).filter(j=>j.status==='running').map(j=>j.id);
 const recoverable=(view.work??[]).filter(j=>j.status==='failed'&&j.recoveryEligible&&evidence.includes(j.reportId)&&!view.work.some(k=>k.recoveryOf===j.id)&&(!j.recoveryOf||(j.verifiedEffectCount??0)>0)).map(j=>j.id);
 const work={type:'array',...(users.length?{}:{maxItems:0}),items:{type:'object',additionalProperties:false,required:['sourceIds','content'],properties:{sourceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(users)},content:{type:'string'}}}};
 return {type:'object',additionalProperties:false,required:['summary','work',...(requireReport?['report']:[])],properties:{summary:{type:'string'},work,inspectCapabilities:{type:'boolean'},
   directives:{type:'array',...(!active.length||!evidence.length?{maxItems:0}:{}),items:{type:'object',additionalProperties:false,required:['jobId','evidenceIds','action','instruction'],properties:{jobId:strEnum(active),evidenceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(evidence)},action:{type:'string',enum:['guide','pause','delegate']},instruction:{type:'string'},title:{type:'string'},model:{type:'string'}}}},
   recoveries:{type:'array',...(!recoverable.length?{maxItems:0}:{}),items:{type:'object',additionalProperties:false,required:['jobId','evidenceIds','instruction'],properties:{jobId:strEnum(recoverable),evidenceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(evidence)},instruction:{type:'string'}}}},
   report:{type:'object',additionalProperties:false,required:['text','evidenceIds'],properties:{text:{type:'string'},evidenceIds:{type:'array',minItems:1,uniqueItems:true,items:strEnum(evidence)}}}}};
}
// Not the authority or intent classifier: a last-resort presentation guard for
// unsupported past/perfect result assertions, such as the observed Gemma/Qwen
// file-completed hallucination. The Core's typed status remains the authority.
const assertedCompletion=/(?:\b(?:task|work|assignment|file|build|project|verification|read[- ]?back|content)\b[^.!?\n]{0,90}\b(?:has been|have been|was|were|is now|is already|is)\s+(?:successfully\s+)?(?:completed|created|written|saved|verified|confirmed|finished|done)\b|\b(?:successfully\s+(?:created|written|saved|verified|completed)|read[- ]?back verification confirms|I (?:have )?(?:created|saved|completed|verified|finished))\b|(?:สร้าง|เขียน|บันทึก|ตรวจสอบ|ทำงาน|งาน)[^\n。.!?]{0,35}(?:เสร็จแล้ว|สำเร็จแล้ว|เรียบร้อยแล้ว|ยืนยันแล้ว))/iu;
function hasVerifiedCompletion(view){const all=view.work??[],superseded=new Set(all.map(j=>j.recoveryOf).filter(Boolean)),jobs=all.filter(j=>!superseded.has(j.id));return jobs.length>0&&jobs.every(j=>j.status==='completed')&&jobs.some(j=>(j.verifiedEffectCount??0)>0);}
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
