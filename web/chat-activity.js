const activityLabels={
  response_milestone:'ส่งคำตอบระหว่างทำงาน',
  work_checkpoint:'บันทึกจุดทำงาน',
  round_continued:'ทำต่อใน Session เดิม',
  process_stop:'หยุดโปรเซสของรอบนี้',
  external_intelligence:'กิจกรรมจาก External Intelligence',
  model_thinking:'ความคิดที่ Provider เปิดเผย',
  agent_step:'Agent step',provider_retry:'Provider retry',workflow_planned:'Workflow planned',
  workflow_checkpoint:'Workflow checkpoint',checking_evidence:'Checking evidence',
  task_evidence_confirmed:'Evidence confirmed',context_pressure:'Context pressure',
  suspension_state:'Execution state',suspension_checkpoint:'Execution checkpoint',
  work_checkpoint_error:'Checkpoint error'
};
const statusLabels={
  completed:'เสร็จแล้ว',recorded:'บันทึกแล้ว',paused:'พักไว้',failed:'พบข้อผิดพลาด',cancelled:'หยุดแล้ว',
  success:'สำเร็จ',unchanged:'ไม่มีการเปลี่ยนแปลง',proposed:'เตรียมใช้',
  termination_requested:'ส่งคำสั่งหยุดแล้ว',blocked:'ไม่ได้ส่งคำสั่ง',denied:'ไม่ได้รับอนุญาต',uncertain:'ยังยืนยันผลไม่ได้',tool_error:'เครื่องมือแจ้งข้อผิดพลาด',
  partial:'กำลังดำเนินการ',final:'บันทึกครบแล้ว',interrupted:'หยุดก่อนจบ'
};
const pageSize=60;
const maxVisible=180;

