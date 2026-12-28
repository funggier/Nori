const liveInputGuidance=[
 'The user has added one or more messages to this active Chat turn.',
 'Integrate compatible additions into the original goal, its constraints and any remaining work.',
 'Use verified tool results and completed steps from this turn. Repeat a step only when the combined request requires rechecking or changing it.',
 'When a new instruction explicitly changes an earlier requirement, update that part and keep the other requirements.',
 'A side discussion does not itself cancel an active authorized goal; reply to it if useful and continue the remaining work. If the user wants to pause, do not propose more actions.',
 'Continue within the original tool permissions.'
].join(' ');

// Match complete, direct conversational requests. Quoted and hypothetical uses
// remain ordinary user input. An optional reason is retained in the transcript.
export function parseConversationalStop(content){
 const text=String(content).normalize('NFC').trim();
 const ending='(?:\\s*นะ)?(?:\\s*(?:ครับผม|ครับ|ค่ะ|คะ))?(?:[.!?。！？]+)?';
 const reason='(?:\\s+(?:เพราะ|because)\\s*\\S[\\s\\S]*)?';
 for(const [action,words] of [['pause','พักไว้ก่อน|พักก่อน|ขอพักก่อน|pause for now'],
    ['finish','พอแล้ว|พอแค่นี้|แค่นี้พอ|เท่านี้พอ|enough for now|that is enough']]){
  if(new RegExp('^(?:'+words+')'+ending+reason+'$','iu').test(text))return {action,target:''};
 }
 return null;
}

// An explicitly ordered request can still be followed when a small model
// overlooks the order in its Analysis. This controls timing, never authority.
export function requestsAnswerBeforeAction(content){
 const text=String(content).normalize('NFC').trim();
 const englishReply=/^(?:please\s+)?(?:first[,\s]+(?:send|give|provide|share|answer|reply|tell|say)\b|(?:send|give|provide|share|answer|reply|tell|say)\b[^.!?\n]{0,120}\b(?:preliminary|first)\b)/iu;
 const englishAction=/(?:[.!?;,:]\s*|\band\s+)then[,\s]+(?:(?:please|actually)\s+)*(?:read|check|inspect|verify|test|run|compare|investigate|measure|build|make|trace|review|analy[sz]e|research|look\s+up)\b/iu;
 const thaiReply=/^(?:(?:ช่วย|กรุณา|รบกวน|ขอให้)\s*)?(?:ขอคำตอบ|ตอบ|บอก|ส่งคำตอบ|ให้คำตอบ)[^.!?\n]{0,75}ก่อน/iu;
 const thaiAction=/(?:จากนั้น|แล้วค่อย|แล้ว)\s*(?:ช่วย\s*|ลอง\s*)?(?:อ่าน|ตรวจ|ทดสอบ|ลอง|เช็ก|เช็ค|ค้น|รัน|ทำ|วัด|เปรียบเทียบ|วิเคราะห์|สำรวจ)/u;
 return (englishReply.test(text)&&englishAction.test(text))||(thaiReply.test(text)&&thaiAction.test(text));
}

// Direct delivery is limited to an explicitly named single-file text request.
// A relative path or a similar filename cannot bind another tool result.
export function requestsExactFileText(content,filename){
 if(typeof filename!=='string'||!/^(?:[a-z]:[\\/]|\\\\|\/)/iu.test(filename))return false;
 const request=String(content).normalize('NFC').trim();
 const named=filename.normalize('NFC');
 const escaped=named.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 if(!new RegExp('(?:^|[\\s"`“(])'+escaped+'(?=$|[\\s"`”),])','u').test(request))return false;
 const english=/\b(?:exact|verbatim)\s+(?:text|contents)\b/iu.test(request)&&
   /\b(?:only\s+read|read\s+only)\s+(?:this|that|the)\s+(?:one\s+)?file[.!?\s]*$/iu.test(request);
 const thai=/ส่งเนื้อหา(?:ทั้งหมด|ตามจริง|ตรงตามต้นฉบับ)?\s*ในคำตอบสุดท้าย/u.test(request)&&
   /อ่าน(?:ไฟล์นี้|ไฟล์ที่ระบุ)\s*ไฟล์เดียว(?:นะ)?(?:ครับ|ค่ะ)?[.!?\s]*$/u.test(request);
 return english||thai;
}

