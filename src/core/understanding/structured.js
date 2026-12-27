// Constrained, source-aware semantic updates for the Understanding lifecycle.
// The model interprets; Core verifies exact user quotations and owns durable changes.
export const analysisSchema={
 type:'object',additionalProperties:false,required:['interpretation','goal','context','uncertainty','approach','continuation','answerFirst','evidenceRequired','toolContext'],
 properties:Object.fromEntries([...['interpretation','goal','context','uncertainty','approach'].map(key=>[key,{type:'string',maxLength:240}]),['continuation',{type:'boolean'}],['answerFirst',{type:'boolean'}],['evidenceRequired',{type:'boolean'}],['workIntent',{type:'string',enum:['continue','revise','conversation','cancel','new']}],['toolContext',{type:'string',enum:['deferred','full']}]])
};
const knowledgeFields={source:{type:'integer',minimum:0,maximum:5},role:{type:'string',enum:['user','assistant','tool','history']},
 category:{type:'string',enum:['architecture','environment','procedure','troubleshooting','constraint','design','experiment','principle']},title:{type:'string',maxLength:160},
 insight:{type:'string',maxLength:600},quote:{type:'string',maxLength:400},conditions:{type:'string',maxLength:250}};
export const learningSchema={type:'array',maxItems:3,items:{type:'object',additionalProperties:false,required:Object.keys(knowledgeFields),properties:knowledgeFields}};
export const consolidationSchema={
 type:'object',additionalProperties:false,required:['summary','nextSteps','userQuotes'],
 properties:{
  summary:{type:'string',maxLength:1000},
  nextSteps:{type:'array',maxItems:4,items:{type:'string',maxLength:180}},
  userQuotes:{type:'array',maxItems:4,items:{type:'object',additionalProperties:false,required:['source','quote','kind','interpretation','scope'],properties:{
   source:{type:'integer',minimum:0,maximum:5},quote:{type:'string',minLength:1,maxLength:500},
   kind:{type:'string',enum:['fact','requirement','decision','goal']},
   interpretation:{type:'string',minLength:1,maxLength:400},scope:{type:'string',minLength:1,maxLength:200}
  }}}
 }
};
export const learningConsolidationSchema={...consolidationSchema,required:[...consolidationSchema.required,'knowledge'],properties:{...consolidationSchema.properties,knowledge:learningSchema}};
const secret=/(?:https?:\/\/[^\s/]+@|\b(?:sk-[\w-]{12,}|gh[oprsu]_[a-z0-9]{12,}|AKIA[A-Z0-9]{16})\b|\b(?:password|secret|credential|bearer|api[_ -]?key|token)\s*[:=]|รหัสผ่าน\s*[:=])/iu;
export function safeExcerpt(value,max=1600){
 if(typeof value!=='string')return '';
 return secret.test(value)?'':value.trim().slice(0,max);
}
const fail=message=>Object.assign(new Error(message),{code:'INVALID_CONSOLIDATION'});
const list=(v,max,len)=>Array.isArray(v)&&v.length<=max&&v.every(x=>typeof x==='string'&&x.trim()&&x.length<=len);
export function parseConsolidation(raw){
 const parsed=JSON.parse(String(typeof raw==='string'?raw:raw?.content??'').replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'').trim());
 if(!parsed||typeof parsed.summary!=='string'||!parsed.summary.trim()||parsed.summary.length>1000||
    !list(parsed.nextSteps,4,180)||!Array.isArray(parsed.userQuotes)||parsed.userQuotes.length>4)
  throw fail('Invalid structured understanding fields');
 return parsed;
}
export function reconcileGrounded(previous,parsed,recent){
 const snapshot=structuredClone(previous);
 // Never promote arbitrary assistant prose or model-generated assertions to
 // requirements/decisions/goal/evidence. Summary and next steps are explicitly interpretive.
 const summary=safeExcerpt(parsed.summary,1000);
 if(!summary)throw fail('Empty or sensitive semantic summary');
 snapshot.current_state=summary;
 snapshot.next_steps=parsed.nextSteps.map(x=>safeExcerpt(x,180)).filter(Boolean);
 const accepted=[],rejected=[];
 for(const entry of parsed.userQuotes){
  const source=Number.isInteger(entry?.source)?recent[entry.source]:null;
  const quote=typeof entry?.quote==='string'?entry.quote.trim():'';
  if(!source||!quote||quote.length>500||secret.test(quote)||!source.userExcerpt?.includes(quote)||
    !['fact','requirement','decision','goal'].includes(entry.kind)){
    rejected.push('unsupported user quotation');continue;
  }
  // An exact substring can reverse meaning by omitting negation, a question,
  // or a quotation boundary. Retain the bounded source context, not the
  // model-selected fragment. A source excerpt is not a verified fact.
  const claim=safeExcerpt(source.userExcerpt,1600);
  if(!claim||!claim.includes(quote)){rejected.push('redacted or unavailable source context');continue;}
  const complete=source.userComplete!==false&&claim===source.userExcerpt.trim();
  const ref=(complete?'user-message:':'user-excerpt:')+source.userId;
  const meaning=safeExcerpt(entry.interpretation,400),scope=safeExcerpt(entry.scope,200);
  const interpretation=meaning&&scope?{meaning,scope,kind:entry.kind,
    ...(typeof source.sessionId==='string'&&source.sessionId.length<=160?{sourceSessionId:source.sessionId}:{})}:null;
  const existing=snapshot.evidence.find(e=>e.claim===claim&&e.source===ref);
  if(!existing){
   if(snapshot.evidence.length>=100){rejected.push('evidence capacity reached; source remains in revision history');continue;}
   snapshot.evidence.push({claim,source:ref,status:'reported',...(interpretation?{interpretation}:{})});
  }else if(interpretation&&!existing.interpretation){
   // Legacy source entries may be enriched; a later interpretation of an
   // already paired source never silently replaces the original pairing.
   existing.interpretation=interpretation;
  }
  // Keep existing explicit settings and user-reported provenance separate.
  accepted.push({source:ref,kind:entry.kind});
 }
 return {snapshot,accepted,rejected};
}
