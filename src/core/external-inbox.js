import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {reverseMessages,messageById} from './message-pages.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=value=>{
 if(typeof value!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value))throw fail('Exact external input or response UUID required');
 return value.toLowerCase();
};
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stamp=()=>new Date().toISOString();
const attachmentKeys=refs=>refs.map(item=>item.id);
const inputDigest=(content,refs)=>hash([content,attachmentKeys(refs)]);
function atomic(file,value){
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try{
  const fd=fs.openSync(temp,'wx');
  try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.renameSync(temp,file);
 }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
function append(file,record){
 const fd=fs.openSync(file,'a+');
 try{
  const size=fs.fstatSync(fd).size;
  if(size){const b=Buffer.alloc(1);fs.readSync(fd,b,0,1,size-1);if(b[0]!==10)fs.writeSync(fd,'\n');}
  fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);
 }finally{fs.closeSync(fd);}
}

// The existing conversation transcript is canonical for user inputs and
// assistant responses. A compact per-Session index retains ack timestamps
// and references only. If publication is interrupted before the index is
// updated, rebuild it from the transcript without replaying a message.
export function createExternalInbox({sessionPath,getSession,touchGroup}){
 function open(gid,sid,{historical=false}={}){
  const session=getSession(gid,sid);
  if(!historical&&session.externalIntelligenceProvider!=='chatgpt-mcp')throw fail('Select external ChatGPT-MCP in the Main Session before using its inbox',409);
  const dir=sessionPath(gid,sid),file=path.join(dir,'messages.jsonl'),index=path.join(dir,'external-inbox.json');
  let old=null;
  if(fs.existsSync(index)){
   old=JSON.parse(fs.readFileSync(index,'utf8'));
   if(old.version!==1||!Array.isArray(old.items)||!Array.isArray(old.responses)||!Number.isSafeInteger(old.transcriptBytes))throw fail('External inbox index cannot be verified',503);
  }
  const stat=fs.statSync(file),size=stat.size;
  if(old?.transcriptBytes===size&&old.transcriptMtimeMs===stat.mtimeMs)return {file,index,state:old};
  const items=new Map(),responses=new Map(),previous=new Map((old?.items??[]).map(item=>[item.inputId,item]));
  // Reverse scan is required only on a changed transcript, not every poll.
  const records=[...reverseMessages(file)].filter(m=>m.externalInputId||m.externalResponseId).reverse();
  for(const message of records){
   if(message.role==='user'&&message.externalInputId){
    const inputId=uuid(message.externalInputId);
    if(items.has(inputId))throw fail('Duplicate external input in transcript; review required',503);
    const prior=previous.get(inputId);
    items.set(inputId,{inputId,messageId:message.id,createdAt:message.createdAt,digest:inputDigest(message.content,message.attachments??[]),
      ...(prior?.messageId===message.id&&prior.acknowledgedAt?{acknowledgedAt:prior.acknowledgedAt}:{})});
   }
   if(message.role==='assistant'&&message.externalResponseId){
    const responseId=uuid(message.externalResponseId),ids=message.externalInputIds;
    if(responses.has(responseId)||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!items.has(id)||items.get(id).responseId))
     throw fail('External response provenance cannot be verified',503);
    responses.set(responseId,{responseId,messageId:message.id,digest:hash([message.content,ids])});
    for(const id of ids)Object.assign(items.get(id),{responseId,responseMessageId:message.id});
   }
  }
  const state={version:1,transcriptBytes:size,transcriptMtimeMs:stat.mtimeMs,items:[...items.values()],responses:[...responses.values()]};
  atomic(index,state);
  return {file,index,state};
 }
 function exactMessage(file,id){
  const result=messageById(file,id);
  if(!result)throw fail('External message not found in its canonical transcript',503);
  return result;
 }
 function read(gid,sid,{limit=20}={}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw fail('Invalid external inbox limit');
  const {file,state}=open(gid,sid),pending=state.items.filter(item=>!item.responseId);
  const items=pending.slice(0,limit).map(item=>({inputId:item.inputId,status:item.acknowledgedAt?'acknowledged':'queued',
    acknowledgedAt:item.acknowledgedAt??null,message:exactMessage(file,item.messageId)}));
  return {groupId:gid,sessionId:sid,channel:'chatgpt-mcp',pendingCount:pending.length,queuedCount:pending.filter(x=>!x.acknowledgedAt).length,items,hasMore:pending.length>limit};
 }
 return {
  readExternalInbox:read,
  readExternalInput(gid,sid,inputId){
   inputId=uuid(inputId);
   const {file,state}=open(gid,sid),item=state.items.find(x=>x.inputId===inputId);
   if(!item)throw fail('External input not found in selected Session',404);
   return exactMessage(file,item.messageId);
  },
  readExternalAssignment(gid,sid,inputId){
   inputId=uuid(inputId);
   const {file,state}=open(gid,sid,{historical:true}),item=state.items.find(x=>x.inputId===inputId);
   if(!item)throw fail('External assignment not found in selected Session',404);
   return {inputId,status:item.responseId?'completed':item.acknowledgedAt?'acknowledged':'queued',
    message:exactMessage(file,item.messageId),response:item.responseMessageId?exactMessage(file,item.responseMessageId):null};
  },
  enqueueExternalInput(gid,sid,{inputId,content,attachments=[],delegatedBySessionId=null}={}){
   inputId=uuid(inputId);
   if(typeof content!=='string'||content.length>20000||!Array.isArray(attachments)||(!content.trim()&&!attachments.length))throw fail('Provide a message or attachment');
   content=content.trim();
   const {file,state}=open(gid,sid),prior=state.items.find(x=>x.inputId===inputId);
   if(prior){
    if(prior.digest!==inputDigest(content,attachments))throw fail('External input ID already belongs to a different message',409);
    return {message:exactMessage(file,prior.messageId),replayed:true,inputId};
   }
   const message={id:crypto.randomUUID(),role:'user',content,createdAt:stamp(),source:delegatedBySessionId?'root-agent':'user',externalInputId:inputId,
    ...(delegatedBySessionId?{delegatedBySessionId:uuid(delegatedBySessionId)}:{}),
    ...(attachments.length?{attachments}:{})};
   append(file,message);open(gid,sid);touchGroup(gid);
   return {message,replayed:false,inputId};
  },
  ackExternalInput(gid,sid,inputId){
   inputId=uuid(inputId);
   const {index,state}=open(gid,sid),item=state.items.find(x=>x.inputId===inputId);
   if(!item)throw fail('External input not found in selected Session',404);
   const replayed=!!item.acknowledgedAt||!!item.responseId;
   if(!replayed){item.acknowledgedAt=stamp();atomic(index,state);touchGroup(gid);}
   return {inputId,status:item.responseId?'completed':'acknowledged',replayed,acknowledgedAt:item.acknowledgedAt??null};
  },
  publishExternalResponse(gid,sid,{responseId,inputIds,content}={}){
   responseId=uuid(responseId);
   if(!Array.isArray(inputIds)||!inputIds.length||inputIds.length>50||typeof content!=='string'||!content.trim()||content.length>20000)throw fail('Provide a response and exact input IDs');
   inputIds=inputIds.map(uuid);
   if(new Set(inputIds).size!==inputIds.length)throw fail('Duplicate input IDs');
   content=content.trim();
   const {file,state}=open(gid,sid),digest=hash([content,inputIds]),prior=state.responses.find(x=>x.responseId===responseId);
   if(prior){if(prior.digest!==digest)throw fail('External response ID already belongs to a different response',409);
    return {message:exactMessage(file,prior.messageId),responseId,replayed:true};}
   for(const id of inputIds){
    const item=state.items.find(x=>x.inputId===id);
    if(!item)throw fail('External input not found in selected Session',404);
    if(item.responseId)throw fail('External input already completed',409);
    if(!item.acknowledgedAt)throw fail('Acknowledge the exact external input before responding',409);
   }
   const message={id:crypto.randomUUID(),role:'assistant',content,createdAt:stamp(),source:'chatgpt-mcp',status:'complete',
    externalResponseId:responseId,externalInputIds:inputIds};
   append(file,message);open(gid,sid);touchGroup(gid);
   return {message,responseId,replayed:false};
  }
 };
}