export function createChatActivity({api,notify}){
  const byId=id=>document.getElementById(id);
  const workspace=byId('chatWorkspace'),pane=byId('activityPane'),scroller=byId('activityScroll');
  const list=byId('activityEntries'),notices=byId('activityNotices'),prompts=byId('activityPrompts');
  const latest=byId('activityLatest'),older=byId('activityOlder'),toggle=byId('activityToggle');
  const thinkingHistory=byId('activityThinkingHistory'),thinkingOlder=byId('activityThinkingOlder');
  let thoughtBase=null,thoughtCursor=null,thoughtMore=false,thoughtLoading=false,thoughtInitialized=false,thoughts=new Map();
  const conversation=byId('conversationToggle'),split=byId('chatSplit');
  let scope=null,cursor=null,entries=new Map(),follow=true,newest=true,hasOlder=false,snapshot=null;
  const mobile=matchMedia('(max-width: 780px)');
  const storageKey='nori.chatLayout';
  let preference={visible:true,width:34};
  try{
    const stored=JSON.parse(localStorage.getItem(storageKey));
    if(stored&&typeof stored.visible==='boolean'&&Number.isFinite(stored.width))preference=stored;
  }catch{}
  const clamp=value=>Math.min(56,Math.max(24,value));
  function layout(){
    workspace.dataset.activity=mobile.matches?(pane.dataset.selected==='true'?'open':'closed'):
      preference.visible?'open':'closed';
    workspace.style.setProperty('--activity-width',clamp(preference.width)+'%');
    const open=workspace.dataset.activity==='open';
    toggle.setAttribute('aria-expanded',String(open));
    conversation.setAttribute('aria-pressed',String(!open));
    toggle.textContent=mobile.matches||!open?'งานของ Nori':'ซ่อนงานของ Nori';
    split.setAttribute('aria-valuenow',String(Math.round(clamp(preference.width))));
  }
  function save(){try{localStorage.setItem(storageKey,JSON.stringify(preference));}catch{}}
  function openPane(){
    pane.dataset.selected='true';
    if(!mobile.matches){preference.visible=true;save();}
    layout();
  }
  toggle.onclick=()=>{
    if(mobile.matches)pane.dataset.selected=pane.dataset.selected==='true'?'false':'true';
    else {preference.visible=!preference.visible;save();}
    layout();
    snap();
  };
  conversation.onclick=()=>{pane.dataset.selected='false';layout();};
  mobile.addEventListener('change',layout);
  layout();
  let resizing=false;
  split.onpointerdown=event=>{split.setPointerCapture(event.pointerId);resizing=true;event.preventDefault();};
  split.onpointermove=event=>{
    if(!resizing)return;
    const box=workspace.getBoundingClientRect();
    preference.width=clamp((box.right-event.clientX)/box.width*100);
    layout();
  };
  split.onlostpointercapture=()=>{resizing=false;save();};
  split.onkeydown=event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    preference.width=event.key==='Home'?24:event.key==='End'?56:
      clamp(preference.width+(event.key==='ArrowLeft'?3:-3));
    layout();save();
  };
  function snap(){if(follow)scroller.scrollTop=scroller.scrollHeight;}
  scroller.addEventListener('scroll',()=>{
    if(scroller.clientHeight)follow=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<=24;
  },{passive:true});
  function controls(){
    older.hidden=!hasOlder;
    latest.hidden=newest&&follow;
    byId('activityEmpty').hidden=entries.size>0||notices.childElementCount>0||prompts.childElementCount>0||
      !byId('activityAnalysis').hidden||byId('activityThinking').childElementCount>0||thoughts.size>0||thoughtMore;
    thinkingOlder.hidden=!thoughtMore;thinkingOlder.disabled=thoughtLoading;
  }
  scroller.addEventListener('scroll',controls,{passive:true});
  function add(item,anchor=null){
    if(item.event==='model_thinking'||entries.has(item.id))return;
    const row=document.createElement('article');
    row.className='activityEntry';
    row.tabIndex=-1;
    const heading=document.createElement('strong');
    const status=statusLabels[item.status]||item.status;
    const sourceLabel=item.source==='chatgpt-mcp'?'ChatGPT-MCP':item.provider?
      item.provider+(item.model?' · '+item.model:''):item.source||'';
    heading.textContent=(sourceLabel?sourceLabel+' · ':'')+(item.toolName?item.toolName:item.event==='turn_status'?status:
      activityLabels[item.event]||item.event);
    const time=document.createElement('time');
    if(item.createdAt){
      time.dateTime=item.createdAt;
      time.textContent=new Date(item.createdAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    }
    row.append(heading,time);
    const details=[item.toolName||item.event==='process_stop'?status:'',item.summary||'',Number.isInteger(item.round)?'รอบ '+item.round:'',
      Number.isInteger(item.exitCode)?'Exit code '+item.exitCode:''].filter(Boolean);
    if(details.length){
      const note=document.createElement('span');note.textContent=details.join(' · ');row.append(note);
    }
    if(item.messageId){
      const link=document.createElement('button');
      link.type='button';link.className='secondary compact';link.textContent='ดูข้อความ';
      link.onclick=()=>{
        pane.dataset.selected='false';layout();
        const target=document.querySelector('[data-message-id="'+CSS.escape(item.messageId)+'"]');
        if(target)target.scrollIntoView({block:'nearest'});
        else notify('ข้อความอยู่ในประวัติก่อนหน้านี้');
      };
      row.append(link);
    }
    entries.set(item.id,row);
    list.insertBefore(row,anchor);
  }
  function ingest(items){
    if(snapshot){
      for(const item of items)snapshot.arrivals.set(item.id,item);
      return;
    }
    for(const item of items){
      if(cursor!==null&&item.cursor<=cursor)continue;
      if(cursor===null&&item.id>0)hasOlder=true;
      cursor=item.cursor;
      if(!newest)continue;
      if(entries.size>=maxVisible){
        if(!follow){newest=false;continue;}
        const [id,node]=entries.entries().next().value;
        entries.delete(id);node.remove();hasOlder=true;
      }
      add(item);
    }
    controls();snap();
  }
  function resetHistory(){entries=new Map();list.replaceChildren();}
  function setScope(gid,sid){
    const base=gid&&sid?'/api/groups/'+gid+'/sessions/'+sid+'/activity':null;
    if(scope===base)return;
    scope=base;cursor=null;follow=true;newest=true;hasOlder=false;snapshot=null;
    resetHistory();notices.replaceChildren();prompts.replaceChildren();byId('activityThinking').replaceChildren();
    thoughtBase=gid&&sid?'/api/groups/'+gid+'/sessions/'+sid+'/messages':null;
    thoughtCursor=null;thoughtMore=false;thoughtLoading=false;thoughtInitialized=false;thoughts=new Map();thinkingHistory.replaceChildren();
    byId('activityAnalysis').hidden=true;
    controls();
  }
  async function loadLatest(){
    const base=scope;
    if(!base)return;
    if(snapshot)return;
    const request={arrivals:new Map()};
    snapshot=request;
    try{
      const batch=await api(base+'?limit='+pageSize);
      if(scope!==base||snapshot!==request)return;
      resetHistory();newest=true;follow=true;hasOlder=batch.hasMore;
      for(const item of batch.events)add(item);
      cursor=batch.events.at(-1)?.cursor??0;
    }finally{
      if(snapshot===request){
        snapshot=null;
        ingest([...request.arrivals.values()].sort((a,b)=>a.id-b.id));
      }
    }
  }
  async function sync(){
    const base=scope,after=cursor;
    if(!base||snapshot)return;
    if(after===null)return loadLatest();
    const batch=await api(base+'?after='+after+'&limit='+pageSize);
    if(scope!==base)return;
    ingest(batch.events);
  }
  older.onclick=async()=>{
    const first=entries.keys().next().value,base=scope;
    if(first===undefined||!base)return;
    older.disabled=true;
    try{
      const batch=await api(base+'?before='+first+'&limit='+pageSize);
      if(scope!==base)return;
      if(!batch.events.length){hasOlder=false;controls();return;}
      const anchor=list.firstElementChild;
      const anchorTop=anchor.getBoundingClientRect().top;
      newest=false;follow=false;hasOlder=batch.hasMore;
      for(const item of batch.events)add(item,anchor);
      // Preserve chronological order and the reader's position; bound the DOM.
      entries=new Map([...entries].sort((a,b)=>a[0]-b[0]));
      while(entries.size>maxVisible){
        const [id,node]=[...entries].at(-1);entries.delete(id);node.remove();
      }
      scroller.scrollTop+=anchor.getBoundingClientRect().top-anchorTop;
      controls();
    }catch(error){notify(error.message);}
    finally{older.disabled=false;}
  };
  latest.onclick=()=>loadLatest().catch(error=>notify(error.message));
  // Thinking is already saved with assistant messages. Reuse the paged
  // transcript, not a second log or an extra model-context source.
  function addThought(message){
    if(message?.role!=='assistant'||!message.thinking||thoughts.has(message.id))return;
    const panel=document.createElement('details');panel.className='modelThinking';
    const title=document.createElement('summary');
    const time=message.createdAt?new Date(message.createdAt).toLocaleString():'';
    title.textContent='ความคิดของโมเดล'+(time?' · '+time:'');
    const body=document.createElement('div');body.className='modelThinkingText';
    body.textContent=message.thinking;panel.append(title,body);
    thoughts.set(message.id,{panel,date:message.createdAt||''});
    // Insert before the next newer item without re-rendering expanded history.
    const next=[...thoughts.values()].filter(item=>item.panel!==panel&&item.date>(message.createdAt||''))
      .sort((a,b)=>a.date.localeCompare(b.date))[0];
    thinkingHistory.insertBefore(panel,next?.panel||null);
  }
  function ingestThinking(history){
    if(!thoughtBase)return;
    if(!thoughtInitialized){
      thoughtInitialized=true;
      thoughtCursor=history.paging?.nextCursor||null;thoughtMore=!!history.paging?.hasMore;
    }
    for(const message of history.messages||[])addThought(message);
    controls();snap();
  }
  function recordThinking(message){addThought(message);controls();snap();}
  thinkingOlder.onclick=async()=>{
    if(!thoughtBase||!thoughtCursor||thoughtLoading)return;
    const base=thoughtBase,first=thoughtCursor;
    thoughtLoading=true;controls();
    try{
      const batch=await api(base+'?limit=80&before='+encodeURIComponent(first));
      if(base!==thoughtBase||first!==thoughtCursor)return;
      const oldHeight=scroller.scrollHeight,top=scroller.scrollTop;
      for(const message of batch.messages||[])addThought(message);
      thoughtCursor=batch.paging?.nextCursor||null;thoughtMore=!!batch.paging?.hasMore;
      follow=false;scroller.scrollTop=top+scroller.scrollHeight-oldHeight;
    }catch(error){notify(error.message);}
    finally{if(base===thoughtBase){thoughtLoading=false;controls();}}
  };
  function notice(text){
    const item=document.createElement('div');
    item.className='agentEvent';item.textContent=text;
    notices.append(item);
    if(notices.childElementCount>12)notices.firstElementChild.remove();
    controls();snap();
  }
  function showAnalysis(current){
    const summary=byId('activityAnalysis');
    const ongoing=['analyzing','acting','consolidating'].includes(current?.phase);
    summary.hidden=!ongoing;
    if(ongoing)summary.textContent=current.analysis?.approach||
      (current.phase==='consolidating'?'กำลังบันทึก Understanding':'กำลังทำความเข้าใจข้อความ');
    controls();
  }
  async function reveal(id){
    openPane();
    if(!entries.has(id)){
      const base=scope;
      if(!base)return;
      const batch=await api(base+'?after='+id+'&limit='+pageSize);
      if(scope!==base)return;
      // The cursor at the beginning of the selected event replays it first.
      follow=false;newest=false;hasOlder=id>0;resetHistory();
      for(const item of batch.events)add(item);
      controls();
    }
    const target=entries.get(id);
    target?.scrollIntoView({block:'nearest'});
    target?.focus({preventScroll:true});
  }
  return {setScope,loadLatest,sync,ingest,notice,prompts,reveal,showAnalysis,snap,controls,openPane,ingestThinking,recordThinking};
}