export function requestedExactFilePath(content){
 if(!requestsAnswerBeforeAction(content))return null;
 const request=String(content).trim();
 const en=request.match(/(?:[.!?;,:]\s*|\band\s+)then[,\s]+(?:(?:actually|please)\s+)*read\s+(?:(?:the\s+)?(?:fixture\s+|text\s+|local\s+)?file\s+)?([^\r\n]+?)\s+and\s+(?:tell|give|show|provide|return|send)\b/iu);
 const th=request.match(/(?:จากนั้น|แล้วค่อย|แล้ว)\s*(?:ช่วย\s*)?อ่าน(?:ไฟล์)?\s*([^\r\n]+?)(?:\s+จริง)?\s*(?:แล้ว|จากนั้น)\s*(?:ส่ง|แสดง)เนื้อหา/u);
 const raw=(en??th)?.[1]?.trim()??'';
 const quoted=/^([`"])(.+)\1$/u.exec(raw);
 const filename=quoted?.[2]??raw;
 return (quoted||/\.[a-z0-9]{1,12}$/iu.test(filename))&&requestsExactFileText(request,filename)?filename:null;
}

const modelInput=message=>({role:'user',content:message.content,...(message.attachments?.length?{attachments:message.attachments}:{})});

export function createChatSteering(){
 const entries=new Map();
 const listeners=new Set();
 let applied=0;
 return {
  get pending(){return entries.size>applied;},
  get appliedCount(){return applied;},
  publish(inputId,content,persist,attachmentIds=[],deliveryMode='interrupt'){
   const existing=entries.get(inputId);
   if(existing){
    const priorIds=existing.attachments?.map(item=>item.id)??[];
    if(existing.content!==content||priorIds.length!==attachmentIds.length||priorIds.some((id,index)=>id!==attachmentIds[index]))
     throw Object.assign(new Error('Chat input ID is already in use'),{status:409});
    return {message:existing,replayed:true};
   }
   const message=persist();
   entries.set(inputId,message);
   for(const listener of listeners)listener(deliveryMode);
   return {message,replayed:false};
  },
  appendTo(transcript){
   const pending=[...entries.values()].slice(applied);
   applied=entries.size;
   // The first system message can change during context compaction.
   const system=transcript[0];
   if(applied&&system?.role==='system'&&!system.content.includes(liveInputGuidance))
    transcript[0]={...system,content:system.content+'\n\n'+liveInputGuidance};
   for(const message of pending)transcript.push(modelInput(message));
   return pending;
  },
  messages(){
   return [...entries.values()].slice(0,applied).map(modelInput);
  },
  appliedEntries(){return [...entries.values()].slice(0,applied);},
  async watch(signal,run,{interruptQueued=true}={}){
   signal?.throwIfAborted();
   if(entries.size>applied)return {changed:true};
   const controller=new AbortController();
   let changed=false;
   const update=mode=>{changed=true;if(mode!=='queue'||interruptQueued)controller.abort();};
   const stop=()=>controller.abort(signal.reason);
   listeners.add(update);
   signal?.addEventListener('abort',stop,{once:true});
   try{
    const value=await run(controller.signal);
    signal?.throwIfAborted();
    return changed?{changed}:{changed,value};
   }catch(error){
    signal?.throwIfAborted();
    if(changed)return {changed};
    throw error;
   }finally{
    listeners.delete(update);
    signal?.removeEventListener('abort',stop);
   }
  }
 };
}
