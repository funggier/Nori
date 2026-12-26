// Real post-fix read-only Root continuation on the relocated qualification instance.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import assert from 'node:assert/strict';
const [base,rootDir]=process.argv.slice(2);
if(base!=='http://127.0.0.1:8891'||!rootDir||!path.isAbsolute(rootDir))throw Error('Use only disposable local qualification instance 8891');
const req=async(url,method='GET',value)=>{const r=await fetch(base+url,{method,headers:{'content-type':'application/json'},...(value?{body:JSON.stringify(value)}:{})});const d=await r.json();if(!r.ok)throw Error(url+' '+r.status+' '+JSON.stringify(d).slice(0,250));return d;};
const health=await req('/api/health');assert.equal(health.version,'0.46.0');assert.equal(path.resolve(health.instanceRoot).toLowerCase(),path.resolve(rootDir).toLowerCase());
const group='46abf65a-c0b1-4fbc-ba4a-efe761536e92',root='9fc9934b-f390-4f65-9f37-ba55b3897c85',child='761ccdf2-7fcb-48f9-ac0c-1ca73d43449c',childRequest='e3eb46cd-7373-4373-9701-c72ec61d5de0';
const g='/api/groups/'+group,rootUrl=g+'/sessions/'+root,childUrl=g+'/sessions/'+child;
const fixture=path.join(rootDir,'Data','Qualification','ec437bd8-46a5-4281-82a6-6bc9e843025d');
const expected='ab0b50f4ca77f08adcf47610f39e5293c31aa3069562038e5b1d5056025e63ca';
const hash=()=>crypto.createHash('sha256').update(fs.readFileSync(path.join(fixture,'state.txt'))).digest('hex');
assert.equal(hash(),expected);const oldChild=(await req(g+'/chat/requests/'+childRequest)).ticket;assert.equal(oldChild.status,'completed');
const childMessages=(await req(childUrl+'/messages?limit=80')).messages;assert.ok(childMessages.some(x=>x.role==='assistant'&&x.content?.includes(expected)));
const pending=await req(rootUrl+'/chat/pending');assert.ok(!pending.activeChat,'Root must be idle');
const requestId=crypto.randomUUID(),start=performance.now();
const content='ตรวจสอบผลจริงของ Child เดิมโดยใช้ nori_read_subagent ด้วย sessionId '+child+' และ requestId '+childRequest+' อ่านสถานะ ticket และรายงานล่าสุดจาก Child เท่านั้น แล้วตอบสั้น ๆ ว่างานจบหรือไม่และค่า SHA256 ที่ Child รายงานเป็นเท่าไร ห้ามแก้ไฟล์ ห้ามสร้าง Child ใหม่ และไม่ต้องตรวจซ้ำหรือทำงานเดิมอีก';
console.log('FOLLOWUP_START '+JSON.stringify({group,root,child,childRequest,requestId,expected,rootDir}));
const response=await fetch(base+rootUrl+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,content,model:'qwen3.5:9b',useTools:true,thinkMode:'off'})});if(!response.ok)throw Error('Admission '+response.status+' '+(await response.text()).slice(0,200));
const events=[];let buffer='';const reader=response.body.getReader(),decoder=new TextDecoder();
const log=fs.createWriteStream(path.join(fixture,'root-followup-'+requestId+'.jsonl'));const timer=setInterval(()=>console.log('FOLLOWUP_LIVE '+JSON.stringify({elapsedSec:Math.round((performance.now()-start)/1000),sha:hash(),events:events.length})),30000);
try{for(;;){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let i;while((i=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,i);buffer=buffer.slice(i+2);const event=block.split('\n').find(l=>l.startsWith('event: '))?.slice(7);if(!event)continue;let data={};try{data=JSON.parse(block.split('\n').find(l=>l.startsWith('data: '))?.slice(6)||'{}')}catch{}
const safe={event,at:new Date().toISOString(),...(!['thinking','token'].includes(event)?{data}:{})};events.push(safe);log.write(JSON.stringify(safe)+'\n');if(['agent_step','provider_retry','done','failed','paused'].includes(event))console.log('FOLLOWUP_EVENT '+JSON.stringify({event,toolName:data.toolName,status:data.status,reason:data.reason}));}}}finally{clearInterval(timer);await new Promise(r=>log.end(r));}
const ticket=(await req(g+'/chat/requests/'+requestId)).ticket;
const messages=(await req(rootUrl+'/messages?limit=80')).messages;const assistant=messages.find(m=>m.id===ticket.assistantId)||messages.filter(m=>m.role==='assistant').at(-1);
const sessions=(await req(g+'/sessions')).sessions;
const lifecycle=(await req(rootUrl+'/understanding/lifecycle')).lifecycle;
const result={requestId,ticketStatus:ticket.status,assistantContent:assistant?.content,actualSha:hash(),expected,rootObserved:events.some(e=>e.event==='agent_step'&&e.data?.toolName==='nori_read_subagent'&&e.data?.status==='observed'),falseRetry:events.some(e=>e.event==='provider_retry'&&e.data?.reason==='unattempted_requested_evidence'),childCount:sessions.filter(s=>s.sessionRole==='child').length,unresolved:lifecycle.unresolved.length,rounds:assistant?.modelRoundTimings?.length??null,elapsedMs:Math.round(performance.now()-start)};
fs.writeFileSync(path.join(fixture,'root-followup-result-'+requestId+'.json'),JSON.stringify(result,null,2));console.log('FOLLOWUP_RESULT '+JSON.stringify(result));assert.equal(result.ticketStatus,'completed');assert.ok(result.rootObserved);assert.equal(result.falseRetry,false);assert.equal(result.actualSha,expected);assert.equal(result.childCount,1);assert.equal(result.unresolved,0);assert.ok(result.assistantContent?.includes(expected),'Root final reply must contain observed child SHA');console.log('QWEN_ROOT_EVIDENCE_FOLLOWUP_PASS');
