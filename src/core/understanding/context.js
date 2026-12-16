// Source-linked context reduction. Keep the current request, a raw recent window,
// attachments, and any message not known to have participated in synthesis.
const consolidation='Core semantic consolidation after Chat';
const retainedRaw=6,retainedRevisions=12;
export async function coreChatContext({memory,groupId,history,allowRetrieval}){
 const fallback={messages:history,record:null,covered:new Set(),omitted:0};
 if(!allowRetrieval||history.length<=retainedRaw||!memory?.enabled(groupId))return fallback;
 try{
  const record=await memory.read(groupId);
  if(!record.exists||record.change_reason!==consolidation)return fallback;
  const covered=new Set();
  let current=record;
  for(let i=0;i<retainedRevisions;i++){
   if(!current||current.change_reason!==consolidation)break;
   for(const ref of current.source_refs??[]){
    const match=/^(?:user|assistant)-message:([a-f0-9-]{36})$/i.exec(ref);
    if(match)covered.add(match[1]);
   }
   if(current.revision<=1||i===retainedRevisions-1)break;
   const previous=await memory.readRevision(groupId,current.revision-1);
   if(!previous||previous.hash!==current.prev_hash)break;
   current=previous;
  }
  const boundary=history.length-retainedRaw;
  const messages=history.filter((message,index)=>index>=boundary||!covered.has(message.id)||
   (message.attachments?.length??0)>0||
   (message.role==='assistant'&&message.status!=='complete')||
   (message.role==='user'&&message.status&&message.status!=='complete'));
  return {messages,record,covered,omitted:history.length-messages.length};
 }catch{
  // Keep the old bounded raw context on lookup/integrity failure. The store
  // and its normal bootstrap still report unreadable memory independently.
  return fallback;
 }
}
