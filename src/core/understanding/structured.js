// Constrained, source-aware semantic updates for the Understanding lifecycle.
// The model interprets; Core verifies exact user quotations and owns durable changes.
export const analysisSchema={
 type:'object',additionalProperties:false,required:['interpretation','goal','context','uncertainty','approach','continuation'],
 properties:Object.fromEntries([...['interpretation','goal','context','uncertainty','approach'].map(key=>[key,{type:'string',maxLength:240}]),['continuation',{type:'boolean'}]])
};
export const consolidationSchema={
 type:'object',additionalProperties:false,required:['summary','nextSteps','userQuotes'],
 properties:{
  summary:{type:'string',maxLength:1000},
  nextSteps:{type:'array',maxItems:4,items:{type:'string',maxLength:180}},
  userQuotes:{type:'array',maxItems:4,items:{type:'object',additionalProperties:false,required:['source','quote','kind'],properties:{
   source:{type:'integer',minimum:0,maximum:5},quote:{type:'string',minLength:1,maxLength:500},
   kind:{type:'string',enum:['fact','requirement','decision','goal']}
  }}}
 }
};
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
  // Quotes are user-reported, not independently verified, and retain exact source IDs.
  const ref='user-message:'+source.userId;
  if(!snapshot.evidence.some(e=>e.claim===quote&&e.source===ref)&&snapshot.evidence.length<100)
   snapshot.evidence.push({claim:quote,source:ref,status:'reported'});
  // Do not silently overwrite old explicit requirements/decisions or change a
  // project goal using a model's interpretation of a quote. Keep quotes as evidence.
  accepted.push({source:ref,kind:entry.kind});
 }
 return {snapshot,accepted,rejected};
}
