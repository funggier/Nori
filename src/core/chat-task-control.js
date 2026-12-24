import {isReadOnlyAction} from './durable-tasks.js';

const unfinished=new Set(['planned','running','paused','needs_review']);
const progressLabels={
 planned:'เตรียมไว้',running:'กำลังทำ',paused:'พักอยู่',needs_review:'รอตรวจผลคำสั่งเดิม',
 completed:'เสร็จแล้ว',cancelled:'หยุดแล้ว'
};

// These commands are interpreted only from the current operator message.
export function parseTaskControl(content){
 const text=String(content??'').normalize('NFC').trim()
  .replace(/[.!?。！？]+\s*$/u,'')
  .replace(/^(?:โอเค|ตกลง|ได้)[,，]?\s+/u,'')
  .replace(/^(?:ช่วย|กรุณา)\s*/u,'').trim();
 const standard=text.replace(/\s*(?:ครับผม|ครับ|ค่ะ|คะ)\s*$/u,'').trim();
 const formal=text.replace(/\s*นะ(?:ครับ|คะ)\s*$/u,'').trim();
 const confirmation=/^ยืนยันว่าคำสั่ง(?:เดิม|ที่\s*(\d{1,9})\s*)(สำเร็จ|ไม่ได้ทำงาน)\s*เพราะ\s*(\S[\s\S]{9,1999})$/u.exec(standard);
 if(confirmation)return {action:'confirm',target:'',actionNumber:confirmation[1]?Number(confirmation[1]):null,
  outcome:confirmation[2]==='สำเร็จ'?'verified_succeeded':'not_executed',note:confirmation[3].trim()};
 const commands=[
  ['resume',/^(?:ทำต่อ(?:จากที่ค้าง(?:อยู่)?)?(?:ได้เลย|เลย)?|ทำงานนี้ต่อ|continue(?: the task)?|resume(?: the task)?)(?:\s*(?:งาน\s*[:：]?|[:：])\s+(.+))?$/iu],
  ['pause',/^(?:พักไว้ก่อน|พักงานนี้|pause(?: the task)?)(?:\s*(?:งาน\s*[:：]?|[:：])\s+(.+))?$/iu],
  ['stop',/^(?:หยุดงานนี้|หยุดงาน|stop(?: this task| the task)?)(?:\s*(?:งาน\s*[:：]?|[:：])\s+(.+))?$/iu],
  ['status',/^(?:ขอสถานะ(?:งานนี้)?|ดูสถานะงาน|สถานะงาน|(?:task )?status)(?:\s*(?:งาน\s*[:：]?|[:：])\s+(.+))?$/iu]
 ];
 for(const [action,pattern] of commands){
  const match=pattern.exec(standard)||pattern.exec(formal)||pattern.exec(text);
  if(match)return {action,target:match[1]?.trim()||''};
 }
 return null;
}

const title=task=>String(task.goal).replace(/\s+/g,' ').trim().slice(0,180);
const operatorStopped=task=>task.status==='cancelled'||task.chatControl?.action==='stop'||task.stoppedByOperator===true;
const normalized=value=>String(value).normalize('NFC').trim().toLocaleLowerCase().replace(/\s+/g,' ');

export function formatTaskReceiptStatus(task){
 const unresolved=task.actions.flatMap((action,index)=>['uncertain','dispatching','dismissed'].includes(action.status)&&
  !(action.status==='dispatching'&&isReadOnlyAction(action.risk))?[{action,number:index+1}]:[]);
 if(!unresolved.length)return '';
 const tools=unresolved.slice(0,4).map(({action,number})=>'#'+number+' '+action.pluginId+' / '+action.toolName);
 const last=unresolved.at(-1).action;
 const recorded=last.updatedAt||last.createdAt;
 return 'ยังยืนยันผลคำสั่ง '+unresolved.length+' รายการของงาน “'+title(task)+'” ไม่ได้ ('+
  tools.join(', ')+(unresolved.length>4?', …':'')+')'+(recorded?' · บันทึกล่าสุด '+recorded:'')+
  '\nคำขอตรวจสอบจะอ่านสถานะจริงและไม่ส่งคำสั่งเดิมซ้ำ หากยืนยันผลได้จากหลักฐานภายนอก ให้แจ้งผลพร้อมหลักฐานในแชทนี้';
}
function statusMessage(task){
 const label=task.chatControl?.pending?
  (task.chatControl.action==='stop'?'รับคำสั่งหยุดแล้ว':'รับคำสั่งพักแล้ว'):
  operatorStopped(task)?'หยุดแล้ว':task.chatControl?.action==='pause'?'พักอยู่':progressLabels[task.status]||task.status;
 const detail=formatTaskReceiptStatus(task);
 return 'งาน “'+title(task)+'” · '+label+(detail?'\n\n'+detail:'');
}

