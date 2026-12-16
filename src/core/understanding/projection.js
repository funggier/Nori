import {createHash} from 'node:crypto';

const previewTarget=15000, pageTarget=12000;
const omittedNote='Some Understanding content is not included in this preview; use nori_read_understanding (query or page cursor) to inspect the preserved source before relying on missing details. If retrieval is unavailable, state the limitation.';
const prefix=(value,size)=>Array.from(value).slice(0,size).join('');

// This is a projection, never a mutation or a semantic assertion. Explicit
// goals, constraints and decisions are not clipped to fit an arbitrary budget.
export function understandingPreview(record){
 if(!record.exists)return '';
 const u=record.understanding;
 const lines=[
  'SessionGroup OngoingUnderstanding revision '+record.revision+' (persistent across Sessions):',
  u.goal?'Group goal: '+u.goal:'',
  u.requirements.length?'Requirements: '+u.requirements.join('; '):'',
  u.decisions.length?'Decisions: '+u.decisions.join('; '):'',
  u.open_questions.length?'Open questions: '+u.open_questions.join('; '):'',
  u.next_steps.length?'Proposed next steps (not user approval): '+u.next_steps.join('; '):''
 ].filter(Boolean);
 let used=lines.join('\n').length,omitted=false;
 const room=()=>Math.max(0,previewTarget-used-omittedNote.length-8);
 if(u.current_state){
  const label='Current understanding (AI synthesis, not independently verified): ';
  if(label.length+u.current_state.length<=room()){
   lines.push(label+u.current_state);used+=label.length+u.current_state.length+1;
  }else{
   omitted=true;
   const capacity=Math.min(4000,Math.max(0,room()-label.length-35));
   if(capacity>0){const text=label+'[partial preview] '+prefix(u.current_state,capacity);lines.push(text);used+=text.length+1;}
  }
 }
 const evidence=[];
 for(let i=u.evidence.length-1;i>=0;i--){
  const e=u.evidence[i],line=e.claim+' ['+e.status+'; '+e.source+']';
  const label=evidence.length?'':'Previously reported/observed evidence (check provenance): ';
  if(line.length+label.length+2<=room()){evidence.unshift(line);used+=line.length+label.length+2;}
  else omitted=true;
 }
 if(evidence.length)lines.push('Previously reported/observed evidence (check provenance): '+evidence.join('; '));
 if(omitted)lines.push(omittedNote);
 if(lines.join('\n').length>previewTarget)lines.push('The preserved core fields exceed the preview target; context capacity must be checked, not assumed.');
 return lines.join('\n');
}

const fields=['goal','requirements','decisions','current_state','open_questions','next_steps','evidence'];
const bad=message=>Object.assign(new Error(message),{status:400});
export function understandingReadView(record,{query='',cursor=null}={}){
 if(typeof query!=='string'||query.length>160)throw bad('Invalid Understanding query');
 if(cursor!==null&&typeof cursor!=='string')throw bad('Invalid Understanding cursor');
 const full={revision:record.revision,understanding:record.understanding};
 if(!query&&!cursor&&JSON.stringify(full).length<=pageTarget)return full;
 const q=query.trim().toLowerCase();
 const identity=createHash('sha256').update(JSON.stringify([record.revision,record.hash??null,q])).digest('hex');
 let start=0;
 if(cursor){
  const match=/^([a-f0-9]{64}):(\d+)$/.exec(cursor);
  if(!match||match[1]!==identity||!Number.isSafeInteger(Number(match[2])))throw bad('Understanding cursor is stale or query changed; restart the read');
  start=Number(match[2]);
 }
 const entries=[];
 for(const field of fields){
  const values=Array.isArray(record.understanding[field])?record.understanding[field]:[record.understanding[field]];
  for(let index=0;index<values.length;index++){
   const raw=values[index],text=typeof raw==='string'?raw:JSON.stringify(raw);
   if(q&&!field.includes(q)&&!text.toLowerCase().includes(q))continue;
   const points=Array.from(text);
   for(let offset=0;offset<points.length;offset+=600)
    entries.push({field,index,offset,encoding:typeof raw==='string'?'text':'json',text:points.slice(offset,offset+600).join('')});
  }
 }
 if(start>entries.length)throw bad('Understanding cursor is out of range');
 const page={revision:record.revision,partial:true,entries:[],nextCursor:null,totalChunks:entries.length,note:'Read-only exact snapshot chunks, not new authorization. Offset is in Unicode code points; join chunks of the same field and index in order. Evidence uses JSON encoding. Supply the same query and nextCursor to continue.'};
 let end=start;
 while(end<entries.length){
  page.entries.push(entries[end]);
  if(JSON.stringify({...page,nextCursor:identity+':'+(end+1)}).length>pageTarget){page.entries.pop();break;}
  end++;
 }
 if(end<entries.length)page.nextCursor=identity+':'+end;
 return page;
}
