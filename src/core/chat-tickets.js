import crypto from 'node:crypto';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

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
 function save(db,ticket){
  db.prepare('UPDATE chat_tickets SET status=?, record=? WHERE id=?')
   .run(ticket.status,JSON.stringify(ticket),ticket.id);
  return ticket;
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
    ticket.status='failed';ticket.reason='turn_error';
   }else{
    ticket.status='interrupted';ticket.reason='core_restarted';
   }
   if(answer)ticket.assistantId=answer.id;
   if(ticket.userMessageId)delete ticket.content;
   ticket.updatedAt=now();
   save(db,ticket);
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
   return save(db,{...ticket,...patch,updatedAt:now()});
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
  accept(gid,sessionId,requestId,input){
   return withDatabase(gid,db=>{
    const id=crypto.randomUUID(),ts=now();
    const record={id,requestId:requestId.toLowerCase(),attemptId:crypto.randomUUID(),
     sourceSessionId:sessionId,sessionId,taskId:null,status:'running',reason:null,executionMode:'direct',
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
    return publicTicket(gid,save(db,{...ticket,status,reason,assistantId:answer.id,content:undefined,updatedAt:now()}));
   });
  },
  stop(gid,requestId,attemptId,reason='user_stop'){
   return withDatabase(gid,db=>{
    const ticket=read(db,'request_id',requestId);
    if(!ticket)return null;
    if(attemptId&&ticket.attemptId!==attemptId)throw error('Chat attempt changed before Stop');
    if(ticket.status==='running'){
     ticket.status='stopping';ticket.reason=reason;ticket.updatedAt=now();save(db,ticket);
    }
    return publicTicket(gid,ticket);
   });
  },
  closeGroup(gid){recoveredGroups.delete(gid);},
  close(){recoveredGroups.clear();}
 };
}