export function resolveChatTask({store,durable,groupId,session,control,activeTaskId,admittedMessageId}){
 const all=durable.list(groupId).filter(task=>
  (task.sessionId||task.runningSessionId||task.originSessionId)===session.id);
 const open=all.filter(task=>unfinished.has(task.status)&&!operatorStopped(task));
 const candidates=control.action==='resume'?open:all;
 let matches=[];
 if(control.target){
  const query=normalized(control.target);
  matches=candidates.filter(task=>normalized(task.goal)===query);
  if(!matches.length)matches=candidates.filter(task=>normalized(task.goal).includes(query));
 }else{
  const linked=store.messages(groupId,session.id,18).findLast(message=>message.role==='assistant'&&
   message.id!==admittedMessageId&&message.taskId&&all.some(task=>task.id===message.taskId))?.taskId;
  const preferred=[activeTaskId,linked,session.automaticTaskId,session.handoff?.taskId];
  const selected=preferred.map(id=>all.find(task=>task.id===id)).find(Boolean);
  if(control.action==='resume'&&selected&&!open.some(task=>task.id===selected.id))
   return {task:null,message:statusMessage(durable.get(groupId,selected.id))+' หากต้องการทำงานอื่นต่อ ให้ระบุชื่องานในแชท'};
  matches=selected?[selected]:control.action==='resume'?open:open.length?open:candidates;
 }
 if(matches.length===1){
  const task=durable.get(groupId,matches[0].id);
  return {task,message:statusMessage(task)};
 }
 if(matches.length>1){
  const names=matches.slice(0,8).map(task=>'• '+title(task)+' · '+(progressLabels[task.status]||task.status));
  return {task:null,message:'Session นี้มีหลายงาน ระบุชื่อในแชท เช่น “ทำต่อ งาน '+title(matches[0])+'”\n'+names.join('\n')};
 }
 return {task:null,message:control.target?'ไม่พบงาน “'+control.target.slice(0,180)+'” ใน Session นี้':
  'ยังไม่พบงาน'+(control.action==='resume'?'ที่ทำต่อได้':'')+'ใน Workspace นี้'};
}

export function applyChatTaskControl({durable,groupId,task,control}){
 if(control.action==='status')return {task,message:statusMessage(task)};
 if(control.action==='confirm'){
  if(task.runId)return {task,message:'งานนี้ยังมีคำสั่งที่กำลังทำงาน รอให้คำสั่งจบก่อนยืนยันผล'};
  const unresolved=task.actions.filter(action=>['uncertain','dismissed'].includes(action.status));
  const specified=control.actionNumber?task.actions[control.actionNumber-1]:null;
  const selected=control.actionNumber?(unresolved.includes(specified)?specified:null):
   unresolved.length===1?unresolved[0]:null;
  if(!selected)return {task,message:unresolved.length?
   formatTaskReceiptStatus(task)+'\nระบุหมายเลขจากรายการ เช่น “ยืนยันว่าคำสั่งที่ 2 สำเร็จ เพราะ …”':
   'งานนี้ไม่มีคำสั่งที่รอการยืนยันผล'};
  const current=durable.reconcile(groupId,task.id,{expectedRevision:task.revision,actionId:selected.id,
   outcome:control.outcome,note:control.note});
  return {task:current,message:'บันทึกผลตามหลักฐานที่คุณยืนยันแล้ว\n'+statusMessage(current)+
   (operatorStopped(current)?'':'\nเมื่อต้องการเริ่มขั้นถัดไป พิมพ์ “ทำต่อ”')};
 }
 const current=durable.control(groupId,task.id,{
  expectedRevision:task.revision,action:control.action,...(task.runId?{runId:task.runId}:{})
 });
 return {task:current,message:statusMessage(current),...(current.chatControl?.pending?{requiresStop:true}:{})};
}
