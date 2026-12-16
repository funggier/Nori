// Bounded lexical lookup of original transcript evidence; never runs external tools.
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function searchChatHistory({sessions,readMessages,query,sessionId=null,limit=8,before=null}){
 if(typeof query!=='string'||!query.trim()||query.length>200)throw fail('Provide a search phrase of 1–200 characters');
 if(!Number.isSafeInteger(limit)||limit<1||limit>12)throw fail('History search limit must be 1–12');
 if(before!==null&&(!sessionId||typeof before!=='string'))throw fail('A message cursor requires a Session ID');
 const selected=sessionId?sessions.filter(s=>s.id===sessionId):sessions;
 if(sessionId&&!selected.length)throw fail('Session not found in current SessionGroup',404);
 const normalize=s=>s.toLocaleLowerCase();
 const needle=normalize(query.trim()),results=[];
 let scanned=0,truncated=false,found=before===null;
 const deadline=Date.now()+400;
 for(const session of selected){
  for(const message of readMessages(session.id)){
   if(++scanned>20000||Date.now()>deadline){truncated=true;break;}
   if(!found){if(message.id===before)found=true;continue;}
   if(!['user','assistant'].includes(message.role)||typeof message.content!=='string')continue;
   const at=normalize(message.content).indexOf(needle);
   if(at<0)continue;
   const start=Math.max(0,at-250),end=Math.min(message.content.length,at+needle.length+350);
   results.push({sessionId:session.id,sessionTitle:session.title,messageId:message.id,role:message.role,
    status:message.status??null,createdAt:message.createdAt,
    excerpt:(start?'…':'')+message.content.slice(start,end)+(end<message.content.length?'…':'')});
   if(results.length>=limit){truncated=true;break;}
  }
  if(truncated)break;
 }
 if(!found&&!truncated)throw fail('History cursor not found',404);
 return {results,scanned:Math.min(scanned,20000),truncated,
  note:'Original historical messages from the current SessionGroup only. Assistant claims are not verified outcomes. Search is literal and bounded; absence of a match is not proof of absence.'};
}
