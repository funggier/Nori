// Real local Ollama qualification. Use ONLY a clean disposable Nori candidate.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const [base, candidateRoot]=process.argv.slice(2);
if(!base||!candidateRoot||!path.isAbsolute(candidateRoot))throw Error('Usage: node tests/live-qwen-scoped-root-qualification.mjs http://127.0.0.1:8891 <disposable candidate root>');
const host=new URL(base);
if(host.hostname!=='127.0.0.1'||!['8891','8890'].includes(host.port))throw Error('Use only authorized local test endpoint');
const health=await fetch(base+'/api/health').then(r=>r.json());
assert.equal(health.version,'0.46.0');
assert.equal(path.resolve(health.instanceRoot).toLowerCase(),path.resolve(candidateRoot).toLowerCase());
const request=async(url,method='GET',body)=>{
 const res=await fetch(base+url,{method,headers:{'content-type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const data=await res.json();if(!res.ok)throw Error(url+' '+res.status+' '+JSON.stringify(data).slice(0,250));return data;
};
const fixtureDir=path.join(candidateRoot,'Data','Qualification',crypto.randomUUID());
fs.mkdirSync(fixtureDir,{recursive:true});
const file=path.join(fixtureDir,'state.txt'),original='HEADER\r\nNORI_STATE=OLD\r\nFOOTER\r\n',expected='HEADER\r\nNORI_STATE=NEW\r\nFOOTER\r\n';
fs.writeFileSync(file,original,'utf8');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const {group}=await request('/api/groups','POST',{name:'Qwen scoped qualification '+new Date().toISOString()});
const gid=group.id,root=group.rootSessionId;assert.equal(group.sessionExecution,'scoped');assert.ok(root);
const groupUrl='/api/groups/'+gid,rootUrl=groupUrl+'/sessions/'+root;
await request(groupUrl+'/workspace','PUT',{expectedRevision:0,model:'qwen3.5:9b',contextWindow:16384,executionMode:'single',useTools:true});
await request(rootUrl,'PATCH',{model:'qwen3.5:9b',contextWindow:16384,useTools:true});
const {access}=await request(groupUrl+'/plugin-access');
await request(groupUrl+'/plugins/LocalComputer/mode','PUT',{expectedRevision:access.revision,mode:'allow',acknowledgedRisk:true});
const requestId=crypto.randomUUID(),start=performance.now();
const log={candidateRoot,base,gid,root,requestId,file,originalSha:hash(original),expectedSha:hash(expected),startedAt:new Date().toISOString()};
fs.writeFileSync(path.join(fixtureDir,'qualification.json'),JSON.stringify(log,null,2));
console.log('QUALIFICATION_START '+JSON.stringify(log));
const content='งานทดสอบ Nori Next: คุณเป็น Root ห้ามแก้ไฟล์เอง ให้เรียก nori_create_subagent สร้าง Child ชื่อ ExactEdit ใช้ model qwen3.5:9b และ useTools true จากนั้น nori_start_subagent ส่งงานแก้ไฟล์เพียงไฟล์เดียว '+file+' ให้ Child อ่านข้อมูลจริง เปลี่ยนเฉพาะ NORI_STATE=OLD เป็น NORI_STATE=NEW ด้วยเครื่องมือ edit_file แล้วอ่านกลับเพื่อตรวจว่า HEADER และ FOOTER และรูปแบบบรรทัดเดิมไม่เปลี่ยนและรายงาน SHA256/ผลที่ตรวจได้ ห้ามแก้หรือสร้างไฟล์อื่น ให้ Root ใช้ nori_wait_subagent รอผล Child จากนั้นอ่านผล วิเคราะห์ความน่าเชื่อถือ และตอบตามหลักฐานจริง ถ้าไม่สำเร็จอธิบายสาเหตุจริง ห้ามกล่าวว่าสำเร็จหรือทำแทน Child.';
const response=await fetch(base+rootUrl+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content,model:'qwen3.5:9b',useTools:true})});
if(!response.ok)throw Error('Root admission HTTP '+response.status+' '+(await response.text()).slice(0,250));
const events=fs.createWriteStream(path.join(fixtureDir,'root-stream.jsonl'),{flags:'a'});
const timer=setInterval(async()=>{
 try{
  const {sessions}=await request(groupUrl+'/sessions');
  const statuses=await Promise.all(sessions.map(async s=>{const p=await request(groupUrl+'/sessions/'+s.id+'/chat/pending');return {sid:s.id,title:s.title,status:s.status,requestId:p.activeChat?.requestId??null};}));
  console.log('LIVE '+JSON.stringify({elapsedSec:Math.round((performance.now()-start)/1000),statuses,sha:hash(fs.readFileSync(file))}));
 }catch(error){console.log('POLL_ERROR '+error.message);}
},30000);
let buffer='',lastStatus;
try{
 const reader=response.body.getReader(),decoder=new TextDecoder();
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  buffer+=decoder.decode(value,{stream:true});let i;
  while((i=buffer.indexOf('\n\n'))>=0){
   const block=buffer.slice(0,i);buffer=buffer.slice(i+2);
   const event=block.split('\n').find(l=>l.startsWith('event: '))?.slice(7);
   if(!event)continue;
   const raw=block.split('\n').find(l=>l.startsWith('data: '))?.slice(6);
   let data={};try{data=JSON.parse(raw);}catch{}
   // Keep exact event metadata but exclude transient model thinking.
   const safe={event,at:new Date().toISOString(),...(event==='thinking'||event==='token'?{}:{data})};
   events.write(JSON.stringify(safe)+'\n');
   if(['start','response_milestone','done','failed','paused','understanding_warning','error','activity'].includes(event)&&
      (event!=='activity'||data.event==='subagent_control'))console.log('EVENT '+JSON.stringify({event,status:data.status,operation:data.operation,targetSessionId:data.targetSessionId,requestId:data.childRequestId,reason:data.reason,notice:data.message}));
   if(['done','paused','failed'].includes(event))lastStatus=event;
  }
 }
}finally{clearInterval(timer);await new Promise(r=>events.end(r));}
const ticket=(await request(groupUrl+'/chat/requests/'+requestId)).ticket;
const {sessions}=await request(groupUrl+'/sessions');
const children=sessions.filter(s=>s.sessionRole==='child');
const evidence=[];
for(const session of [sessions.find(s=>s.id===root),...children]){
 const u=groupUrl+'/sessions/'+session.id;
 const [{messages},{record},{lifecycle}]=await Promise.all([request(u+'/messages?limit=80'),request(u+'/understanding/versioned'),request(u+'/understanding/lifecycle')]);
 evidence.push({sessionId:session.id,title:session.title,role:session.sessionRole,status:session.status,revision:record.revision,
   messages:messages.map(m=>({id:m.id,role:m.role,status:m.status,content:m.content,delegatedBySessionId:m.delegatedBySessionId,modelRoundUsage:m.modelRoundUsage,modelRoundTimings:m.modelRoundTimings,modelAuxiliaryGenerations:m.modelAuxiliaryGenerations})),effects:lifecycle.recent,unresolved:lifecycle.unresolved});
}
const final={...log,elapsedMs:Math.round(performance.now()-start),lastStatus,ticketStatus:ticket.status,childCount:children.length,actualSha:hash(fs.readFileSync(file)),evidence};
fs.writeFileSync(path.join(fixtureDir,'result.json'),JSON.stringify(final,null,2));
console.log('QUALIFICATION_RESULT '+JSON.stringify({ticketStatus:final.ticketStatus,childCount:final.childCount,actualSha:final.actualSha,expectedSha:final.expectedSha,elapsedMs:final.elapsedMs,fixtureDir}));
assert.equal(ticket.status,'completed');
assert.ok(children.length>0,'Root must delegate to actual child');
assert.equal(final.actualSha,final.expectedSha);
assert.ok(evidence.slice(1).some(x=>x.messages.some(m=>m.delegatedBySessionId===root)&&x.effects.some(e=>e.toolName==='edit_file'&&e.status==='succeeded')),'Child actual edit evidence must be attributed');
assert.ok(evidence.every(x=>x.unresolved.length===0));
console.log('QWEN_SCOPED_ROOT_QUALIFICATION_PASS');
