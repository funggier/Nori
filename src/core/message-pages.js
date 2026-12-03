// Bounded, relocatable JSONL transcript reader.
// Reads from disk backwards by chunks. No full-transcript text load or index cache.
// Cursor is a persisted message UUID; new chat replies never shift older pages.
import fs from 'node:fs';

const problem=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const BLOCK=64*1024;
const MAX_RECORD=16*1024*1024;

export function* reverseMessages(filename) {
 const fd=fs.openSync(filename,'r');
 try{
  let pos=fs.fstatSync(fd).size,carry=Buffer.alloc(0);
  const emit=parts=>{
   const line=parts.length===1?parts[0]:Buffer.concat(parts);
   if(line.length>MAX_RECORD)throw problem('Transcript message exceeds safe read size',413);
   if(!line.length)return null;
   const trimmed=line[line.length-1]===13?line.subarray(0,-1):line;
   return trimmed.length?JSON.parse(trimmed.toString('utf8')):null;
  };
  while(pos>0){
   const size=Math.min(BLOCK,pos);pos-=size;
   const data=Buffer.allocUnsafe(size);
   if(fs.readSync(fd,data,0,size,pos)!==size)throw problem('Transcript changed during read',409);
   let end=size;
   for(let i=size-1;i>=0;i--){
    if(data[i]!==10)continue;
    const part=data.subarray(i+1,end);
    const item=emit(carry.length?[part,carry]:[part]);
    if(item!==null)yield item;
    carry=Buffer.alloc(0);
    end=i;
   }
   const first=data.subarray(0,end);
   carry=carry.length?Buffer.concat([first,carry]):Buffer.from(first);
   if(carry.length>MAX_RECORD)throw problem('Transcript message exceeds safe read size',413);
  }
  if(carry.length){
   const item=emit([carry]);
   if(item!==null)yield item;
  }
 }finally{fs.closeSync(fd)}
}

export function tailMessages(filename,limit=200){
 if(!Number.isInteger(limit)||limit<1||limit>500)throw problem('Message limit must be 1-500');
 const records=[];
 for(const message of reverseMessages(filename)){
  records.push(message);
  if(records.length>=limit)break;
 }
 return records.reverse();
}

export function messageById(filename,id){
 if(!uuid(id))throw problem('Invalid message ID');
 for(const message of reverseMessages(filename))if(message.id===id)return message;
 return null;
}

export function pageMessages(filename,{limit=80,before=null}={}){
 if(!Number.isInteger(limit)||limit<1||limit>100)
  throw problem('Page limit must be 1-100');
 if(before!==null&&!uuid(before))throw problem('Invalid message cursor');
 let found=before===null;
 const newest=[];
 for(const record of reverseMessages(filename)){
  if(!found){
   if(record.id===before)found=true;
   continue;
  }
  if(newest.length>limit)break;
  newest.push(record);
  if(newest.length>limit)break;
 }
 if(!found)throw problem('Message cursor no longer exists in this Session',404);
 const hasMore=newest.length>limit;
 const messages=newest.slice(0,limit).reverse();
 const cursor=hasMore&&messages.length?messages[0].id:null;
 if(hasMore&&!uuid(cursor))throw problem('Transcript contains invalid message IDs',409);
 return {messages,paging:{limit,hasMore,nextCursor:cursor}};
}

export function contextWindow(filename,{limit=12,offset=0,roles='user'}={}){
 if(!Number.isInteger(limit)||limit<1||limit>30)throw problem('Context limit must be 1-30');
 if(!Number.isSafeInteger(offset)||offset<0||offset>100000)
  throw problem('Context offset must be 0-100000');
 if(!['user','assistant','both'].includes(roles))throw problem('Invalid context roles');
 const selected=[];let eligibleCount=0,latestId=null;
 for(const m of reverseMessages(filename)){
  if(latestId===null)latestId=m.id||null;
  if(!((roles==='both'&&['user','assistant'].includes(m.role))||m.role===roles))continue;
  if(typeof m.content!=='string'||!m.content.trim()||typeof m.id!=='string'||typeof m.createdAt!=='string')continue;
  if(m.role==='assistant'?m.status!=='complete':['error','interrupted','pending'].includes(m.status))continue;
  if(eligibleCount>=offset&&selected.length<limit)selected.push(m);
  eligibleCount++;
 }
 return {messages:selected.reverse(),eligibleCount,latestId};
}
