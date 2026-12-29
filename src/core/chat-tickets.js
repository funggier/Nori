import crypto from 'node:crypto';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {providerForModel} from './model-providers.js';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const error=(message,status=409)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();
export const uncertainToolNotice='ยังยืนยันผลของคำสั่งก่อนหน้าไม่ได้ Nori เก็บจุดที่ค้างไว้แล้ว หากมีข้อมูลเพิ่ม บอก Nori ในแชทนี้ได้';

export function createChatTickets({store,durable}){
 const recoveredGroups=new Set();
 function publicTicket(gid,{fingerprint,content,...ticket}){
  if(!ticket.assistantId)return ticket;
  try{
   return {...ticket,assistant:store.messageById(gid,ticket.sessionId,ticket.assistantId)};
  }catch(e){
   if(e.status!==404)throw e;
   return {...ticket,assistant:null};
  }
 }
 function read(db,field,id){
  if(typeof id!=='string'||!uuid.test(id))throw error('Invalid Chat Ticket identifier',400);
  const row=db.prepare('SELECT record FROM chat_tickets WHERE '+field+' = ?').get(id.toLowerCase());
  return row?JSON.parse(row.record):null;
 }
 // Runtime notifications share the ticket database: terminal state and its notice commit together.
 const terminalStates=new Set(['completed','paused','failed','cancelled','interrupted']);
 const failureKinds=new Set(['provider_quota_exhausted','provider_rate_limited','provider_auth_failed','provider_unavailable']);
 function writeNotice(gid,db,ticket,kind,detail={}){
  const group=store.getGroup(gid);
  if(!ticket.executionModel||group.sessionExecution!=='scoped'||!group.rootSessionId||ticket.sessionId===group.rootSessionId)return null;
  let child;try{child=store.getSession(gid,ticket.sessionId);}catch(e){if(e.status===404)return null;throw e;}
  if(child.sessionRole!=='child'||child.parentSessionId!==group.rootSessionId)return null;
  const key=[ticket.id,ticket.attemptId,kind,detail.approvalId||''].join(':');
  const record={kind,status:detail.status||ticket.status,reason:typeof ticket.reason==='string'?ticket.reason.slice(0,120):null,
   createdAt:now(),rootSessionId:group.rootSessionId,childSessionId:child.id,childTitle:String(child.title||'Child').slice(0,160),
   requestId:ticket.requestId,attemptId:ticket.attemptId,provider:providerForModel(ticket.executionModel),model:ticket.executionModel,
   ...(ticket.assistantId?{assistantId:ticket.assistantId}:{}),
   ...(detail.approvalId?{approvalId:detail.approvalId}:{}),...(detail.toolName?{toolName:String(detail.toolName).slice(0,100)}:{})};
  db.prepare('INSERT OR IGNORE INTO group_notifications(event_key,record) VALUES (?,?)').run(key,JSON.stringify(record));
 }
 function save(gid,db,ticket){
  db.exec('BEGIN IMMEDIATE;');
  try{
   db.prepare('UPDATE chat_tickets SET status=?, record=? WHERE id=?').run(ticket.status,JSON.stringify(ticket),ticket.id);
   if(terminalStates.has(ticket.status)){
    const kind=failureKinds.has(ticket.providerFailure)&&ticket.status==='failed'?ticket.providerFailure:
      ticket.status==='failed'&&ticket.reason==='tool_outcome_uncertain'?'tool_outcome_uncertain':ticket.status;
    writeNotice(gid,db,ticket,kind);
   }
   db.exec('COMMIT;');return ticket;
  }catch(error){db.exec('ROLLBACK;');throw error;}
 }
 function recover(gid,db){
  const unsettled=db.prepare("SELECT record FROM chat_tickets WHERE status IN ('running','stopping')").all();
  for(const row of unsettled){
   const ticket=JSON.parse(row.record);
   const successors=store.listSessions(gid).filter(session=>
    session.handoff?.provenance?.chatTicketId===ticket.id&&session.handoff?.provenance?.chatAttemptId===ticket.attemptId);
   const successor=successors.find(session=>session.id===ticket.sessionId)??successors.find(session=>session.handoff?.provenance?.kind==='live_task_continuation');
   let task=null,answer=null;
   try{if(ticket.taskId)task=durable.get(gid,ticket.taskId);}catch(e){if(e.status!==404)throw e;}
   if(successor&&(ticket.sessionId===successor.id||task?.checkpoint?.continuation?.successorSessionId===successor.id)){
    ticket.sessionId=successor.id;
    ticket.handoff={sourceSessionId:ticket.sourceSessionId,successorSessionId:successor.id,status:'committed'};
   }
   try{answer=store.messages(gid,ticket.sessionId,20).find(message=>
    message.role==='assistant'&&message.chatTicketId===ticket.id&&message.chatAttemptId===ticket.attemptId&&
    ['complete','paused','interrupted','error'].includes(message.status));}catch(e){if(e.status!==404)throw e;}
   if(ticket.status==='stopping'){
    ticket.status=ticket.reason==='user_pause'?'paused':'cancelled';
    ticket.reason=ticket.reason||'user_stop';
   }else if(task?.status==='needs_review'){
    ticket.status='failed';ticket.reason='tool_outcome_uncertain';
    if(!answer&&ticket.userMessageId){
     try{
      answer=store.addMessage(gid,ticket.sessionId,'assistant',uncertainToolNotice,{
       status:'error',pauseReason:ticket.reason,taskId:ticket.taskId,
       chatTicketId:ticket.id,chatAttemptId:ticket.attemptId});
     }catch(e){if(e.status!==404)throw e;}
    }
   }else if(answer?.status==='complete'){
    ticket.status='completed';ticket.reason=null;
   }else if(answer?.status==='paused'){
    ticket.status='paused';ticket.reason=answer.pauseReason||'round_limit';
   }else if(answer?.status==='error'){
    ticket.status='failed';ticket.reason='turn_error';if(failureKinds.has(answer.providerFailure))ticket.providerFailure=answer.providerFailure;
   }else{
    ticket.status='interrupted';ticket.reason='core_restarted';
   }
   if(answer)ticket.assistantId=answer.id;
   if(ticket.userMessageId)delete ticket.content;
   ticket.updatedAt=now();
   save(gid,db,ticket);
  }
 }
 function withDatabase(gid,operation){
  store.getGroup(gid);
  const db=new DatabaseSync(path.join(store.baseDir,'SessionGroups',gid,'ChatTickets.sqlite'));
  try{
   db.exec('PRAGMA busy_timeout=5000;');
   if(!recoveredGroups.has(gid)){
    db.exec(`CREATE TABLE IF NOT EXISTS chat_tickets (
     id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL, record TEXT NOT NULL
    );`);
    db.exec('CREATE TABLE IF NOT EXISTS group_notifications (seq INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, record TEXT NOT NULL);');
    recover(gid,db);
    recoveredGroups.add(gid);
   }
   return operation(db);
  }finally{
   // Windows cannot remove a Workspace while a connection holds its SQLite file.
   db.close();
  }
 }
 function checked(db,id){
  const ticket=read(db,'id',id);
  if(!ticket)throw error('Chat Ticket not found',404);
  return ticket;
 }
 function update(gid,id,attemptId,patch,{allowStopping=false}={}){
  return withDatabase(gid,db=>{
   const ticket=checked(db,id);
   if(ticket.attemptId!==attemptId||!(ticket.status==='running'||(allowStopping&&ticket.status==='stopping')))
    throw error('Chat attempt no longer owns this Ticket');
   return save(gid,db,{...ticket,...patch,updatedAt:now()});
  });
 }
 function fingerprint({content,model,thinkMode,useTools,maxTokens,taskId,attachmentIds,reasoningEffort}){
  const parts=[content,model,thinkMode,useTools,maxTokens,taskId];
  if(attachmentIds?.length)parts.push(attachmentIds);
  if(reasoningEffort!==undefined&&reasoningEffort!=='default')parts.push({reasoningEffort});
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
 }
 function findRequest(db,gid,requestId,input){
  const existing=read(db,'request_id',requestId);
  if(existing&&input&&fingerprint(input)!==existing.fingerprint)
   throw error('Chat request ID is already bound to a different request');
  return existing?publicTicket(gid,existing):null;
 }
 return {
  findRequest(gid,requestId,input){
   return withDatabase(gid,db=>findRequest(db,gid,requestId,input));
  },
  accept(gid,sessionId,requestId,input,{executionModel=null}={}){
   return withDatabase(gid,db=>{
    const id=crypto.randomUUID(),ts=now();
    const record={id,requestId:requestId.toLowerCase(),attemptId:crypto.randomUUID(),
     sourceSessionId:sessionId,sessionId,taskId:null,status:'running',reason:null,executionMode:'direct',...(executionModel?{executionModel}:{}),
     content:input.content,fingerprint:fingerprint(input),createdAt:ts,updatedAt:ts};
    const inserted=db.prepare('INSERT INTO chat_tickets VALUES (?,?,?,?) ON CONFLICT(request_id) DO NOTHING')
     .run(record.id,record.requestId,record.status,JSON.stringify(record));
    if(inserted.changes===0)return {ticket:findRequest(db,gid,requestId,input),created:false};
    return {ticket:publicTicket(gid,record),created:true};
   });
  },
  get(gid,id){return withDatabase(gid,db=>publicTicket(gid,checked(db,id)));},
  update(gid,id,attemptId,patch){return publicTicket(gid,update(gid,id,attemptId,patch));},
  finish(gid,id,attemptId,patch){
   if(!['completed','paused','failed','cancelled','interrupted'].includes(patch.status))throw error('Invalid terminal Chat Ticket status',500);
   return publicTicket(gid,update(gid,id,attemptId,patch,{allowStopping:true}));
  },
  // Called by Core only when the ticket has no active in-memory owner.
  // Repair exclusively from an exact terminal message; never invent a completion, replay work, or interrupt a new admission.
  reconcileTerminal(gid,id){
   return withDatabase(gid,db=>{
    const ticket=checked(db,id);
    if(!['running','stopping'].includes(ticket.status))return publicTicket(gid,ticket);
    let answer;
    try{
     answer=store.messages(gid,ticket.sessionId,500).find(m=>m.role==='assistant'&&m.chatTicketId===ticket.id&&m.chatAttemptId===ticket.attemptId&&['complete','paused','interrupted','error'].includes(m.status));
    }catch(e){if(e.status!==404)throw e;}
    if(!answer)return publicTicket(gid,ticket);
    const status={complete:'completed',paused:'paused',interrupted:'cancelled',error:'failed'}[answer.status];
    const reason=status==='completed'?null:answer.pauseReason||(status==='paused'?'round_limit':status==='cancelled'?'user_stop':'turn_error');
    return publicTicket(gid,save(gid,db,{...ticket,status,reason,...(failureKinds.has(answer.providerFailure)?{providerFailure:answer.providerFailure}:{}),assistantId:answer.id,content:undefined,updatedAt:now()}));
   });
  },
  stop(gid,requestId,attemptId,reason='user_stop'){
   return withDatabase(gid,db=>{
    const ticket=read(db,'request_id',requestId);
    if(!ticket)return null;
    if(attemptId&&ticket.attemptId!==attemptId)throw error('Chat attempt changed before Stop');
    if(ticket.status==='running'){
     ticket.status='stopping';ticket.reason=reason;ticket.updatedAt=now();save(gid,db,ticket);
    }
    return publicTicket(gid,ticket);
   });
  },
  notifyApproval(gid,id,attemptId,{approvalId,status,toolName}){
   if(!uuid.test(approvalId||'')||!['pending_approval','approval_resolved'].includes(status))throw error('Invalid approval notification',400);
   return withDatabase(gid,db=>{
    const ticket=checked(db,id);
    if(ticket.attemptId!==attemptId||ticket.status!=='running')return false;
    writeNotice(gid,db,ticket,status,{approvalId,status,toolName});return true;
   });
  },
  notifications(gid,{after=null,limit=25}={}){
   if(after!==null&&(!Number.isSafeInteger(after)||after<0))throw error('Invalid notification cursor',400);
   if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw error('Invalid notification limit',400);
   return withDatabase(gid,db=>{
    const rows=after===null?db.prepare('SELECT seq,record FROM group_notifications ORDER BY seq DESC LIMIT ?').all(limit+1):
      db.prepare('SELECT seq,record FROM group_notifications WHERE seq>? ORDER BY seq ASC LIMIT ?').all(after,limit+1);
    const hasMore=rows.length>limit,selected=rows.slice(0,limit);if(after===null)selected.reverse();
    const items=selected.map(row=>({sequence:row.seq,...JSON.parse(row.record)}));
    return {items,hasMore,nextCursor:items.at(-1)?.sequence??after??0,source:'nori-core',modelInvocation:false};
   });
  },
  closeGroup(gid){recoveredGroups.delete(gid);},
  close(){recoveredGroups.clear();}
 };
}
