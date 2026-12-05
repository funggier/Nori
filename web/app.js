const $ = id => document.getElementById(id);
const state = {groups:[], sessionLists:new Map(), groupId:null, sessionId:null, taskId:null, taskGroupId:null, models:[], unavailableModels:[], providers:[], modelProvider:'ollama', online:false, busy:false, chatStopUrl:null, chatAttemptId:null, stopPending:false, expanded:new Set(), refreshTimer:null, messagePage:null,viewReady:false,preferredModel:''};
const ui = {groups:$('groups'), messages:$('messages'), empty:$('empty'), input:$('messageInput'), send:$('sendBtn'), select:$('modelSelect'), toast:$('toast')};
async function api(url, method='GET', body) {
  const response = await fetch(url, {method, headers: body ? {'Content-Type':'application/json'} : undefined, body: body ? JSON.stringify(body) : undefined});
  let data = {};
  try { data = await response.json(); } catch { throw new Error('Invalid server response (' + response.status + ')'); }
  if (!response.ok) throw Object.assign(new Error(data.error || 'HTTP ' + response.status),{status:response.status});
  return data;
}
function toast(message) {
  ui.toast.textContent = message;
  ui.toast.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {ui.toast.style.display = 'none';}, 4300);
}
function btn(label, className, action, title) {
  const el = document.createElement('button'); el.type = 'button'; el.textContent = label; el.className = className; if(title) el.title = title;
  el.addEventListener('click',action); return el;
}
function input(label, value='', long=false) {
  const wrapper = document.createElement('label'); wrapper.textContent = label;
  const el = document.createElement(long ? 'textarea' : 'input');
  if (!long) el.type='text'; el.value=value;
  wrapper.append(el); return {wrapper,el};
}
function openModal(title, setup, saveAction=null, saveLabel='บันทึก') {
  const d = $('dialog'), content = $('dialogContent');
  content.replaceChildren();
  $('dialogTitle').textContent = title; $('dialogSave').textContent = saveLabel;
  $('dialogSave').classList.toggle('hidden',!saveAction);
  setup(content);
  $('dialogForm').onsubmit = async event => {
    event.preventDefault(); if(!saveAction) {d.close();return;}
    try { $('dialogSave').disabled=true; await saveAction(); d.close(); }
    catch(e) {toast(e.message);} finally {$('dialogSave').disabled=false;}
  };
  if (!d.open)d.showModal();
  if(!d.contains(document.activeElement))$('dialogClose').focus();
  d.scrollTop=0;
}
$('dialogClose').onclick = () => $('dialog').close();
$('dialogCancel').onclick = () => $('dialog').close();
$('openSidebar').onclick = () => $('sidebar').classList.add('visible');
$('closeSidebar').onclick = () => $('sidebar').classList.remove('visible');
function closeSidebar() { $('sidebar').classList.remove('visible'); }
function escapeTime(value) { return value ? new Date(value).toLocaleString('th-TH', {dateStyle:'short', timeStyle:'short'}) : ''; }
const providerName=id=>state.providers.find(item=>item.id===id)?.label||
  ({ollama:'Ollama',openrouter:'OpenRouter',opencode:'OpenCode'})[id]||id;
const modelCountText=({modelCount,unavailableModelCount})=>modelCount+' โมเดล'+
  (unavailableModelCount?' · '+unavailableModelCount+' รุ่นฟรีเฉพาะแอป OpenCode':'');
function enableControls() {
  const ready = state.viewReady;
  const selected=state.models.find(model=>model.id===ui.select.value);
  const modelAvailable=!!selected;
  ui.input.disabled=!ready;
  $('modelProvider').disabled=!ready||state.busy||!state.providers.length;
  const canBrowseModels=[...state.models,...state.unavailableModels].some(model=>model.provider===state.modelProvider);
  ui.select.disabled=!ready||state.busy||!canBrowseModels;
  $('thinkMode').disabled=!ready||state.busy||selected?.reasoningAvailable===false;
  const tools=$('agentTools');
  tools.disabled=!ready||state.busy||selected?.toolsAvailable===false;
  tools.closest('label').title=selected?.toolsAvailable===false?'โมเดลนี้ไม่รองรับ Tools':
    'ให้ Nori ใช้เครื่องมือตามสิทธิ์ของ Workspace';
  const label=state.busy?'หยุดการตอบ':'ส่งข้อความ';
  ui.send.textContent=state.busy?'':'↑';
  ui.send.classList.toggle('is-stop',state.busy);
  ui.send.setAttribute('aria-label',label);
  ui.send.title=label;
  ui.send.disabled=state.stopPending||(state.busy?!state.chatStopUrl:
    !ready||!state.online||!modelAvailable||!ui.input.value.trim());
  $('workspaceMenu').disabled = !ready || !state.groupId || state.busy;
  $('taskInChat').disabled = state.busy;
}
function createMessage(role, content='', model='', status='', trace=[], before=null) {
  const root = document.createElement('div'); root.className='message '+role+(status==='interrupted'?' interrupted':'');
  const bubble=document.createElement('div');bubble.className='bubble';bubble.textContent=content;
  const meta=document.createElement('div');meta.className='msgMeta'; meta.textContent=(role==='assistant'?('Nori'+(model?' · '+model:'')):'You')+(status==='interrupted'?' · Interrupted':'');
  root.append(bubble,meta);
  if(Array.isArray(trace)&&trace.length){
    const actions=document.createElement('div');actions.className='msgMeta';
    actions.textContent='Tools: '+trace.map(t=>t.toolName+' ('+t.status+')').join(' · ');
    root.append(actions);
  }
  if(before)ui.messages.insertBefore(root,before);else ui.messages.append(root);
  return bubble;
}
function scrollBottom() {$('chatArea').scrollTop=$('chatArea').scrollHeight;}
const loadOlder=btn('Load earlier messages','secondary',()=>loadEarlierMessages());
loadOlder.id='loadOlderMessages';
loadOlder.style.cssText='display:none;margin:9px auto 5px;min-height:30px;max-width:220px;font-size:12px';
$('chatArea').insertBefore(loadOlder,ui.messages);
function showOlderButton(){
 loadOlder.style.display=state.messagePage?.hasMore?'block':'none';
 loadOlder.disabled=!!state.messagePage?.loading;
 loadOlder.textContent=state.messagePage?.loading?'Loading history...':'Load earlier messages';
}
async function loadEarlierMessages(){
 const page=state.messagePage,g=state.groupId,s=state.sessionId;
 if(!page?.hasMore||page.loading||!page.cursor)return;
 page.loading=true;showOlderButton();
 const area=$('chatArea'),previousHeight=area.scrollHeight,previousTop=area.scrollTop;
 try{
  const batch=await api('/api/groups/'+g+'/sessions/'+s+'/messages?limit=80&before='+encodeURIComponent(page.cursor));
  if(state.groupId!==g||state.sessionId!==s||state.messagePage!==page)return;
  const anchor=ui.messages.firstElementChild;
  for(const item of batch.messages)
   createMessage(item.role,item.content,item.model,item.status,item.agentTrace,anchor);
  page.cursor=batch.paging.nextCursor;
  page.hasMore=batch.paging.hasMore;
  // Hold the same visible line in place when older messages are prepended.
  area.scrollTop=previousTop+(area.scrollHeight-previousHeight);
 }catch(e){if(state.messagePage===page)toast(e.message);}
 finally{if(state.messagePage===page){page.loading=false;showOlderButton();}}
}
async function refreshGroups({selectFirst=true}={}) {
  const results = await api('/api/groups');
  state.groups = results.groups;
  const previous = state.groupId;
  if (selectFirst && !previous && state.groups.length) state.groupId=state.groups[0].id;
  if (state.groupId && !state.groups.some(g=>g.id===state.groupId)) {state.groupId=state.groups[0]?.id||null;state.sessionId=null;}
  const rows = await Promise.all(state.groups.map(g=>api('/api/groups/'+g.id+'/sessions').then(v=>[g.id,v.sessions])));
  state.sessionLists=new Map(rows);
  if(state.groupId){
    const sessions=state.sessionLists.get(state.groupId)||[];
    if(!sessions.some(session=>session.id===state.sessionId))state.sessionId=sessions[0]?.id||null;
  }
  renderSidebar();
  updateHeader();
  enableControls();
}
function renderSidebar() {
  ui.groups.replaceChildren();
  for(const group of state.groups) {
    const section=document.createElement('div');section.className='groupSection';
    const row=document.createElement('div');row.className='groupRow';
    const isExpanded=state.expanded.has(group.id);
    const disclosure=btn(isExpanded?'⌄':'›','icon',()=>{ if(state.expanded.has(group.id))state.expanded.delete(group.id);else state.expanded.add(group.id);renderSidebar();},'ประวัติ Session');
    disclosure.classList.add('sessionDisclosure');
    disclosure.setAttribute('aria-label','ประวัติ Session ของ '+group.name);
    disclosure.setAttribute('aria-expanded',String(isExpanded));
    row.append(disclosure);
    const title=btn(group.name,'groupTitle',()=>openGroup(group.id),'เปิด SessionGroup');
    if(state.groupId===group.id)title.setAttribute('aria-current','true');
    row.append(title);
    section.append(row);
    if(isExpanded) {
      const sessions=document.createElement('div');sessions.className='groupSessions';
      for(const session of state.sessionLists.get(group.id)||[]) {
        const item=btn('◌  '+session.title,'sessionItem'+(state.sessionId===session.id&&state.groupId===group.id?' active':''),()=>selectSession(group.id,session.id));
        item.title=session.title;
        const sessionRow=document.createElement('div');sessionRow.className='sessionRow';
        sessionRow.append(item,btn('🗑','icon destructiveIcon',()=>confirmDeleteSession(group.id,session.id),'ลบ Session ถาวร'));
        sessions.append(sessionRow);
      }
      sessions.append(btn('＋  New Session','sessionItem newSession',()=>newSession(group.id)));
      section.append(sessions);
    }
    ui.groups.append(section);
  }
  if (!state.groups.length) {
    const p=document.createElement('p');p.style.cssText='color:#9ba5ae;font-size:12px;padding:10px 13px;line-height:1.7';
    p.textContent='ยังไม่มี SessionGroup';ui.groups.append(p);
  }
}
// Display the persisted Ollama-native prompt count used by Core rollover.
// Last invocation's input context; never a cumulative total of all messages.
let contextViewKey='',contextRequestId=0;
const contextNumber=value=>Number(value).toLocaleString('en-US');
const contextWindowLabel=source=>({ollama_active_runtime:'ขนาดที่ Ollama โหลดจริง',
 openrouter_model_catalog:'ขนาดตามรายการโมเดล OpenRouter',
 opencode_model_catalog:'ขนาดตามรายการโมเดล OpenCode',operator_requested:'ขนาดที่ตั้งไว้ใน Workspace'})[source];
function renderContextUsage(usage){
 const control=$('contextUsage'),label=$('contextUsageText'),fill=$('contextUsageFill');
 control.classList.remove('near','over');
 if(!usage||!Number.isInteger(usage.promptTokens)||usage.promptTokens<0){
  label.textContent='Context —';fill.style.width='0%';
  control.title='ยังไม่มี Prompt Tokens ที่โมเดลรายงานสำหรับ Session นี้';
 }else{
  const hasWindow=Number.isInteger(usage.windowTokens)&&usage.windowTokens>=1024;
  const percent=hasWindow?usage.promptTokens/usage.windowTokens*100:null;
  label.textContent=hasWindow?
   'Context '+contextNumber(usage.promptTokens)+' / '+contextNumber(usage.windowTokens)+' · '+percent.toFixed(1)+'%':
   'Context '+contextNumber(usage.promptTokens)+' tokens';
  fill.style.width=hasWindow?Math.min(100,Math.max(0,percent))+'%':'0%';
  if(percent!==null&&percent>=100)control.classList.add('over');
  else if(percent!==null&&percent>=85)control.classList.add('near');
  control.title='Prompt ล่าสุดจาก '+providerName(usage.provider||'ollama')+' · '+contextNumber(usage.promptTokens)+' tokens'+
   (hasWindow?' / Context '+contextNumber(usage.windowTokens)+' ('+
     contextWindowLabel(usage.windowSource)+')':' · ไม่ทราบขนาด Context')+
   ' · ไม่ใช่ยอด Token สะสม';
 }
 control.setAttribute('aria-label',control.title+' · เปิดรายละเอียด Context');
}
async function refreshContextUsage(gid,sid){
 const seq=++contextRequestId;
 if(!gid||!sid)return;
 const result=await api('/api/groups/'+gid+'/sessions/'+sid+'/context');
 if(seq!==contextRequestId||state.groupId!==gid||state.sessionId!==sid)return;
 renderContextUsage(result.nativeUsage);
}
$('contextUsage').onclick=()=>openContextBudget();
function updateHeader() {
  const group=state.groups.find(g=>g.id===state.groupId);
  const session=(state.sessionLists.get(state.groupId)||[]).find(s=>s.id===state.sessionId);
  $('crumbGroup').textContent=group?.name||'Nori';
  $('crumbSession').textContent=session?.title||'';
  $('topbar').classList.toggle('hasSession',!!session);
  const key=session?state.groupId+':'+session.id:'';
  $('contextUsage').classList.toggle('hidden',!key);
  if(contextViewKey!==key){
   contextViewKey=key;contextRequestId++;renderContextUsage(null);
  }
}
async function openGroup(gid) {
  if(state.busy){toast('กรุณาหยุดหรือรอข้อความปัจจุบันก่อนเปลี่ยน Session');return;}
  state.groupId=gid;
  state.sessionId=(state.sessionLists.get(gid)||[])[0]?.id||null;
  renderSidebar();updateHeader();await showSession();closeSidebar();
}
async function selectSession(gid,sid) {
  if(state.busy){toast('กรุณาหยุดหรือรอข้อความปัจจุบันก่อนเปลี่ยน Session');return;}
  state.groupId=gid;state.sessionId=sid;state.expanded.add(gid);
  renderSidebar();updateHeader();await showSession();closeSidebar();
}
function setComposerModel(preferred='',provider='ollama'){
  const known=state.models.find(model=>model.id===preferred);
  state.preferredModel=preferred;
  state.modelProvider=known?.provider||state.providers.find(item=>preferred.startsWith(item.id+'://'))?.id||provider;
  $('modelProvider').value=state.modelProvider;
  const available=state.models.filter(model=>model.provider===state.modelProvider);
  const unavailable=state.unavailableModels.filter(model=>model.provider===state.modelProvider);
  const placeholder=document.createElement('option');
  placeholder.value='';placeholder.disabled=true;
  placeholder.textContent=available.length?'เลือกโมเดล':'ไม่มีโมเดลให้เลือก';
  ui.select.replaceChildren(placeholder);
  for(const model of available){
    const option=document.createElement('option');
    option.value=model.id;option.textContent=model.name;
    ui.select.append(option);
  }
  if(unavailable.length){
    const group=document.createElement('optgroup');
    group.label='ฟรี · ใช้ในแอป OpenCode';
    for(const model of unavailable){
      const option=document.createElement('option');
      option.value=model.id;option.textContent=model.name;option.title=model.reason;
      option.disabled=true;group.append(option);
    }
    ui.select.append(group);
  }
  if(preferred&&!known&&!unavailable.some(model=>model.id===preferred)){
    const option=document.createElement('option');
    option.value=preferred;option.textContent=preferred.replace(/^[a-z]+:\/\//,'')+' · ใช้งานไม่ได้';
    option.disabled=true;ui.select.append(option);
  }
  ui.select.value=preferred||(state.modelProvider==='ollama'?available[0]?.id||'':'');
  const connection=state.providers.find(item=>item.id===state.modelProvider),name=providerName(state.modelProvider);
  $('connectionDot').className='dot '+(connection?.online?'online':'offline');
  $('connectionText').textContent=connection?.online?name+' เชื่อมต่อแล้ว · '+modelCountText(connection):
    name+' · '+(connection?.error||connection?.reason||'ยังไม่เชื่อมต่อ');
}
function applyComposerPolicy(policy={}){
  $('thinkMode').value=policy.thinkMode||'auto';
  $('agentTools').checked=policy.useTools!==false;
  setComposerModel(policy.model);
}
async function showSession() {
  const g=state.groupId,s=state.sessionId;
  const current=()=>g===state.groupId&&s===state.sessionId;
  state.viewReady=false;enableControls();
  state.messagePage=null;showOlderButton();
  ui.messages.replaceChildren();
  ui.empty.style.display='flex';
  if(state.taskId&&state.taskGroupId!==g){state.taskId=null;state.taskGroupId=null;}
  updateTaskButton();
  try {
    if(!s){
      const policy=g?(await api('/api/groups/'+g+'/workspace')).workspace:{};
      if(!current())return;
      applyComposerPolicy(policy);
    }else{
      const base='/api/groups/'+g+'/sessions/'+s;
      const [details,history,waiting]=await Promise.all([
        api(base),api(base+'/messages?limit=80'),api(base+'/chat/pending')
      ]);
      const continuation=details.session.handoff?.provenance?.kind==='live_task_continuation'&&!history.paging?.hasMore?
        await api(base+'/continuation-source').catch(()=>null):null;
      if(!current())return;
      if(!state.taskId&&details.session.handoff?.taskId&&details.session.handoff.provenance?.automaticTask!==true){
        state.taskId=details.session.handoff.taskId;state.taskGroupId=g;updateTaskButton();
      }
      applyComposerPolicy(details.session);
      if(continuation?.message)createMessage('user',continuation.message.content);
      for(const m of history.messages)createMessage(m.role,m.content,m.model,m.status,m.agentTrace);
      state.messagePage={cursor:history.paging?.nextCursor||null,hasMore:!!history.paging?.hasMore,loading:false};
      showOlderButton();
      if(history.messages.length||waiting.pending||continuation?.message){ui.empty.style.display='none';scrollBottom();}
      if(details.session.status==='running')toast('Session กำลังประมวลผลที่ Core');
      if(waiting.pending)showApproval(g,s,waiting.pending);
    }
    state.viewReady=true;
  }catch(e){if(current())toast(e.message);}
  finally{
   if(current()){
    enableControls();
    if(s)refreshContextUsage(g,s).catch(()=>{if(current())renderContextUsage(null);});
   }
  }
}
async function newSession(groupId) {
  if(state.busy){toast('กรุณารอข้อความปัจจุบันก่อนสร้าง Session');return;}
  try {
    const r=await api('/api/groups/'+groupId+'/sessions','POST',{title:'New Session',model:state.models.find(model=>model.provider==='ollama')?.id||''});
    state.groupId=groupId;state.sessionId=r.session.id;state.expanded.add(groupId);
    await refreshGroups({selectFirst:false});await showSession();closeSidebar();
  }catch(e){toast(e.message);}
}
$('addGroup').onclick=()=>openModal('New SessionGroup',c=>{
  const name=input('ชื่อกลุ่ม');name.el.id='groupName';name.el.maxLength=100;
  const goal=input('เป้าหมายของกลุ่ม (ไม่บังคับ)','',true);goal.el.id='groupGoal'; c.append(name.wrapper,goal.wrapper);name.el.focus();
},async()=>{
  const group=(await api('/api/groups','POST',{name:$('groupName').value,goal:$('groupGoal').value})).group;
  state.groupId=group.id;state.sessionId=null;
  await refreshGroups({selectFirst:false});await showSession();closeSidebar();
  setTimeout(()=>ui.input.focus(),0);
});
function showDeletePrompt({title,description,confirmText,action,buttonLabel}){
  if(state.busy){toast('กรุณาหยุดหรือรอการทำงานปัจจุบันก่อนลบ');return;}
  openModal(title,content=>{
    const warning=document.createElement('p');warning.className='deleteWarning';warning.textContent=description;
    const confirm=input('พิมพ์ชื่อให้ตรงเพื่อยืนยันการลบถาวร: '+confirmText);
    confirm.el.id='deleteConfirmation';confirm.el.autocomplete='off';confirm.el.spellcheck=false;
    content.append(warning,confirm.wrapper);confirm.el.focus();
  },async()=>{
    if($('deleteConfirmation').value!==confirmText)throw new Error('กรุณาพิมพ์ชื่อให้ตรงก่อนลบ');
    await action(confirmText);
  },buttonLabel);
}
function confirmDeleteSession(gid,sid){
  const session=(state.sessionLists.get(gid)||[]).find(s=>s.id===sid);
  if(!session)return toast('ไม่พบ Session ที่ต้องการลบ');
  showDeletePrompt({title:'ลบ Session',confirmText:session.title,buttonLabel:'ลบ Session ถาวร',
    description:'การลบ Session จะลบ Transcript, Tool Event Journal และ Checkpoint ของ Session นี้อย่างถาวร แต่ Workspace Policy, Plugin Permissions, Durable Tasks, OngoingUnderstanding และ Group Continuity ที่บันทึกไว้ใน SessionGroup จะยังอยู่ ข้อความบางส่วนที่บันทึกเป็น Group Continuity อาจยังคงอยู่แม้ลบ Session แล้ว จึงไม่ใช่การลบข้อความทุกสำเนา',
    action:async title=>{
      await api('/api/groups/'+gid+'/sessions/'+sid,'DELETE',{confirmTitle:title,permanent:true});
      if(state.groupId===gid&&state.sessionId===sid)state.sessionId=null;
      await refreshGroups({selectFirst:false});await showSession();
      toast('ลบ Session แล้ว · ความจำของกลุ่มยังคงอยู่');
    }
  });
}
function confirmDeleteGroup(gid){
  const group=state.groups.find(g=>g.id===gid);
  if(!group)return toast('ไม่พบ SessionGroup ที่ต้องการลบ');
  const n=(state.sessionLists.get(gid)||[]).length;
  showDeletePrompt({title:'ลบ SessionGroup',confirmText:group.name,buttonLabel:'ลบทั้ง SessionGroup ถาวร',
    description:'การลบนี้จะลบ SessionGroup “'+group.name+'” พร้อม Sessions จำนวน '+n+' รายการ ข้อความ Checkpoint การตั้งค่า Plugin และฐานข้อมูล SQLite OngoingUnderstanding ของกลุ่มนี้ทั้งหมด แต่ไม่ลบ Global Memory หรือ SessionGroup อื่น การลบไม่สามารถย้อนกลับจากหน้าเว็บได้',
    action:async name=>{
      await api('/api/groups/'+gid,'DELETE',{confirmName:name,permanent:true});
      state.expanded.delete(gid);
      if(state.groupId===gid){state.groupId=null;state.sessionId=null;}
      await refreshGroups({selectFirst:true});await showSession();
      toast('ลบ SessionGroup แล้ว · Global Memory และกลุ่มอื่นไม่เปลี่ยน');
    }
  });
}
function renameSession() {
  const gid=state.groupId,sid=state.sessionId;
  if(!sid)return;
  const session=(state.sessionLists.get(gid)||[]).find(s=>s.id===sid);
  openModal('Rename Session',c=>{
    const title=input('ชื่อ Session',session?.title||'');title.el.id='renameValue';c.append(title.wrapper);title.el.focus();title.el.select();
  },async()=>{await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',{title:$('renameValue').value});await refreshGroups({selectFirst:false});});
}
async function openContextBudget(){
  if(!state.groupId||!state.sessionId)return;
  const gid=state.groupId,sid=state.sessionId;
  try{
    const [r,details,auto]=await Promise.all([
      api('/api/groups/'+gid+'/sessions/'+sid+'/context'),
      api('/api/groups/'+gid+'/sessions/'+sid),
      api('/api/groups/'+gid+'/sessions/'+sid+'/auto-rollover')
    ]);
    const ctx=r.context,cloud=ctx.provider!=='ollama';
    openModal('Context Budget · '+details.session.title,c=>{
      const figures=document.createElement('p');figures.className='hint';
      figures.textContent='ประวัติที่ส่งล่าสุด '+ctx.historyMessageCount+' ข้อความ · ~'+ctx.estimatedPromptTokens.toLocaleString()+
        ' tokens (ประมาณจาก bytes ไม่ใช่ tokenizer)'+(ctx.configuredWindowTokens?' / เป้าหมาย '+ctx.configuredWindowTokens.toLocaleString():' / ไม่กำหนดขนาด Context ใน Nori');
      const real=document.createElement('p');real.className='hint';
      real.textContent=r.nativeUsage?
        providerName(r.nativeUsage.provider||'ollama')+' ล่าสุด · Context '+contextNumber(r.nativeUsage.promptTokens)+
        (r.nativeUsage.windowTokens?' / '+contextNumber(r.nativeUsage.windowTokens)+' ('+r.nativeUsage.percent+'% · '+
          contextWindowLabel(r.nativeUsage.windowSource)+')':' tokens · ขนาดหน้าต่างยังไม่ทราบ')+
        ' · output '+contextNumber(r.nativeUsage.completionTokens)+' tokens · '+escapeTime(r.nativeUsage.at):
        'ยังไม่มี Prompt Tokens ที่โมเดลรายงานสำหรับ Session นี้';
      const note=document.createElement('p');note.className='hint';
      note.textContent=cloud?providerName(ctx.provider)+' รายงานจำนวน tokens ของคำขอ ขนาด Context อ้างอิงรายการโมเดล':
        'Nori ใช้จำนวน Tokens ที่ Ollama รายงานจริง การส่งต่อระหว่างรอบงานต้องผูก Task และมีหลักฐานเรียก Tool ครบ การส่งต่อหลังจบแชทใช้เงื่อนไขปลอดภัยเดิม';
      const limit=input('เป้าหมาย Context (tokens; เว้นว่าง = ใช้ค่า Ollama เดิม)',ctx.configuredWindowTokens??'');
      limit.el.id='contextWindowInput';limit.el.type='number';limit.el.min='1024';limit.el.max='262144';limit.el.step='1024';
      const row=document.createElement('p');row.className='hint';
      row.textContent=ctx.status==='near_target'?'ใกล้ขนาดเป้าหมายแล้ว แนะนำส่งต่องาน':ctx.status==='over_target'?'ค่าประมาณเกินเป้าหมาย แนะนำส่งต่องานก่อนข้อความถัดไป':'การติดตามนี้ใช้เพื่อประกอบการตัดสินใจ ไม่ได้ตรวจจับ Context เต็มอย่างแม่นยำ';
      const rollover=btn('Prepare Safe Rollover','secondary',()=>{
        $('dialog').close();
        openHandoff();
      });
      rollover.title='ให้โมเดลช่วยทำ Draft พร้อมอ้างอิงข้อความต้นทาง; ไม่มีการสั่ง Tools หรือสร้าง Session จนกว่าจะยืนยัน';
      const recommend=document.createElement('p');recommend.className='hint';
      recommend.textContent=r.rollover?.recommended?
        'แนะนำให้เตรียมส่งต่อบริบท: '+Math.round((r.rollover.fraction||0)*100)+'% ของ Context ที่ร้องขอ (เป็นการประเมิน ไม่ใช่ Tokenizer/ขนาดหน้าต่างที่ยืนยันแล้ว)':
        'ยังไม่จำเป็นต้องย้าย Session โดยอัตโนมัติ แต่สามารถเตรียมสรุปเพื่อส่งต่อเมื่อคุณต้องการ';
      const autoLabel=document.createElement('p');autoLabel.className='hint';
      autoLabel.id='autoRolloverStatus';
      const labelAuto=()=>{
        autoLabel.textContent='Automatic Safe Rollover: '+(auto.settings.enabled?'ON (default)':'OFF · คุณปิดไว้')+
          ' · เมื่อ Ollama รายงาน Prompt Tokens ≥ 85% ของ Context จริงที่โหลดอยู่' +
          ' · ส่งต่อในรอบงานเดิมเมื่อ Task มีหลักฐานเรียก Tool ครบ หรือส่งต่อหลังจบแชทที่ไม่มี Task และประวัติ Tools' +
          (auto.settings.enabled?' · ส่งต่อเองเมื่อปลอดภัย':'');
      };
      labelAuto();
      const toggleAuto=btn(auto.settings.enabled?'Disable Automatic Rollover':'Enable Automatic Rollover','secondary',async()=>{
        const enabled=!auto.settings.enabled;
        toggleAuto.disabled=true;
        try{
          const updated=await api('/api/groups/'+gid+'/sessions/'+sid+'/auto-rollover','PUT',{
            enabled,expectedRevision:auto.settings.revision,
            model:ui.select.value||details.session.model||'',
            acknowledgedUnattended:enabled
          });
          auto.settings=updated.settings;
          toggleAuto.textContent=auto.settings.enabled?'Disable Automatic Rollover':'Enable Automatic Rollover';
          labelAuto();
          toast(auto.settings.enabled?'เปิด Auto Rollover แบบมีเงื่อนไขแล้ว':'ปิด Auto Rollover แล้ว');
        }catch(e){toast(e.message)}
        finally{toggleAuto.disabled=false}
      });
      c.append(figures,real);
      if(!cloud)c.append(limit.wrapper);
      c.append(row,note,recommend,rollover);
      if(!cloud)c.append(autoLabel,toggleAuto);
    },cloud?null:async()=>{
      const raw=$('contextWindowInput').value.trim(),contextWindow=raw===''?null:Number(raw);
      await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',{contextWindow});
      toast('บันทึกเป้าหมาย Context ของ Session แล้ว');
      await showSession();
    },'บันทึก Context');
  }catch(e){toast(e.message);}
}
async function openHandoff(){
  if(!state.groupId||!state.sessionId||state.busy)return;
  const gid=state.groupId,sid=state.sessionId;
  try{
    const source=(await api('/api/groups/'+gid+'/sessions/'+sid)).session;
    const selected=state.taskGroupId===gid?state.taskId:null;
    const task=selected?(await api('/api/groups/'+gid+'/tasks/'+selected)).task:null;
    let rolloverDraft=null;
    openModal('ส่งต่อไป Session ใหม่',c=>{
      const expl=document.createElement('p');expl.className='hint';
      expl.textContent='สร้าง Session ใหม่ที่ว่าง แต่ส่งต่อสรุปที่ผู้ใช้ตรวจทานและ Task Ledger เดิม (ถ้าเลือก) ไม่คัดลอกประวัติ Chat, Tool Results หรือการอนุมัติคำสั่งเดิม ไม่รัน Tool เอง';
      const title=input('ชื่อ Session ใหม่','ต่อจาก '+source.title);title.el.id='handoffTitle';title.el.maxLength=160;
      const summary=input('สรุปบริบทสำหรับ Session ใหม่ (ผู้ใช้ตรวจแก้ไขก่อนยืนยัน)',task?.summary||'',true);
      summary.el.id='handoffSummary';summary.el.maxLength=4000;
      const info=document.createElement('p');info.className='hint';
      info.textContent=task?'Task ที่แนบ: '+task.goal+' · '+task.status+' · revision '+task.revision:
        'ยังไม่ได้เลือก Durable Task: ต้องกรอกสรุปเพื่อส่งต่อ ถ้ามี Task ให้เลือกในแผง Tasks ก่อน';
      const draftStatus=document.createElement('div');draftStatus.className='hint';
      draftStatus.id='rolloverDraftStatus';
      draftStatus.textContent='ให้ Nori สร้างสรุปด้วย AI พร้อม Message IDs ต้นทาง แล้วตรวจแก้ไขก่อนยืนยันได้';
      const makeDraft=btn('Generate Rollover Draft','secondary',async()=>{
        makeDraft.disabled=true;makeDraft.textContent='Generating rollover summary...';
        try{
          const draft=(await api('/api/groups/'+gid+'/sessions/'+sid+'/rollover/preview','POST',{
            model:ui.select.value||source.model,taskId:task?.id||null})).preview;
          rolloverDraft=draft;
          summary.el.value=draft.summary;
          draftStatus.textContent='Draft จาก '+draft.model+' · อ้างอิง '+draft.sourceMessageIds.length+
            ' ข้อความ · ข้อไม่แน่ใจ '+draft.uncertainties.length+
            ' รายการ · กรุณาตรวจแก้และยืนยันเอง';
          const refs=document.createElement('pre');
          refs.id='rolloverSourceIds';
          refs.textContent='Source Message IDs:\n'+draft.sourceMessageIds.join('\n')+
            (draft.uncertainties.length?'\nUncertainties:\n'+draft.uncertainties.join('\n'):'');
          if(c.querySelector('#rolloverSourceIds'))c.querySelector('#rolloverSourceIds').remove();
          c.append(refs);
          toast('Rollover Draft พร้อมแหล่งอ้างอิงแล้ว; ยังไม่ได้สร้าง Session');
        }catch(e){rolloverDraft=null;toast(e.message);
          draftStatus.textContent='สร้าง Draft ไม่สำเร็จ: '+e.message+' · ยังไม่เกิดการเปลี่ยน Session';}
        finally{makeDraft.disabled=false;makeDraft.textContent='Generate Rollover Draft';}
      });
      c.append(expl,title.wrapper,summary.wrapper,info,makeDraft,draftStatus);
    },async()=>{
      const result=rolloverDraft?
        await api('/api/groups/'+gid+'/sessions/'+sid+'/rollover/commit','POST',{
          token:rolloverDraft.token,confirmed:true,title:$('handoffTitle').value,
          summary:$('handoffSummary').value
        }):
        await api('/api/groups/'+gid+'/sessions/'+sid+'/handoff','POST',{
          confirmed:true,expectedSourceUpdatedAt:source.updatedAt,
          title:$('handoffTitle').value,summary:$('handoffSummary').value,
          taskId:task?.id||null,expectedTaskRevision:task?.revision??null
        });
      state.groupId=gid;state.sessionId=result.session.id;state.expanded.add(gid);
      state.taskId=result.taskId||null;state.taskGroupId=result.taskId?gid:null;
      await refreshGroups({selectFirst:false});await showSession();closeSidebar();
      toast('สร้าง Session ใหม่และส่งต่อบริบทอย่างปลอดภัยแล้ว');
    },'ยืนยันและสร้าง Session');
  }catch(e){toast(e.message);}
}
function openGroupWorkspace(){
  const gid=state.groupId,sid=state.sessionId,group=state.groups.find(item=>item.id===gid);
  if(!group||state.busy)return;
  openModal('Workspace · '+group.name,c=>{
    const sections=[
      ['ความจำและความรู้',[
        ['Group Memory','groupMemory',()=>openProfileMemory('group',gid)],
        ['Global Memory','workspaceGlobalMemory',()=>openProfileMemory('global',null,true)],
        ['OngoingUnderstanding','groupUnderstanding',()=>openGroupUnderstanding(gid)],
        ['Knowledge','groupKnowledge',()=>openGroupKnowledge(gid)]
      ]],
      ['จัดการ Workspace',[
        ['ตั้งค่า Workspace','groupDetails',()=>openGroupSettings(gid)],
        ['Tasks','durableTasks',openTasks],
        ['Plugins และสิทธิ์','workspacePlugins',()=>$('pluginsBtn').click()]
      ]]
    ];
    if(sid)sections.push(['Session ปัจจุบัน',[
      ['Context','contextBudget',openContextBudget],
      ['ส่งต่อ','handoffSession',openHandoff],
      ['เปลี่ยนชื่อ','renameSession',renameSession],
      ['ลบ Session','deleteSession',()=>confirmDeleteSession(gid,sid)]
    ]]);
    for(const [label,links] of sections){
      const section=document.createElement('section');
      section.className='workspaceSection';
      const heading=document.createElement('h3');heading.textContent=label;
      const actions=document.createElement('div');actions.className='workspaceActions';
      for(const [label,id,open] of links){
        const action=btn(label,'secondary',async()=>{try{await open();}catch(e){toast(e.message);}});
        action.id=id;actions.append(action);
      }
      section.append(heading,actions);c.append(section);
    }
  });
}
$('workspaceMenu').onclick=openGroupWorkspace;
function workspaceBack(content){
  content.append(btn('‹ Workspace','secondary compact dialogBack',openGroupWorkspace));
}
async function openGroupKnowledge(gid,view='history',kind='all',repo='',beforeGit=null,beforeProcess=null){
  const [{access},{plugins},privateFacts]=await Promise.all([
    api('/api/groups/'+gid+'/plugin-access'),api('/api/plugins'),
    api('/api/groups/'+gid+'/knowledge/observations?'+new URLSearchParams({view,kind,repo,...(beforeGit!==null?{beforeGit}:{}),...(beforeProcess!==null?{beforeProcess}:{})}).toString()).catch(error=>({error:error.message}))
  ]);
  openModal('Knowledge · EpiWeave',content=>{
    workspaceBack(content);
    const workspace=document.createElement('details');workspace.className='knowledgeImport';
    workspace.open=!!(privateFacts.observations?.length||privateFacts.processes?.length);
    const title=document.createElement('summary');title.textContent='หลักฐาน Git / Test / Build ของ Workspace';
    workspace.append(title);
    const filters=document.createElement('div');filters.style.cssText='display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0';
    const makeChoice=(options,current,change)=>{
      const select=document.createElement('select');select.className='compact';
      for(const [value,text] of options){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
      select.value=current;select.addEventListener('change',()=>change(select.value));filters.append(select);
    };
    makeChoice([['history','ประวัติ'],['latest','ล่าสุดที่บันทึก']],view,value=>openGroupKnowledge(gid,value,kind,repo));
    makeChoice([['all','ทุกชนิด'],['git_status','Git status'],['git_commit','Git commit'],['test','Test'],['build','Build']],kind,value=>openGroupKnowledge(gid,view,value,repo));
    const repoInput=document.createElement('input');repoInput.className='compact';repoInput.placeholder='รหัส Repo (8+ หลัก)';repoInput.value=repo;repoInput.maxLength=64;repoInput.style.maxWidth='160px';
    const searchRepo=()=>openGroupKnowledge(gid,view,kind,repoInput.value.trim());
    repoInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();searchRepo();}});
    filters.append(repoInput,btn('ค้นหา','secondary compact',searchRepo));workspace.append(filters);
    if(view==='latest'){
      const stateNote=document.createElement('p');stateNote.className='hint';
      stateNote.textContent='ล่าสุดที่เคยบันทึกต่อชนิด/โครงการ ไม่ใช่ผลตรวจสถานะปัจจุบัน';workspace.append(stateNote);
    }
    const note=document.createElement('p');note.className='hint';
    note.textContent=privateFacts.error||(!privateFacts.enabled?'หยุดบันทึกข้อมูล Git อัตโนมัติ':
      (privateFacts.observations?.length||privateFacts.processes?.length)?'':'ยังไม่มีหลักฐาน Git / Test / Build ใน Workspace นี้');
    if(note.textContent)workspace.append(note);
    for(const item of privateFacts.observations||[]){
      const card=document.createElement('article');card.className='pluginItem knowledgeResults';
      const label=document.createElement('strong');
      label.textContent=item.kind==='git_commit'?'Git commit ที่เครื่องมือรายงาน':
        (item.clean?'Git status · ไม่มีรายการเปลี่ยนแปลงตามเงื่อนไขที่ตรวจ':'Git status · พบรายการเปลี่ยนแปลง');
      const head=document.createElement('code');head.textContent=item.head;
      const source=document.createElement('p');source.className='hint';
      source.textContent=[escapeTime(item.source.observedAt),'Repo '+item.repositoryId.slice(0,8),
        'Tool receipt '+item.source.actionId,
        item.includesUntracked===false?'ตรวจเฉพาะไฟล์ที่ Git ติดตาม':null,
        item.previousHead?'HEAD ก่อนหน้า '+item.previousHead:null].filter(Boolean).join(' · ');
      card.append(label,head,source);workspace.append(card);
    }
    for(const run of privateFacts.processes||[]){
      const card=document.createElement('article');card.className='pluginItem knowledgeResults';
      const title=document.createElement('strong');
      const phase=run.status==='started'?'เริ่มแล้ว · ยังไม่ยืนยันผล':
        run.status==='passed'?'สิ้นสุด · Exit Code 0':
        run.status==='failed'?'สิ้นสุด · Exit Code '+run.exitCode:'หยุดโดยสัญญาณ';
      title.textContent=(run.kind==='test'?'Test':'Build')+' · '+phase;
      const source=document.createElement('p');source.className='hint';
      source.textContent=[escapeTime(run.source.finishedAt||run.source.startedAt),
        'Project '+run.repositoryId.slice(0,8),
        'Start receipt '+run.source.startActionId,
        run.source.endActionId?'Finish receipt '+run.source.endActionId:null].filter(Boolean).join(' · ');
      card.append(title,source);workspace.append(card);
    }
    if(privateFacts.processes?.length&&!(privateFacts.observations?.length)&&privateFacts.enabled)note.textContent='';
    if(view==='history'&&kind!=='all'&&privateFacts.next){
      const before=kind.startsWith('git_')?privateFacts.next.git:privateFacts.next.process;
      if(before!==null&&before!==undefined){
        workspace.append(btn('ก่อนหน้านี้','secondary compact',()=>
          openGroupKnowledge(gid,view,kind,repo,kind.startsWith('git_')?before:null,
            kind.startsWith('git_')?null:before)));
      }
    }
    content.append(workspace);
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='คลังความรู้ร่วมของทุก SessionGroup';
    content.append(hint);
    if(!plugins.some(plugin=>plugin.id==='EpiWeave')){
      hint.textContent='ยังไม่ได้ติดตั้ง EpiWeave';
      return;
    }
    if(!access.enabled?.EpiWeave){
      hint.textContent='EpiWeave ปิดอยู่ใน Workspace นี้';
      content.append(btn('เปิดหน้าตั้งค่า Plugins','secondary',()=>$('pluginsBtn').click()));
      return;
    }
    const query=input('ค้นหาข้อมูลที่บันทึกไว้');query.el.id='knowledgeQuery';query.el.maxLength=200;
    const results=document.createElement('div');results.className='knowledgeResults';
    results.id='knowledgeResults';results.setAttribute('aria-live','polite');
    const search=btn('ค้นหา','secondary',async()=>{
      const keyword=query.el.value.trim();
      if(!keyword){query.el.focus();return;}
      search.disabled=true;results.textContent='กำลังค้นหา…';
      try{
        const base='/api/groups/'+gid+'/plugins/EpiWeave';
        const {approval}=await api(base+'/prepare','POST',{
          toolName:'epiweave_search',arguments:{query:keyword,limit:15}
        });
        if(approval.requiresConfirmation&&!window.confirm('ค้นหาคำนี้ในคลังความรู้ร่วมของ EpiWeave หรือไม่?')){
          results.textContent='ยกเลิกการค้นหา';
          return;
        }
        const {execution}=await api(base+'/execute','POST',{
          ticketId:approval.ticketId,confirmed:approval.requiresConfirmation
        });
        const claims=execution.result?.structuredContent?.result;
        if(!execution.success||!Array.isArray(claims))throw new Error('อ่านผลค้นหาจาก EpiWeave ไม่สำเร็จ');
        results.replaceChildren();
        if(!claims.length){results.textContent='ไม่พบข้อมูลที่ตรงกับคำค้น';return;}
        for(const claim of claims){
          const card=document.createElement('article');card.className='pluginItem';
          const title=document.createElement('strong');
          title.textContent=[claim.subject,claim.predicate,claim.object].join(' · ');
          const provenance=document.createElement('p');provenance.className='hint';
          provenance.textContent=[claim.verification,claim.recordedAt&&escapeTime(claim.recordedAt),claim.sourceRef]
            .filter(Boolean).join(' · ');
          card.append(title,provenance);
          for(const evidence of claim.evidence||[]){
            const source=document.createElement('div');source.className='hint';
            source.textContent=[evidence.ref,evidence.excerpt].filter(Boolean).join(' · ');
            card.append(source);
          }
          results.append(card);
        }
      }catch(e){results.textContent=e.message;}
      finally{search.disabled=false;}
    });
    query.el.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&!event.isComposing){event.preventDefault();search.click();}
    });
    content.append(query.wrapper,search,results);
    const importOptions=document.createElement('details');
    importOptions.className='knowledgeImport';
    const label=document.createElement('summary');label.textContent='วิเคราะห์และอัปเดตคลังความรู้';
    const body=document.createElement('div');body.className='workspaceSection';
    importOptions.append(label,body);content.append(importOptions);
    appendKnowledgeImportControls(body,gid,()=>access);
  });
}
function appendKnowledgeImportControls(container,gid,getAccess){
  const reviewKnowledge=async(sourceMode='understanding')=>{
    const isContext=sourceMode==='session_context';
    if(state.groupId!==gid)return toast('เลือก Workspace นี้อีกครั้ง');
    if(!getAccess().enabled?.EpiWeave)return toast('ต้อง Enable EpiWeave ก่อน');
    const model=ui.select.value||state.models?.[0]?.id;
    if(!model)return toast('เลือกโมเดลก่อน');
    const selectedSessionId=isContext?state.sessionId:null;
    if(isContext&&!selectedSessionId)return toast('กรุณาเลือก Session ที่ต้องการวิเคราะห์');
    const maxMessages=Number(contextMax.value),offset=Number(contextOffset.value);
    const messageRoles=contextRoles.value;
    if(isContext&&(!Number.isInteger(maxMessages)||maxMessages<1||maxMessages>30||
      !Number.isInteger(offset)||offset<0||offset>100000))
      return toast('จำนวนข้อความหรือค่าข้ามข้อความไม่ถูกต้อง');
    const question=isContext?
      'ให้โมเดลอ่านข้อความใน Session ที่เลือก (ประเภท '+contextRoles.selectedOptions[0].textContent+', '+maxMessages+' ข้อความ, ข้ามล่าสุด '+offset+' ข้อความ จากประวัติ Session ทั้งหมด) เพื่อเสนอ Knowledge Claims หรือไม่? คำตอบ AI อาจผิดหรือมีลิงก์อ้างอิงที่ไม่ได้ตรวจสอบ จะไม่บันทึกจนกว่าจะตรวจและยืนยัน':
      'ให้โมเดลวิเคราะห์ Evidence / Decisions / Requirements จาก OngoingUnderstanding ของ SessionGroup นี้ เพื่อเสนอ Knowledge Claims หรือไม่? ขั้นนี้ยังไม่บันทึกความรู้';
    if(!window.confirm(question))return;
    extract.disabled=true;
    extractContext.disabled=true;
    try{
      const response=await api('/api/groups/'+gid+'/plugins/EpiWeave/import-preview','POST',
        isContext?{model,source:'session_context',sessionId:selectedSessionId,maxMessages,offset,messageRoles}:{model});
      const proposal=response.preview;
      openModal('EpiWeave · ตรวจความรู้ก่อนนำเข้า',container=>{
        const label=document.createElement('div');label.className='hint';
        label.textContent=(isContext?
          'ข้อมูลจาก Session ที่เลือก (ID '+proposal.sourceSessionId+', ประเภท '+proposal.sourceMessageRoles+') · ช่วงที่เลือก '+proposal.sourceMessageCount+'/'+proposal.sourceEligibleCount+' ข้อความ (ข้ามล่าสุด '+proposal.sourceOffset+')':
          'ข้อมูลจาก OngoingUnderstanding Revision '+proposal.sourceRevision)+
          ' · ข้อมูลทั้งหมดเป็นเพียงสิ่งที่ได้รับรายงาน ไม่ถือว่าพิสูจน์แล้ว · หากเลือกบันทึก ทุก SessionGroup ที่เปิด EpiWeave จะค้นพบได้';
        container.append(label);
        const selected=[];
        for(const [i,claim] of proposal.claims.entries()){
          const wrapper=document.createElement('label');wrapper.style.display='block';wrapper.style.margin='12px 0';
          const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=false;
          checkbox.dataset.proposalIndex=String(i);
          const title=document.createElement('strong');
          title.textContent=' '+claim.subject.name+' / '+claim.predicate+' / '+claim.object;
          const source=document.createElement('div');source.className='hint';
          const observedAt=claim.evidence?.[0]?.observedAt;
          const messageId=['context','agent_synthesis'].includes(claim.source?.kind)?
            (claim.source.ref.match(/message:([0-9a-f-]{36})/)?.[1]||''):'';
          source.textContent='ต้นทาง: '+(claim.sourceRole==='assistant'?'คำตอบ AI (ยังไม่ได้พิสูจน์)':'ข้อความผู้ใช้')+': '+(claim.evidence?.[0]?.excerpt||'ไม่ระบุ')+
            (observedAt?' · เวลาส่งข้อความ: '+escapeTime(observedAt):'')+
            (messageId?' · Message ID: '+messageId.slice(0,8)+'…':'')+
            ' · Verification: '+claim.verification;
          if(messageId)source.title=claim.source.ref;
          wrapper.append(checkbox,title,source);
          if(claim.sourceRole==='assistant'){
            const aiInfo=document.createElement('div');aiInfo.className='hint';
            aiInfo.textContent='ผู้ให้คำตอบ: '+(claim.sourceProvider||'ไม่ทราบ Provider')+' / '+(claim.sourceModel||'ไม่ทราบ Model')+
              ' · อ้างอิง URL จากคำตอบ (ยังไม่ได้ตรวจสอบ): '+(claim.citedUrls?.join(', ')||'ไม่มี');
            wrapper.append(aiInfo);
            if(claim.sourceTruncated){
              const truncated=document.createElement('div');truncated.className='hint';
              truncated.textContent='คำตอบยาวถูกตัดเพื่อการวิเคราะห์ โปรดตรวจต้นฉบับก่อนบันทึก';
              wrapper.append(truncated);
            }
          }
          if(claim.groundingWarnings?.length){
            const warning=document.createElement('div');warning.className='hint';
            warning.style.fontWeight='700';
            warning.textContent='⚠ คำสำคัญที่ไม่พบตรงในหลักฐานต้นทาง: '+
              claim.groundingWarnings.join(', ')+
              ' · อาจเป็นการถอดความหรือการตีความผิด ต้องตรวจสอบเองก่อนเลือกบันทึก';
            wrapper.append(warning);
          }
          if(claim.existingClaims?.length){
            const prior=document.createElement('pre');
            prior.textContent='ความรู้ที่พบอยู่แล้ว (ต้องตรวจสอบ ไม่ถือว่าเป็นความขัดแย้งโดยอัตโนมัติ):\n'+
              claim.existingClaims.map(v=>v.subject+' / '+v.predicate+' / '+v.object+' ['+v.verification+']').join('\n');
            wrapper.append(prior);
          }
          container.append(wrapper);
          selected.push(checkbox);
        }
        const allowShared=getAccess().permissions?.EpiWeave==='allow';
        let consent=null;
        if(allowShared){
          const note=document.createElement('div');note.className='hint';
          note.textContent='EpiWeave · Allow All อนุญาตการบันทึกความรู้ลงคลังกลางแล้ว · รายการที่เลือกจะเข้าถึงได้จากทุก SessionGroup ที่เปิด EpiWeave';
          container.append(note);
        }else{
          const acknowledge=document.createElement('label');
          consent=document.createElement('input');consent.type='checkbox';consent.id='epiweaveReviewGlobalConsent';
          acknowledge.append(consent,document.createTextNode(' ฉันได้ตรวจข้อมูลที่เลือก และยืนยันให้บันทึกลงคลังความรู้กลางซึ่งทุก SessionGroup ที่เปิดใช้สามารถเข้าถึงได้'));
          container.append(acknowledge);
        }
        container.dataset.epiweaveImportToken=proposal.token;
        container._epiweaveSelection=selected;
        container._epiweaveConsent=consent;
      },async()=>{
        const container=$('dialogContent');
        const chosen=container._epiweaveSelection.map((checkbox,i)=>checkbox.checked?i:null).filter(v=>v!==null);
        if(!chosen.length)throw Error('กรุณาเลือกอย่างน้อยหนึ่ง Claim');
        if(container._epiweaveConsent&&!container._epiweaveConsent.checked)throw Error('ต้องยืนยันการบันทึกความรู้ร่วมกันทุก SessionGroup');
        const result=await api('/api/groups/'+gid+'/plugins/EpiWeave/import-apply','POST',{
          token:container.dataset.epiweaveImportToken,selected:chosen,
          acknowledgedGlobalSharing:container._epiweaveConsent?.checked===true
        });
        toast('EpiWeave บันทึก '+result.savedCount+' รายการ · ซ้ำ '+result.duplicateCount+' รายการ');
      },'บันทึกความรู้ที่เลือก');
    }catch(e){toast(e.message)}
    finally{extract.disabled=false;extractContext.disabled=!state.sessionId;}
  };
  const extract=btn('วิเคราะห์ความรู้จาก OngoingUnderstanding','secondary',()=>reviewKnowledge('understanding'));
  const extractContext=btn('วิเคราะห์ข้อความจาก Session ปัจจุบัน','secondary',()=>reviewKnowledge('session_context'));
  const contextControls=document.createElement('div');
  contextControls.className='hint';
  const contextRolesLabel=document.createElement('label');
  contextRolesLabel.textContent='ประเภทข้อความที่ให้นำมาวิเคราะห์';
  const contextRoles=document.createElement('select');
  for(const [value,label] of [
    ['user','เฉพาะข้อความผู้ใช้'],
    ['assistant','เฉพาะคำตอบ AI'],
    ['both','ทั้งข้อความผู้ใช้และคำตอบ AI']
  ]){
    const option=document.createElement('option');option.value=value;option.textContent=label;contextRoles.append(option);
  }
  contextRoles.value='user';
  contextRolesLabel.append(contextRoles);
  const contextMaxLabel=document.createElement('label');
  contextMaxLabel.textContent='Session Context: จำนวนข้อความผู้ใช้ต่อรอบ';
  const contextMax=document.createElement('select');
  for(const n of [5,12,20,30]){
    const option=document.createElement('option');option.value=String(n);option.textContent=String(n);
    contextMax.append(option);
  }
  contextMax.value='12';contextMax.style.maxWidth='none';
  contextMaxLabel.append(contextMax);
  const contextOffsetLabel=document.createElement('label');
  contextOffsetLabel.textContent='ข้ามข้อความประเภทที่เลือก เพื่ออ่านช่วงเก่ากว่า (0–100000)';
  const contextOffset=document.createElement('input');
  contextOffset.type='number';contextOffset.min='0';contextOffset.max='100000';contextOffset.step='1';
  contextOffset.value='0';contextOffset.style.width='100%';contextOffset.style.maxWidth='150px';
  contextOffsetLabel.append(contextOffset);
  contextControls.append(contextRolesLabel,contextMaxLabel,contextOffsetLabel);
  const noteImport=document.createElement('div');noteImport.className='hint';
  noteImport.textContent='เลือก OngoingUnderstanding หรือ Session Context (ผู้ใช้ / AI / ทั้งสอง) → โมเดลสร้าง Preview → ตรวจข้อความต้นฉบับ, Provider/Model, ลิงก์อ้างอิงและข้อมูลเดิม → ติ๊กเฉพาะ Claim ที่อนุมัติ ไม่มีการนำเข้าอัตโนมัติ';
  container.append(noteImport,extract,contextControls,extractContext);
  extractContext.disabled=!state.sessionId;
}
async function openGroupSettings(gid){
  const [{group},{workspace:policy,continuity:progress}]=await Promise.all([
    api('/api/groups/'+gid),api('/api/groups/'+gid+'/workspace')
  ]);
  openModal('ตั้งค่า Workspace · '+group.name,c=>{
      workspaceBack(c);
      const name=input('ชื่อกลุ่ม',group.name);name.el.id='editGroupName';
      const goal=input('เป้าหมาย',group.goal,true);goal.el.id='editGroupGoal';
      const groupRules=input('Group Agent Rules · กฎของพื้นที่ทำงาน',policy.agentRules||'',true);
      groupRules.el.id='groupAgentRules';groupRules.el.maxLength=4000;
      const modelPolicy=input('Group Model (ว่าง = ใช้โมเดลที่เลือกครั้งแรก)',policy.model||'');
      modelPolicy.el.id='groupWorkspaceModel';modelPolicy.el.maxLength=200;
      const rolloverPolicy=document.createElement('label');
      const rolloverCheck=document.createElement('input');rolloverCheck.type='checkbox';
      rolloverCheck.id='groupWorkspaceAutoRollover';
      rolloverCheck.checked=policy.autoRollover?.enabled!==false;
      rolloverPolicy.append(rolloverCheck,document.createTextNode(
        ' Automatic Safe Rollover · กฎระดับ SessionGroup (OFF = ไม่ส่งต่อเอง)'));
      const toolsPolicy=document.createElement('label');
      const toolsCheck=document.createElement('input');toolsCheck.type='checkbox';
      toolsCheck.id='groupWorkspaceTools';toolsCheck.checked=policy.useTools!==false;
      toolsPolicy.append(toolsCheck,document.createTextNode(' Agent Tools · ใช้ร่วมกันทุก Session ในกลุ่ม'));
      const thinkPolicy=document.createElement('label');thinkPolicy.textContent='Thinking · ค่าเดียวทั้ง SessionGroup';
      const thinkSelect=document.createElement('select');thinkSelect.id='groupWorkspaceThink';
      for(const option of ['auto','on','off']){
        const entry=document.createElement('option');entry.value=option;entry.textContent=option;
        thinkSelect.append(entry);
      }
      thinkSelect.value=policy.thinkMode||'auto';thinkPolicy.append(thinkSelect);
      const windowPolicy=input('Context Window (เว้นว่างเพื่อใช้ Ollama Runtime)',policy.contextWindow===null?'':String(policy.contextWindow));
      windowPolicy.el.id='groupWorkspaceWindow';windowPolicy.el.inputMode='numeric';
      const continuity=document.createElement('p');continuity.className='hint';
      continuity.id='groupContinuitySummary';
      continuity.textContent='Group Continuity · Revision '+progress.revision+
        ' · มีหลักฐาน Chat ที่สำเร็จเก็บไว้ '+(progress.recent||[]).length+
        ' ช่วง · ข้อมูลนี้ไม่ใช่หลักฐานว่า Tool ดำเนินการสำเร็จ';
      const inspectProgress=btn('ดู Group Continuity','secondary',()=>{
        openModal('SessionGroup Continuity · persists after deleting Sessions',content=>{
          const warn=document.createElement('p');warn.className='hint';
          warn.textContent='สรุป AI เป็นข้อมูลที่ยังไม่ตรวจพิสูจน์; Tool Actions และ Task status ต้องตรวจแยกจากแหล่งจริง';
          const pre=document.createElement('pre');
          pre.textContent=JSON.stringify(progress,null,2);content.append(warn,pre);
        });
      });
      const permissions=btn('Plugin Permissions · SessionGroup','secondary',()=>$('pluginsBtn').click());
      c.append(name.wrapper,goal.wrapper,groupRules.wrapper,modelPolicy.wrapper,
        toolsPolicy,rolloverPolicy,thinkPolicy,windowPolicy.wrapper,continuity,inspectProgress,permissions,
        btn('ลบ SessionGroup','secondary destructiveAction',()=>confirmDeleteGroup(gid)));
  },async()=>{
    const desired={agentRules:$('groupAgentRules').value,
      model:$('groupWorkspaceModel').value.trim(),useTools:$('groupWorkspaceTools').checked,
      thinkMode:$('groupWorkspaceThink').value,
      contextWindow:$('groupWorkspaceWindow').value.trim()?Number($('groupWorkspaceWindow').value):null,
      autoRolloverEnabled:$('groupWorkspaceAutoRollover').checked};
    const changed=Object.entries(desired).some(([key,value])=>
      key==='autoRolloverEnabled'?value!==policy.autoRollover?.enabled:value!==policy[key]);
    if(changed)await api('/api/groups/'+gid+'/workspace','PUT',{...desired,expectedRevision:policy.revision});
    const name=$('editGroupName').value,goal=$('editGroupGoal').value;
    if(name!==group.name||goal!==group.goal)await api('/api/groups/'+gid,'PATCH',{name,goal});
    await refreshGroups({selectFirst:false});await showSession();
  });
}
async function openGroupUnderstanding(gid){
  const {understanding}=await api('/api/groups/'+gid+'/understanding');
  const sid=state.sessionId;
  openModal('OngoingUnderstanding',c=>{
      workspaceBack(c);
      const heading=document.createElement('p');heading.className='hint';
      heading.textContent='Revision '+understanding.revision+
        (understanding.updatedAt?' · อัปเดต '+escapeTime(understanding.updatedAt):'');
      const summary=input('สรุปสถานะงาน',understanding.summary,true);summary.el.id='editSummary';
      c.append(heading,summary.wrapper);
      for(const [label,items] of [
        ['การตัดสินใจ',understanding.decisions],['ข้อเท็จจริงที่บันทึก',understanding.facts],['ขั้นตอนถัดไป',understanding.nextSteps]
      ]){
        if(!items?.length)continue;
        const title=document.createElement('strong');title.textContent=label;
        const list=document.createElement('ul');list.className='workspaceList';
        for(const item of items){const li=document.createElement('li');li.textContent=item;list.append(li);}
        c.append(title,list);
      }
      const auto=btn('สรุปจาก Session ปัจจุบันด้วยโมเดล','secondary',async()=>{
        const model=ui.select.value;
        if(!model)return toast('เลือกโมเดลก่อน');
        auto.disabled=true;auto.textContent='กำลังสรุป…';
        try{
          await api('/api/groups/'+gid+'/understanding/refresh','POST',{sessionId:sid,model});
          await openGroupUnderstanding(gid);
        }catch(e){toast(e.message);}
        finally{auto.disabled=false;auto.textContent='สรุปจาก Session ปัจจุบันด้วยโมเดล';}
      });
      if(sid)c.append(auto);
      const revisions=btn('Revision History','secondary',async()=>{
        try{
          const [history,verified]=await Promise.all([
            api('/api/groups/'+gid+'/understanding/revisions?limit=50'),
            api('/api/groups/'+gid+'/understanding/verify')
          ]);
          openModal('OngoingUnderstanding · Revisions',container=>{
            const integrity=document.createElement('div');integrity.className='hint';
            integrity.textContent='Integrity: '+(verified.verification.valid?'Verified':'Unverified')+' · '+history.history.total+' revision(s) · Read-only';
            container.append(integrity);
            if(!history.history.revisions.length){const p=document.createElement('p');p.textContent='ยังไม่มีการบันทึก Revision';container.append(p);}
            for(const entry of history.history.revisions){
              const inspect=btn('Revision '+entry.revision+' · '+(entry.change_reason||'Saved')+' · '+entry.created_at,'secondary',async()=>{
                try{
                  const detail=await api('/api/groups/'+gid+'/understanding/revisions/'+entry.revision);
                  openModal('Revision '+entry.revision+' · Understanding',c=>{
                    const pre=document.createElement('pre');pre.textContent=JSON.stringify(detail.record.understanding,null,2);c.append(pre);
                  });
                }catch(e){toast(e.message);}
              });container.append(inspect);
            }
          });
        }catch(e){toast(e.message);}
      });
      c.append(revisions,btn('ดูบันทึกงานอัตโนมัติ','secondary',()=>openWorkCheckpoints(gid)));
  },async()=>{
    const summary=$('editSummary').value;
    if(summary===understanding.summary)return;
    const {access}=await api('/api/groups/'+gid+'/plugin-access');
    if(access.enabled?.OngoingUnderstanding===false)
      throw new Error('เปิด OngoingUnderstanding สำหรับ Workspace นี้ก่อนบันทึก');
    await api('/api/groups/'+gid+'/understanding','PUT',{
      expectedRevision:understanding.revision,summary,
      decisions:understanding.decisions,facts:understanding.facts,nextSteps:understanding.nextSteps,source:'manual'});
  });
}
async function openWorkCheckpoints(gid){
  try{
    const {enabled,record}=await api('/api/groups/'+gid+'/understanding/work-checkpoints');
    openModal('บันทึกงานอัตโนมัติ',c=>{
      c.append(btn('‹ OngoingUnderstanding','secondary compact dialogBack',()=>
        openGroupUnderstanding(gid).catch(e=>toast(e.message))));
      const info=document.createElement('p');info.className='hint';
      info.textContent=enabled?'บันทึกอัตโนมัติจาก Task และสถานะการเรียก Tools':'หยุดบันทึกอัตโนมัติสำหรับ Workspace นี้';
      c.append(info);
      if(!record.exists){
        const empty=document.createElement('p');empty.textContent='ยังไม่มีบันทึกงาน';c.append(empty);
        return;
      }
      const revision=document.createElement('p');revision.className='hint';
      revision.textContent='Revision '+record.revision+' · '+escapeTime(record.created_at);c.append(revision);
      if(record.understanding.current_state){
        const note=document.createElement('p');note.className='hint';
        note.textContent='สรุปสำหรับเปลี่ยน Session โดยโมเดล ยังไม่ได้ตรวจทาน';
        const summary=document.createElement('pre');summary.textContent=record.understanding.current_state;
        c.append(note,summary);
      }
      for(const item of record.understanding.evidence.slice().reverse()){
        const card=document.createElement('article');card.className='pluginItem knowledgeResults';
        const claim=document.createElement('div');claim.textContent=item.claim;
        const sources=document.createElement('small');sources.className='hint';sources.textContent=item.source;
        card.append(claim,sources);c.append(card);
      }
    });
  }catch(error){toast(error.message);}
}
async function openProfileEvidence(scope,gid=null){
  const url=scope==='global'?'/api/memory/global':'/api/groups/'+gid+'/memory';
  const {memory:m}=await api(url);
  openModal((scope==='global'?'Global':'SessionGroup')+' Memory — Records & Corrections',c=>{
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='Nori automatically learns from completed user chats. Auto learned items are usable as context immediately; you can mark errors disputed or rejected. Earlier manually pending records remain pending. No review required.';
    c.append(btn('‹ กลับไปที่ Memory','secondary compact dialogBack',()=>
      openProfileMemory(scope,gid,!!state.groupId).catch(e=>toast(e.message))),hint);
    const entries=m.entries||[];
    if(!entries.length){
      const empty=document.createElement('p');empty.className='hint';
      empty.textContent='ยังไม่มีรายการ Memory ที่มีแหล่งที่มา';c.append(empty);
    }
    for(const e of entries.slice().reverse()){
      const box=document.createElement('div');
      box.style.cssText='border:1px solid #414651;border-radius:8px;padding:10px;margin-bottom:8px;display:grid;gap:7px';
      const info=document.createElement('div');info.className='hint';
      info.textContent=e.kind+' | '+e.status+' | '+escapeTime(e.observedAt)+
        (e.originGroupId?' | copied from Group':'')+(e.sourceType==='nori_user_message'?' | Auto learned':' | Manual')+
        (e.confidence==null?'':' | confidence '+e.confidence)+
        (e.reviewedAt?' | reviewed '+escapeTime(e.reviewedAt):'');
      const content=document.createElement('div');content.textContent=e.text;
      const source=document.createElement('div');source.className='hint';source.textContent='Source: '+e.sourceRef+(e.sourceQuote?' | Original: '+e.sourceQuote:'');
      box.append(info,content,source);
      for(const [status,label] of [['active','Use as context'],['disputed','Mark incorrect / disputed'],['rejected','Reject']]){
        if(e.status===status)continue;
        const action=btn(label,'secondary compact',async()=>{
          try{
            await api(url+'/evidence/review','POST',{expectedRevision:m.revision,id:e.id,status});
            await openProfileEvidence(scope,gid);
          }catch(err){toast(err.message);}
        });
        box.append(action);
      }
      if(scope==='group'&&e.status==='active'){
        box.append(btn('Copy to Global for independent review','secondary compact',async()=>{
          const warning='Copy this Group Memory item to Global? It may be visible across ALL SessionGroups after separate Global review. No facts are verified. The item is copied as PENDING.';
          if(!window.confirm(warning))return;
          try{
            const global=(await api('/api/memory/global')).memory;
            await api(url+'/evidence/promote','POST',{
              id:e.id,expectedGroupRevision:m.revision,
              expectedGlobalRevision:global.revision,acknowledgeGlobalSharing:true
            });
            toast('Copied to Global as pending; review it in Global Memory before use');
            await openProfileEvidence(scope,gid);
          }catch(err){toast(err.message);}
        }));
      }
      c.append(box);
    }
    if(entries.length>=100)return;
    const heading=document.createElement('p');heading.className='hint';
    heading.textContent='Add operator-supplied memory item (max 100 / scope)';c.append(heading);
    const kind=document.createElement('select');kind.id='evidence_kind';
    for(const [value,label] of [['explicit','Explicit user report'],['observed','Observation'],['inferred','Tentative inference']]){
      const option=document.createElement('option');option.value=value;option.textContent=label;kind.append(option);
    }
    const kindLabel=document.createElement('label');kindLabel.textContent='Evidence type';
    kindLabel.append(kind);c.append(kindLabel);
    const content=input('Memory statement', '', true);content.el.id='evidence_text';content.el.maxLength=800;c.append(content.wrapper);
    const reference=input('Source reference / who said it and when', '',true);
    reference.el.id='evidence_source';reference.el.maxLength=500;c.append(reference.wrapper);
    const confidence=input('Tentative inference confidence 0..1 (leave blank if unknown)');
    confidence.el.id='evidence_confidence';confidence.el.inputMode='decimal';
    confidence.el.disabled=true;
    kind.addEventListener('change',()=>{confidence.el.disabled=kind.value!=='inferred';confidence.el.value='';});
    c.append(confidence.wrapper);
  },(m.entries||[]).length>=100?null:async()=>{
    const value=$('evidence_confidence').value.trim();
    const result=await api(url+'/evidence','POST',{
      expectedRevision:m.revision,kind:$('evidence_kind').value,
      text:$('evidence_text').value,sourceRef:$('evidence_source').value,
      confidence:value===''?null:Number(value)
    });
    toast('Evidence saved as pending at Revision '+result.memory.revision);
  },'Add as Pending');
}
async function openProfileMemory(scope,gid=null,fromWorkspace=scope==='group'){
  const url=scope==='global'?'/api/memory/global':'/api/groups/'+gid+'/memory';
  const title=scope==='global'?'Global Memory':'SessionGroup Memory';
  const [{memory:m},{settings:auto},queueReport]=await Promise.all([
    api(url),api('/api/memory/auto'),
    scope==='group'?api('/api/groups/'+gid+'/memory/auto'):Promise.resolve(null)
  ]);
  openModal(title,c=>{
    if(fromWorkspace)workspaceBack(c);
    const info=document.createElement('div');info.className='hint';
    info.textContent=(scope==='global'?
      'มุมมองของ Nori ต่อผู้ใช้และสภาพแวดล้อมที่ใช้งานได้ทุก SessionGroup':
      'ความชอบและมุมมองเฉพาะกลุ่ม ไม่เขียนทับ Global Memory')+
      ' · Revision '+m.revision+(m.updatedAt?' · อัปเดต '+escapeTime(m.updatedAt):'')+
      ' · ประวัติย้อนหลัง '+m.retention+' รุ่น (ฉบับปัจจุบันเก็บเสมอ)';
    c.append(info);
    const autoStatus=document.createElement('p');autoStatus.className='hint';
    autoStatus.textContent='Automatic Memory: '+(auto.enabled?'ON':'OFF')+
      '. Nori learns from completed user messages without approval. Memory never grants Tool permissions or changes tasks.';
    c.append(autoStatus,btn('Memory Records & Corrections','secondary',()=>openProfileEvidence(scope,gid).catch(e=>toast(e.message))));
    if(scope==='group'&&queueReport?.status){
      const report=queueReport.status;
      const counts=document.createElement('p');counts.className='hint';
      counts.textContent='Memory queue · pending '+report.queued+
        ' · deferred '+(report.deferred||0)+' · processing '+report.running+' · completed '+report.done+
        ' · failed '+report.failed+' · skipped '+report.skipped+
        ' · overflow '+(report.queueOverflowCount||0);
      c.append(counts);
      if(report.lastError){
        const error=document.createElement('p');error.className='hint';
        error.textContent='Latest extraction error: '+report.lastError;
        c.append(error);
      }
      if(report.failed>0){
        c.append(btn('Retry failed Memory jobs','secondary',async()=>{
          try{
            const result=await api('/api/groups/'+gid+'/memory/auto/retry','POST',{});
            toast('Requeued '+result.retried+' Memory jobs');
            await openProfileMemory(scope,gid,fromWorkspace);
          }catch(e){toast(e.message)}
        }));
      }
    }
    c.append(btn(auto.enabled?'Pause Automatic Memory':'Enable Automatic Memory','secondary',async()=>{
      try{
        await api('/api/memory/auto','PUT',{expectedRevision:auto.revision,enabled:!auto.enabled});
        await openProfileMemory(scope,gid,fromWorkspace);
      }catch(e){toast(e.message)}
    }));
    const autoModelLabel=document.createElement('label');
    autoModelLabel.textContent='Automatic Memory extraction model (optional)';
    const autoModel=document.createElement('select');autoModel.id='auto_memory_model';
    const choices=[{id:'',name:'Use the Ollama model chosen in Chat'},...state.models];
    if(auto.model&&!choices.some(x=>x.id===auto.model))choices.push({id:auto.model,name:auto.model+' (configured)'});
    for(const choice of choices){
      const option=document.createElement('option');option.value=choice.id;option.textContent=choice.name;
      autoModel.append(option);
    }
    autoModel.value=auto.model||'';
    autoModelLabel.append(autoModel);c.append(autoModelLabel);
    c.append(btn('Save Auto Memory model','secondary',async()=>{
      try{
        await api('/api/memory/auto','PUT',{expectedRevision:auto.revision,
          enabled:auto.enabled,model:autoModel.value});
        await openProfileMemory(scope,gid,fromWorkspace);
      }catch(e){toast(e.message)}
    }));
    for(const [key,label] of [
      ['preferences','ความชอบ / รูปแบบการสนทนา'],
      ['notes','บริบท / สิ่งแวดล้อม / หมายเหตุ'],
      ['observations','สิ่งที่สังเกต (อาจไม่ถูกต้อง)'],
      ['inferences','ข้ออนุมานของ AI (สมมติฐาน ไม่ใช่ข้อเท็จจริง)']
    ]){
      const field=input(label,m[key]||'',true);field.el.id='profile_'+key;
      field.el.rows=2;field.el.maxLength=20000;c.append(field.wrapper);
    }
    const keep=document.createElement('label');
    keep.textContent='เก็บ Revision ก่อนหน้า (0–50) · เกินจำนวนแล้วลบรุ่นเก่าที่สุดอัตโนมัติ';
    const select=document.createElement('select');
    select.id='profile_retention';select.style.maxWidth='100%';
    for(const n of [0,1,2,3,5,10,20,30,50]){
      const option=document.createElement('option');option.value=String(n);option.textContent=String(n)+' รุ่นก่อนหน้า';
      select.append(option);
    }
    select.value=String(m.retention??5);
    keep.append(select);c.append(keep);
    const history=btn('ดูประวัติ Revision','secondary',async()=>{
      try{
        const report=(await api(url+'/revisions')).history;
        openModal(title+' · Revision History',container=>{
          const status=document.createElement('div');status.className='hint';
          status.textContent='เก็บฉบับปัจจุบันเสมอ + ย้อนหลัง '+report.retention+' รุ่น · มี '+report.previousCount+
            ' รุ่นก่อนหน้า · Integrity: '+(report.verification.valid?'ผ่าน':'ผิดพลาด')+
            ' · เป็นประวัติของ Memory เท่านั้น ไม่จำกัดหรือทำลาย OngoingUnderstanding';
          container.append(status);
          for(const entry of report.revisions){
            const label='Revision '+entry.revision+(entry.revision===report.currentRevision?' (ปัจจุบัน)':'')+
              ' · '+escapeTime(entry.updatedAt);
            const view=btn(label,'secondary',async()=>{
              try{
                const selected=(await api(url+'/revisions/'+entry.revision)).memory;
                openModal(title+' · Revision '+entry.revision,c=>{
                  const p=document.createElement('pre');p.textContent=JSON.stringify(selected,null,2);c.append(p);
                });
              }catch(e){toast(e.message)}
            });
            container.append(view);
          }
        });
      }catch(e){toast(e.message)}
    });
    c.append(history);
  },async()=>{
    const updated=await api(url,'PUT',{
      expectedRevision:m.revision,
      preferences:$('profile_preferences').value,
      notes:$('profile_notes').value,
      observations:$('profile_observations').value,
      inferences:$('profile_inferences').value,
      retention:Number($('profile_retention').value)
    });
    toast('บันทึก '+title+' Revision '+updated.memory.revision+
      ' · เก็บย้อนหลัง '+updated.memory.retention+' รุ่น');
  });
}
$('globalMemory').onclick=()=>openProfileMemory('global').catch(e=>toast(e.message));
async function openSettings(){
  const {settings}=await api('/api/providers/settings');
  openModal('Settings',content=>{
    const choices=document.createElement('div');choices.className='workspaceActions';
    for(const provider of settings.providers){
      choices.append(btn(provider.label,'secondary',()=>openProviderSettings(provider.id).catch(e=>toast(e.message))));
    }
    content.append(choices);
  });
}
$('settingsBtn').onclick=()=>openSettings().catch(e=>toast(e.message));

async function openProviderSettings(provider){
  let {settings}=await api('/api/providers/settings');
  const cloud=provider!=='ollama';
  openModal('Settings · '+providerName(provider),content=>{
    content.append(btn('‹ Settings','secondary compact dialogBack',()=>openSettings().catch(e=>toast(e.message))));
    const field=input(cloud?'API key':'URL ของ Ollama',cloud?'':settings.ollama.url);
    field.el.id='providerConnectionValue';
    field.el.type=cloud?'password':'url';
    field.el.maxLength=cloud?512:500;
    field.el.autocomplete=cloud?'new-password':'off';
    if(cloud)field.el.placeholder='ใส่คีย์ใหม่เพื่อบันทึก';
    const hint=document.createElement('p');hint.className='hint';
    const status=document.createElement('p');status.className='hint';status.setAttribute('role','status');
    function showSavedState(){
      if(cloud){
        const connection=settings[provider];
        hint.textContent=connection.configured?
          (connection.source==='environment'?'ใช้ API key จาก Config':'บันทึก API key ไว้ใน Nori แล้ว'):
          providerName(provider)+' ยังไม่มี API key';
        clear.disabled=!connection.configured;
        reset.disabled=connection.source==='environment'||(!connection.configured&&!connection.environmentConfigured);
      }else hint.textContent='ใช้กับโมเดล Ollama ใน Nori ทุก Workspace';
    }
    const controls=document.createElement('div');controls.className='workspaceActions';
    let locked=false;
    async function perform(action){
      if(locked)return;
      locked=true;
      for(const control of controls.children)control.disabled=true;
      field.el.disabled=true;
      try{await action();}
      catch(e){status.textContent=e.message;}
      finally{
        locked=false;
        field.el.disabled=false;
        for(const control of controls.children)control.disabled=false;
        showSavedState();
      }
    }
    function save(payload){
      return perform(async()=>{
        ({settings}=await api('/api/providers/settings','PUT',{expectedRevision:settings.revision,provider,...payload}));
        field.el.value=cloud?'':settings.ollama.url;
        status.textContent='บันทึกการเชื่อมต่อแล้ว';
        await refreshModels();
      });
    }
    const primary=btn('บันทึก','primary',()=>{
      const value=field.el.value.trim();
      if(!value){status.textContent=cloud?'ใส่ API key ก่อนบันทึก':'ใส่ URL ของ Ollama ก่อนบันทึก';return;}
      return save(cloud?{apiKey:value}:{url:value});
    });
    primary.id='saveProviderConnection';
    const test=btn('ทดสอบการเชื่อมต่อ','secondary',()=>perform(async()=>{
      status.textContent='กำลังทดสอบการเชื่อมต่อที่บันทึกไว้…';
      const result=await api('/api/providers/'+provider+'/test','POST');
      status.textContent=result.online?'เชื่อมต่อได้ · '+modelCountText(result):
        result.error||result.reason||'ยังไม่เชื่อมต่อ';
      await refreshModels();
    }));
    const reset=btn('ใช้ค่าจาก Config','secondary',()=>save(cloud?{apiKey:null}:{url:null}));
    const clear=btn('ล้าง API key','secondary',()=>save({apiKey:''}));
    controls.append(primary,test,reset);
    if(cloud)controls.append(clear);
    showSavedState();
    content.append(field.wrapper,hint);
    if(provider==='opencode'){
      const scope=document.createElement('p');scope.className='hint';
      scope.textContent='ใช้คีย์จาก OpenCode Console เพื่อดูโมเดล Console, Go และผู้ให้บริการที่เชื่อมไว้กับ Workspace';
      content.append(scope);
    }
    content.append(controls,status);
  });
}
async function openLocalComputerTools(gid){
  try {
    const [r,permissionInfo]=await Promise.all([
      api('/api/groups/'+gid+'/plugins/LocalComputer/tools'),
      api('/api/groups/'+gid+'/plugin-access')
    ]);
    const all=r.tools||[];
    const canExecute=!!permissionInfo.access.enabled?.LocalComputer;
    const permission=permissionInfo.access.permissions?.LocalComputer||'ask';
    openModal('Local Computer · Tools',container=>{
      const intro=document.createElement('p');intro.className='hint';intro.textContent='อ่าน Metadata ของเครื่องมือได้เสมอ แม้ Plugin ยังปิดอยู่ · '+all.length+' tools · Permission: '+(permission==='allow'?'Allow All':'Ask Before Use')+(canExecute?'':' · เครื่องมือยังไม่เปิดใช้งาน');
      const search=input('ค้นหาเครื่องมือ');search.el.placeholder='เช่น list_directory, git_status';
      const toolLabel=document.createElement('label');toolLabel.textContent='เครื่องมือ';
      const selector=document.createElement('select');selector.style.maxWidth='none';selector.style.width='100%';
      const description=document.createElement('div');description.className='hint';
      const metadata=document.createElement('pre');metadata.style.maxHeight='190px';metadata.style.overflow='auto';metadata.style.fontSize='11px';
      const args=input('Arguments (JSON)',JSON.stringify({path:'.'},null,2),true);
      args.el.style.fontFamily='Consolas,monospace';args.el.style.minHeight='105px';
      const refresh=()=>{
        const found=all.filter(t=>(t.name+' '+t.description).toLowerCase().includes(search.el.value.toLowerCase()));
        selector.replaceChildren();
        for(const t of found){const opt=document.createElement('option');opt.value=t.name;opt.textContent=t.name;selector.append(opt);}
        const selected=found.find(x=>x.name==='list_directory');if(selected)selector.value=selected.name;
        update();
      };
      const update=()=>{
        const t=all.find(x=>x.name===selector.value);
        description.textContent=t?(t.description+' · Risk: '+(t.metadata?.safety||'unknown')):'ไม่พบเครื่องมือ';
        metadata.textContent=t?JSON.stringify({name:t.name,metadata:t.metadata,inputSchema:t.inputSchema},null,2):'';
        if(t?.name==='list_directory')args.el.value=JSON.stringify({path:'.'},null,2);
        else if(t?.name==='git_status')args.el.value=JSON.stringify({repo_path:'.'},null,2);
        else args.el.value='{}';
      };
      selector.onchange=update; search.el.oninput=refresh;
      toolLabel.append(selector);
      const review=btn(canExecute?(permission==='allow'?'เรียก Tool (Allow All)':'ตรวจสอบก่อนเรียก Tool'):'เปิด Plugin ก่อนใช้งาน','primary',async()=>{
        const t=all.find(x=>x.name===selector.value);if(!t)return toast('กรุณาเลือกเครื่องมือ');
        let argumentsObject;
        try{argumentsObject=JSON.parse(args.el.value);}catch{return toast('Arguments ไม่ใช่ JSON ที่ถูกต้อง');}
        try{
          const a=(await api('/api/groups/'+gid+'/plugins/LocalComputer/prepare','POST',{toolName:t.name,arguments:argumentsObject})).approval;
          if(a.requiresConfirmation)openModal('ยืนยันการเรียกเครื่องมือ',c=>{
            const warning=document.createElement('p');warning.className='hint';
            warning.textContent='เครื่องมือนี้ทำงานบน Windows ด้วยสิทธิ์ของผู้ใช้ที่เปิด Nori · Plugin: '+a.plugin+' · Risk: '+a.risk+' · Ticket จะหมดอายุใน 2 นาที';
            const heading=document.createElement('strong');heading.textContent=a.toolName;
            const text=document.createElement('pre');text.textContent=JSON.stringify(a.arguments,null,2);
            c.append(warning,heading,text);
          },async()=>{
            const result=await api('/api/groups/'+gid+'/plugins/LocalComputer/execute','POST',{ticketId:a.ticketId,confirmed:true});
            setTimeout(()=>openModal('ผลการเรียก '+a.toolName,c=>{
              const status=document.createElement('div');status.textContent=result.execution.success?'สำเร็จ':'Tool แจ้งข้อผิดพลาด';status.className='hint';
              const pre=document.createElement('pre');pre.textContent=JSON.stringify(result.execution.result,null,2);c.append(status,pre);
            }),20);
          },'อนุมัติและเรียกใช้งาน');
          else {
            const result=await api('/api/groups/'+gid+'/plugins/LocalComputer/execute','POST',{ticketId:a.ticketId,confirmed:false});
            openModal('ผลการเรียก '+a.toolName,c=>{
              const status=document.createElement('div');status.textContent=result.execution.success?'สำเร็จ':'Tool แจ้งข้อผิดพลาด';status.className='hint';
              const pre=document.createElement('pre');pre.textContent=JSON.stringify(result.execution.result,null,2);c.append(status,pre);
            });
          }
        }catch(e){toast(e.message);}
      });
      review.disabled=!canExecute;
      container.append(intro,search.wrapper,toolLabel,description,metadata,args.wrapper,review);refresh();
    });
  }catch(e){toast(e.message);}
}
$('pluginsBtn').onclick=async()=>{
  try {
    const gid=state.groupId;
    const accessUrl='/api/groups/'+gid+'/plugin-access';
    const [result,groupAccess]=await Promise.all([api('/api/plugins'),gid?api(accessUrl):Promise.resolve(null)]);
    if(state.groupId!==gid)return;
    const plugins=result.plugins||[];
    let access=groupAccess?.access;
    const activeGroup=state.groups.find(g=>g.id===gid);
    openModal('SessionGroup Plugins & Permissions',c=>{
      const note=document.createElement('div');note.className='hint';
      note.textContent='ขอบเขตสิทธิ์: '+(gid?(activeGroup?.name||gid):'กรุณาเลือก SessionGroup')+
        ' · การตั้งค่า Allow / Ask ใช้ร่วมกันทุก Session ทั้งปัจจุบันและที่จะสร้างในกลุ่มนี้ รวม Session ที่เกิดจาก Rollover · SessionGroup อื่นไม่รับสิทธิ์นี้';
      c.append(note);
      if(gid&&access){
        const section=document.createElement('div');
        section.id='groupPluginPermissionPanel';section.className='pluginItem';
        const heading=document.createElement('strong');
        heading.textContent='SessionGroup · สถานะและสิทธิ์ Plugin';
        section.append(heading);
        const explanation=document.createElement('p');explanation.className='hint';
        explanation.textContent='เลือกโหมดของ LocalComputer และ WebAccess เพื่อบันทึกสถานะเปิดใช้งานพร้อมสิทธิ์ใน SessionGroup นี้ · Ask Before Use ขออนุญาตสำหรับเครื่องมือที่ต้องยืนยัน · Allow All ใช้เครื่องมือในขอบสิทธิ์ของ Plugin ได้โดยไม่ถามซ้ำ';
        section.append(explanation);
        const pluginModeLabels={off:'ปิดใช้งาน',ask:'เปิดใช้งาน · Ask Before Use',allow:'เปิดใช้งาน · Allow All'};
        const managedControls=new Map();
        const activeMode=id=>access.enabled?.[id]===true?(access.permissions?.[id]||'ask'):'off';
        for(const pluginId of ['LocalComputer','OngoingUnderstanding','CreativeApps','WebAccess','EpiWeave']){
          if(!plugins.some(p=>p.id===pluginId))continue;
          const managed=pluginId==='LocalComputer'||pluginId==='WebAccess';
          const label=document.createElement('label');
          label.textContent=managed?pluginId:pluginId+' · '+(access.enabled?.[pluginId]===true?'Enabled':'Default/Disabled');
          const select=document.createElement('select');
          select.id='groupPermission-'+pluginId;
          select.dataset.groupPermission=pluginId;
          select.style.width='100%';select.style.maxWidth='none';
          const options=managed?pluginModeLabels:{ask:'Ask Before Use',allow:'Allow for this SessionGroup'};
          for(const [mode,text] of Object.entries(options)){
            const option=document.createElement('option');option.value=mode;option.textContent=text;select.append(option);
          }
          label.append(select);section.append(label);
          if(managed){
            select.value=activeMode(pluginId);
            managedControls.set(pluginId,select);
            select.onchange=async()=>{
              const mode=select.value,previous=activeMode(pluginId);
              if(mode===previous)return;
              const acknowledge=mode==='allow';
              const exposure=pluginId==='LocalComputer'
                ? 'เครื่องมืออาจเข้าถึงข้อมูลและเปลี่ยนระบบ Windows ได้จริง'
                : 'คำค้นหาอาจถูกส่งให้ผู้ให้บริการค้นหา และเว็บไซต์ปลายทางจะเห็นคำขอ';
              const allowDetail=pluginId==='LocalComputer'
                ? 'รวม Shell, Process และ Git'
                : 'รวมการคลิก กรอกฟอร์ม และดาวน์โหลดผ่าน Browser';
              if((acknowledge||(previous==='off'&&mode==='ask'))&&!window.confirm(
                pluginId+' · '+pluginModeLabels[mode]+' ใน SessionGroup '+(activeGroup?.name||gid)+'? '+exposure+
                (acknowledge?' · เครื่องมือจะทำงานโดยไม่ถามทุกคำสั่ง '+allowDetail:'')
              )){
                select.value=previous;return;
              }
              const controls=Array.from(section.querySelectorAll('select'));
              for(const control of controls)control.disabled=true;
              try{
                access=(await api('/api/groups/'+gid+'/plugins/'+pluginId+'/mode','PUT',{
                  mode,expectedRevision:access.revision,acknowledgedRisk:acknowledge
                })).access;
                toast('บันทึก '+pluginId+' · '+pluginModeLabels[activeMode(pluginId)]+' แล้ว');
              }catch(e){
                try{access=(await api(accessUrl)).access;}catch{}
                toast(e.message);
              }finally{
                for(const [id,control] of managedControls)control.value=activeMode(id);
                for(const control of controls)control.disabled=false;
              }
            };
            continue;
          }
          select.value=access.permissions?.[pluginId]||'ask';
          select.onchange=async()=>{
            const selected=select.value,previous=access.permissions?.[pluginId]||'ask';
            if(selected===previous)return;
            if(selected==='allow'&&!window.confirm(
              'Allow '+pluginId+' ใน SessionGroup '+(activeGroup?.name||gid)+
              ' ใช้ร่วมกันทุก Session รวม Session ที่สร้างใหม่ โดยไม่ถามก่อนเรียก Tool ทุกครั้งในขอบสิทธิ์นี้?')){
              select.value=previous;return;
            }
            select.disabled=true;
            try{
              access=(await api('/api/groups/'+gid+'/plugins/'+pluginId+'/permission','PUT',{
                permission:selected,expectedRevision:access.revision,
                acknowledgedRisk:selected==='allow'
              })).access;
              toast('บันทึก '+pluginId+' '+selected.toUpperCase()+' สำหรับทุก Session ใน SessionGroup');
              // Refresh the Plugin cards too so they never display stale permissions.
              await $('pluginsBtn').click();
            }catch(e){
              select.value=previous;toast(e.message);
            }finally{select.disabled=false}
          };
        }
        c.append(section);
      }
      if(!plugins.length){const none=document.createElement('div');none.textContent='ยังไม่มี Plugin';c.append(none);}
      for(const p of plugins){
        const box=document.createElement('div');box.className='pluginItem';
        const title=document.createElement('strong');title.textContent=p.name+' · '+p.version;
        const desc=document.createElement('div');desc.textContent=p.description;
        const kind=document.createElement('small');kind.textContent=(p.capabilities.skill?'Skill ':'')+(p.capabilities.tools?'Tools':'');
        const read=btn('อ่าน skill.md','secondary',async()=>{
          try{const doc=(await api('/api/plugins/'+p.id+'/skill')).plugin;
            openModal(p.name+' · skill.md',content=>{
              const pre=document.createElement('pre');pre.textContent=doc.content;content.append(pre);
            });
          }catch(e){toast(e.message);}
        });
        box.append(title,desc,kind);
        if(p.capabilities.skill)box.append(read);
        if(p.references?.length){
          const refs=btn('เอกสารอ้างอิง ('+p.references.length+')','secondary',()=>{
            openModal(p.name+' · References',container=>{
              const hint=document.createElement('div');hint.className='hint';hint.textContent='อ่านไฟล์ประกอบ Skill ได้แม้ Plugin ยังไม่เปิดใช้งาน · อ่านได้เท่านั้น';container.append(hint);
              for(const file of p.references){
                const button=btn(file,'secondary',async()=>{
                  try{const data=await api('/api/plugins/'+encodeURIComponent(p.id)+'/file?path='+encodeURIComponent(file));
                    openModal(p.name+' / '+file,area=>{const pre=document.createElement('pre');pre.textContent=data.content;area.append(pre);});
                  }catch(e){toast(e.message);}
                });container.append(button);
              }
            });
          });box.append(refs);
        }
        if(p.id!=='LocalComputer'&&p.id!=='WebAccess'){
          const status=document.createElement('small');
          const toggle=btn('','secondary',async()=>{
            if(!gid)return toast('เลือก SessionGroup ก่อน');
            const enabled=access.enabled?.[p.id] ?? (p.id==='OngoingUnderstanding'||(p.capabilities.skill&&!p.capabilities.tools));
            if(!enabled&&p.id==='CreativeApps'&&!window.confirm('เปิด Creative Apps ให้ SessionGroup นี้ใช้งานโปรแกรมสร้างงานจริง (Blender/Unity/Godot/Roblox/MonoGame/CLIP STUDIO) ได้หรือไม่? เมื่อเปิดแล้ว การใช้เครื่องมือยังต้องผ่าน Permission ที่กำหนด'))return;
            if(!enabled&&p.id==='EpiWeave'&&!window.confirm('EpiWeave ใช้คลังความรู้ส่วนกลางหนึ่งชุดร่วมกันทุก SessionGroup การเปิดใช้จะทำให้กลุ่มนี้สามารถค้นข้อมูลที่บันทึกจากกลุ่มอื่นได้ และการลบ Session/SessionGroup จะไม่ลบความรู้ที่เก็บไว้ เปิดใช้งานหรือไม่?'))return;
            try{
              access=(await api('/api/groups/'+gid+'/plugins/'+encodeURIComponent(p.id)+'/enable','PUT',{enabled:!enabled,expectedRevision:access.revision})).access;
              refreshStatus();
            }catch(e){toast(e.message);}
          });
          const refreshStatus=()=>{
            const enabled=access?.enabled?.[p.id] ?? (p.id==='OngoingUnderstanding'||(p.capabilities.skill&&!p.capabilities.tools));
            status.textContent='SessionGroup: '+(!gid?'เลือกกลุ่มก่อน':enabled?'Enabled':'Disabled');
            toggle.textContent=enabled?'Disable for this Group':'Enable for this Group';toggle.disabled=!gid;
          };
          box.append(status,toggle);refreshStatus();
          if(p.id==='CreativeApps'){
            const label=document.createElement('label');label.textContent='Creative Apps Tool Permission';
            const select=document.createElement('select');select.style.maxWidth='none';select.style.width='100%';
            for(const [value,desc] of [['ask','Ask Before Use · ขออนุญาตก่อนตั้งค่าหรือเรียก Tool'],['allow','Allow All · AI เรียก Creative Apps Tools ได้โดยไม่ถามซ้ำ']]){
              const opt=document.createElement('option');opt.value=value;opt.textContent=desc;select.append(opt);
            }
            select.value=access?.permissions?.CreativeApps||'ask';select.disabled=!gid;
            select.onchange=async()=>{
              if(!gid)return;
              const next=select.value,previous=access.permissions?.CreativeApps||'ask';
              if(next==='allow'&&!window.confirm('Allow All จะอนุญาตให้ AI ตั้งค่าการเชื่อมต่อและใช้เครื่องมือแก้โปรเจกต์ใน Creative Apps โดยไม่ถามทุกคำสั่ง ยอมรับความเสี่ยงหรือไม่?')){
                select.value=previous;return;
              }
              try{
                access=(await api('/api/groups/'+gid+'/plugins/CreativeApps/permission','PUT',
                  {permission:next,expectedRevision:access.revision,acknowledgedRisk:next==='allow'})).access;
                select.value=access.permissions?.CreativeApps||'ask';toast('บันทึกสิทธิ์ Creative Apps แล้ว');
              }catch(e){select.value=previous;toast(e.message)}
            };
            label.append(select);
            const tip=document.createElement('div');tip.className='hint';
            tip.textContent='ใช้ผ่านแชทได้เลย เช่น “Blender อยู่ที่ T:\\Programs\\Blender\\blender.exe” หรือ “โปรเจกต์ Godot อยู่ที่ T:\\Games\\MyProject” AI จะตรวจพาธและขออนุญาตก่อนบันทึก';
            const metadataButton=btn('ดู Creative Apps Tools','secondary',async()=>{
              if(!gid)return toast('กรุณาเลือก SessionGroup');
              try{
                const response=await api('/api/groups/'+gid+'/plugins/CreativeApps/tools');
                openModal('Creative Apps · Tools',content=>{
                  const head=document.createElement('div');head.className='hint';head.textContent='อ่าน Metadata ได้แม้ไม่ได้เปิดใช้ Plugin · '+response.tools.length+' Tools';
                  const pre=document.createElement('pre');pre.textContent=JSON.stringify(response.tools.map(x=>({name:x.name,description:x.description,inputSchema:x.inputSchema})),null,2);
                  content.append(head,pre);
                });
              }catch(e){toast(e.message)}
            });
            box.append(label,tip,metadataButton);
          }
          if(p.id==='EpiWeave'){
            const hint=document.createElement('div');hint.className='hint';
            hint.textContent='Global Knowledge Graph · คลังความรู้ชุดเดียวทุก SessionGroup · ข้อมูลอยู่ใน Data/Global/EpiWeave · การลบ Session/Group ไม่ลบคลังนี้ · Reset-Data.cmd เป็นคำสั่งผู้ใช้เท่านั้น';
            const modeLabel=document.createElement('label');modeLabel.textContent='EpiWeave Knowledge Tool Permission';
            const mode=document.createElement('select');mode.style.width='100%';mode.style.maxWidth='none';
            for(const [value,label] of [['ask','Ask Before Use · ยืนยันก่อนค้นหรือบันทึกความรู้'],['allow','Allow All · AI ค้นและบันทึกความรู้ในคลังกลางได้โดยไม่ถามซ้ำ']]){
              const option=document.createElement('option');option.value=value;option.textContent=label;mode.append(option);
            }
            mode.value=access?.permissions?.EpiWeave||'ask';mode.disabled=!gid;
            mode.onchange=async()=>{
              if(!gid)return;
              const previous=access.permissions?.EpiWeave||'ask',selected=mode.value;
              if(selected==='allow'&&!window.confirm('Allow All ของ EpiWeave อนุญาตให้ Nori ค้นและเขียนความรู้ที่ทุก SessionGroup เข้าถึงได้โดยไม่ขออนุญาตรายครั้ง คุณยอมรับการใช้คลังร่วมกันนี้หรือไม่?')){
                mode.value=previous;return;
              }
              try{
                access=(await api('/api/groups/'+gid+'/plugins/EpiWeave/permission','PUT',
                  {permission:selected,expectedRevision:access.revision,acknowledgedRisk:selected==='allow'})).access;
                mode.value=access.permissions?.EpiWeave||'ask';
                toast('บันทึก EpiWeave Knowledge Tool Permission แล้ว');
              }catch(e){mode.value=previous;toast(e.message);}
            };
            modeLabel.append(mode);
            const inspect=btn('ดู EpiWeave Tools','secondary',async()=>{
              if(!gid)return toast('เลือก SessionGroup ก่อน');
              try{
                const result=await api('/api/groups/'+gid+'/plugins/EpiWeave/tools');
                openModal('EpiWeave · Knowledge Tools',container=>{
                  const note=document.createElement('div');note.className='hint';
                  note.textContent='ดู Tool Metadata ได้แม้ยังไม่ได้ Enable · คลังความรู้ทั้งหมดอยู่ที่ Data/Global/EpiWeave ไม่อยู่ใต้ SessionGroup';
                  const pre=document.createElement('pre');pre.textContent=JSON.stringify(result.tools,null,2);
                  container.append(note,pre);
                });
              }catch(e){toast(e.message);}
            });
            box.append(hint,modeLabel,inspect);
            if(gid)appendKnowledgeImportControls(box,gid,()=>access);
          }
          if(p.id==='OngoingUnderstanding'){
            const permissionLabel=document.createElement('label');permissionLabel.textContent='AI Memory Write Permission';
            const mode=document.createElement('select');mode.style.maxWidth='none';mode.style.width='100%';
            for(const [value,label] of [['ask','Ask Before Use · ถามก่อนบันทึกความจำ'],['allow','Allow All · AI บันทึกได้โดยไม่ถามซ้ำ']]){
              const option=document.createElement('option');option.value=value;option.textContent=label;mode.append(option);
            }
            mode.value=access?.permissions?.OngoingUnderstanding||'ask';mode.disabled=!gid;
            mode.onchange=async()=>{
              if(!gid)return;
              const selected=mode.value,old=access.permissions?.OngoingUnderstanding||'ask';
              if(selected==='allow'&&!window.confirm('อนุญาตให้ Nori บันทึกความจำแบบอัตโนมัติใน SessionGroup นี้โดยไม่ถามก่อนทุกครั้งหรือไม่? ความจำอาจมีข้อผิดพลาดจาก AI และมี Revision History ให้ตรวจย้อนหลัง')){
                mode.value=old;return;
              }
              try{
                access=(await api('/api/groups/'+gid+'/plugins/OngoingUnderstanding/permission','PUT',
                  {permission:selected,expectedRevision:access.revision,acknowledgedRisk:selected==='allow'})).access;
                mode.value=access.permissions?.OngoingUnderstanding||'ask';
                toast('บันทึก Memory Write Permission แล้ว');
              }catch(e){mode.value=old;toast(e.message);}
            };
            permissionLabel.append(mode);
            const inspect=btn('อ่านความจำ / Revision History','secondary',async()=>{
              if(!gid)return;
              try{
                const record=await api('/api/groups/'+gid+'/understanding/versioned');
                const versions=await api('/api/groups/'+gid+'/understanding/revisions?limit=30');
                openModal(p.name+' · Group Memory',c=>{
                  const info=document.createElement('div');info.className='hint';
                  info.textContent='Revision '+record.record.revision+' · '+versions.history.total+' revision(s) · SQLite แยกกลุ่ม';
                  const pre=document.createElement('pre');pre.textContent=JSON.stringify(record.record.understanding,null,2);
                  c.append(info,pre);
                });
              }catch(e){toast(e.message);}
            });
            box.append(permissionLabel,inspect);
          }
        }
        if(p.id==='WebAccess'){
          const hint=document.createElement('div');hint.className='hint';
          hint.textContent='Web Search / Reader / Browser / Downloads · อ่านเว็บสาธารณะได้หลังเปิด Plugin · การคลิก/กรอก/ดาวน์โหลดใช้สิทธิ์ Ask/Allow · ไม่เปิดเว็บภายในเครื่อง';
          const providerInfo=document.createElement('div');providerInfo.className='hint';
          providerInfo.textContent='กำลังตรวจ Search Providers...';
          if(gid)api('/api/groups/'+gid+'/plugins/WebAccess/providers').then(r=>{
            providerInfo.textContent='Search: '+r.providers.map(x=>x.name+' ('+(x.configured?'Ready':'Not configured')+')').join(' · ')+' · Wikipedia ค้นเฉพาะสารานุกรม ไม่ใช่เว็บทั้งหมด';
          }).catch(e=>providerInfo.textContent='Search Provider status: '+e.message);
          const infoButton=btn('ดูเครื่องมือ Web Access ทั้งหมด','secondary',async()=>{
            if(!gid)return;
            try{const r=await api('/api/groups/'+gid+'/plugins/WebAccess/tools');
              openModal('Web Access · Tools',c=>{const pre=document.createElement('pre');pre.textContent=JSON.stringify(r.tools.map(t=>({name:t.name,description:t.description,inputSchema:t.inputSchema})),null,2);c.append(pre);});
            }catch(e){toast(e.message);}
          });
          infoButton.disabled=!gid;
          box.append(hint,providerInfo,infoButton);
        }
        if(p.id==='LocalComputer'){
          const open=btn('ดู Metadata / เครื่องมือ','secondary',()=>{if(gid)openLocalComputerTools(gid);});
          open.disabled=!gid;
          box.append(open);
        }
        c.append(box);
      }
    });
  }catch(e){toast(e.message);}
};
let catalogRequest=0;
async function refreshModels({refresh=false}={}){
  const request=++catalogRequest;
  $('connectionText').textContent='กำลังตรวจการเชื่อมต่อ…';
  ui.select.disabled=true;
  try{
    const result=await api('/api/models'+(refresh?'?refresh=1':''));
    if(request!==catalogRequest)return;
    state.models=result.models||[];
    state.unavailableModels=result.unavailableModels||[];
    state.providers=result.providers||[];
    state.online=!!result.online;
    const menu=$('modelProvider');
    menu.replaceChildren();
    for(const provider of state.providers){
      const option=document.createElement('option');
      option.value=provider.id;option.textContent=provider.label;
      menu.append(option);
    }
    setComposerModel(state.preferredModel,state.modelProvider);
  }catch(e){
    if(request!==catalogRequest)return;
    state.online=false;state.models=[];state.unavailableModels=[];
    setComposerModel(state.preferredModel,state.modelProvider);
    $('connectionText').textContent=e.message;
  }
  enableControls();
}
$('refreshModels').onclick=()=>refreshModels({refresh:true});
$('modelProvider').onchange=()=>{
  setComposerModel('',$('modelProvider').value);
  renderContextUsage(null);
  enableControls();
};
ui.select.onchange=async()=>{
  if(!ui.select.value)return;
  state.preferredModel=ui.select.value;
  enableControls();
  if(!state.sessionId)return;
  try{const gid=state.groupId,sid=state.sessionId;await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',{model:ui.select.value});await refreshContextUsage(gid,sid);}
  catch(e){toast(e.message);}
};
$('agentTools').onchange=async()=>{
  if(!state.groupId||!state.sessionId)return;
  try{await api('/api/groups/'+state.groupId+'/sessions/'+state.sessionId,'PATCH',{useTools:$('agentTools').checked});}
  catch(e){toast(e.message);}
};
$('thinkMode').onchange=async()=>{
  if(!state.groupId||!state.sessionId)return;
  try{await api('/api/groups/'+state.groupId+'/sessions/'+state.sessionId,'PATCH',{thinkMode:$('thinkMode').value});}
  catch(e){toast(e.message);}
};
ui.input.oninput=enableControls;
ui.input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();sendMessage();}};
async function stopChat(){
  if(!state.chatStopUrl||state.stopPending)return;
  state.stopPending=true;enableControls();
  try{
    const {stopped}=await api(state.chatStopUrl,'POST',{attemptId:state.chatAttemptId});
    if(stopped)state.chatStopUrl=null;
    else if(state.chatStopUrl)toast('Core ไม่พบการตอบที่กำลังทำงาน');
  }catch(e){toast(e.message);}
  finally{state.stopPending=false;enableControls();}
}
ui.send.onclick=()=>state.busy?stopChat():sendMessage();
function showAgentEvent(message){
  const item=document.createElement('div');item.className='agentEvent';item.textContent=message;
  ui.messages.append(item);scrollBottom();return item;
}
function showApproval(gid,sid,pending){
  const existing=document.getElementById('approval-'+pending.ticketId);
  if(existing)return;
  const card=document.createElement('div');card.className='agentApproval';card.id='approval-'+pending.ticketId;
  const heading=document.createElement('strong');heading.textContent='Nori ขออนุญาตใช้เครื่องมือ: '+pending.toolName;
  const risk=document.createElement('span');risk.className='hint';risk.textContent=(pending.plugin||'Local Computer')+' · '+(pending.risk||'unclassified')+' · อนุมัติคำสั่งนี้เพียงครั้งเดียว';
  const args=document.createElement('pre');args.textContent=JSON.stringify(pending.arguments,null,2);
  const actions=document.createElement('div');actions.className='actions';
  const decide=async approved=>{
    allow.disabled=true;deny.disabled=true;
    try{
      await api('/api/groups/'+gid+'/sessions/'+sid+'/chat/approve','POST',{ticketId:pending.ticketId,approved});
      card.replaceChildren();const note=document.createElement('div');note.textContent=approved?'อนุมัติแล้ว · Nori ดำเนินงานต่อ':'ปฏิเสธการใช้เครื่องมือแล้ว';card.append(note);
    }catch(e){toast(e.message);allow.disabled=false;deny.disabled=false;}
  };
  const deny=btn('ไม่อนุญาต','secondary',()=>decide(false));
  const allow=btn('อนุญาตครั้งนี้','primary',()=>decide(true));
  actions.append(deny,allow);card.append(heading,risk,args,actions);
  ui.messages.append(card);scrollBottom();return card;
}
// Durable Tasks are Group-scoped, intentionally NOT automatic background jobs.
function updateTaskButton(){
  const selected=state.taskId&&state.taskGroupId===state.groupId;
  const button=$('taskInChat');
  button.classList.toggle('hidden',!selected);
  button.textContent=selected?'Task · '+state.taskId.slice(0,8):'';
}
async function showTaskPlanProposal(gid,tid,revision,button){
  const model=ui.select.value;
  if(!model)return toast('เลือก AI Model ในหน้า Chat ก่อน');
  button.disabled=true;
  button.textContent='กำลังขอแผนจาก '+model+' ...';
  try{
    const {proposal}=await api('/api/groups/'+gid+'/tasks/'+tid+'/plan-preview','POST',{
      expectedRevision:revision,model
    });
    if(gid!==state.groupId)return;
    openModal('ตรวจทานแผนที่ AI เสนอ',c=>{
      const note=document.createElement('p');note.className='hint';
      note.textContent='ข้อเสนอนี้ยังไม่ถูกบันทึกและไม่ได้สั่ง Tool ใด ๆ · เพิ่มเฉพาะขั้นตอนใหม่ โดยไม่ลบหรือเปลี่ยนสถานะขั้นตอนเดิม · แก้ไขก่อนอนุมัติได้';
      c.append(note);
      const origin=document.createElement('p');origin.className='hint';
      origin.textContent='Model: '+proposal.model+' · ใช้ได้จนถึง '+escapeTime(proposal.expiresAt);
      c.append(origin);
      if(proposal.rationale){
        const reasoning=document.createElement('p');reasoning.textContent='เหตุผลที่เสนอ: '+proposal.rationale;
        c.append(reasoning);
      }
      if(proposal.risks?.length){
        const caution=document.createElement('p');caution.textContent='ประเด็นที่ควรพิจารณา: '+proposal.risks.join(' · ');
        c.append(caution);
      }
      const inputSteps=input('ขั้นตอนใหม่ที่อนุมัติ (หนึ่งบรรทัดต่อหนึ่งขั้นตอน)',proposal.steps.join('\n'),true);
      inputSteps.el.id='proposedTaskSteps';inputSteps.el.rows=10;inputSteps.el.maxLength=13000;
      c.append(inputSteps.wrapper);
    },async()=>{
      const steps=$('proposedTaskSteps').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      await api('/api/groups/'+gid+'/tasks/'+tid+'/plan-apply','POST',{
        token:proposal.token,expectedRevision:proposal.expectedRevision,steps,confirmed:true
      });
      toast('บันทึกแผนที่ตรวจทานแล้ว · ขั้นตอนเดิมยังอยู่');
    },'อนุมัติและเพิ่มขั้นตอน');
  }catch(e){toast(e.message)}
  finally{button.disabled=false;button.textContent='ให้ AI เสนอขั้นตอนงาน';}
}
async function showTaskStepEvidence(gid,tid,stepId){
  const {task}=await api('/api/groups/'+gid+'/tasks/'+tid);
  if(gid!==state.groupId)return;
  const step=task.steps.find(s=>s.id===stepId);
  if(!step)return toast('ไม่พบขั้นตอนใน Task');
  openModal('บันทึกผลการตรวจสอบ: '+step.title.slice(0,75),container=>{
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='การบันทึกนี้ต้องได้รับการยืนยันจากผู้ใช้ ไม่ใช่เพียงคำตอบของ AI หรือผล Tool ว่าสำเร็จ หากเลือก verified ต้องอธิบายหลักฐานจากการตรวจจริงอย่างน้อย 20 ตัวอักษร';
    container.append(hint);
    const statusLabel=document.createElement('label');
    statusLabel.textContent='สถานะที่ต้องการบันทึก';
    const status=document.createElement('select');
    status.id='taskEvidenceStatus';
    for(const [value,label] of [
      ['pending','ยังไม่เริ่ม'],['in_progress','กำลังดำเนินการ'],
      ['blocked','ติดปัญหา'],['skipped','ข้ามขั้นตอน'],['verified','ตรวจสอบและยืนยันแล้ว']]){
      const option=document.createElement('option');option.value=value;option.textContent=label;status.append(option);
    }
    status.value=step.status;
    statusLabel.append(status);container.append(statusLabel);
    const note=input('เหตุผลและหลักฐานที่ผู้ใช้ตรวจแล้ว',step.verification?.evidenceNote||'',true);
    note.el.id='taskEvidenceNote';note.el.rows=4;note.el.maxLength=2000;
    container.append(note.wrapper);
    const successes=task.actions.filter(a=>a.status==='succeeded').slice(-20);
    const selected=[];
    if(successes.length){
      const heading=document.createElement('p');heading.className='hint';
      heading.textContent='เชื่อม Tool Action ที่สำเร็จ (ไม่ถือว่าเป็นการตรวจผลสุดท้ายโดยอัตโนมัติ)';
      container.append(heading);
      for(const action of successes){
        const label=document.createElement('label');
        const check=document.createElement('input');check.type='checkbox';
        check.checked=!!step.verification?.actionIds?.includes(action.id);
        selected.push({id:action.id,check});
        const desc=document.createElement('span');
        desc.textContent=' '+action.pluginId+' / '+action.toolName+' · '+action.id.slice(0,8);
        label.append(check,desc);container.append(label);
      }
    }
    const save=btn('ยืนยันผลและบันทึกหลักฐาน','primary',async()=>{
      save.disabled=true;
      try{
        await api('/api/groups/'+gid+'/tasks/'+tid+'/progress','POST',{
          expectedRevision:task.revision,stepId:step.id,status:status.value,
          note:note.el.value,actionIds:selected.filter(x=>x.check.checked).map(x=>x.id),
          confirmed:true
        });
        await showTaskDetail(gid,tid);
        toast('บันทึกผลการตรวจสอบพร้อมประวัติแล้ว');
      }catch(e){toast(e.message)}
      finally{save.disabled=false}
    });
    container.append(save);
  });
}
async function showTaskDetail(gid,id){
  const {task}=await api('/api/groups/'+gid+'/tasks/'+id);
  if(gid!==state.groupId)return;
  openModal('Task · '+task.goal.slice(0,85),container=>{
    const intro=document.createElement('p');intro.className='hint';
    intro.textContent='Status: '+task.status+' · Revision: '+task.revision+
      ' · Actions: '+task.actions.length+
      ' · การเลือก Task ไม่ได้สั่งงานเอง ต้องส่งข้อความ Chat เพื่อดำเนินงานต่อ';
    container.append(intro);
    const attach=btn('ใช้ Task นี้ในแชท','secondary',()=>{
      state.taskId=task.id;state.taskGroupId=gid;updateTaskButton();
      $('dialog').close();toast('เลือก Task แล้ว · ส่งข้อความ Chat เพื่อทำต่อ');
    });
    const detach=btn('ยกเลิกการผูก Task กับแชท','secondary',()=>{
      if(state.taskId===task.id){state.taskId=null;state.taskGroupId=null;updateTaskButton();}
      $('dialog').close();
    });
    container.append(attach,detach);
    if(['planned','paused'].includes(task.status)){
      const propose=btn('ให้ AI เสนอขั้นตอนงาน','secondary',()=>showTaskPlanProposal(gid,id,task.revision,propose));
      propose.disabled=!state.online||!ui.select.value||state.busy;
      propose.title='ใช้ AI Model ที่เลือกใน Chat เพื่อเสนอแผน โดยต้องตรวจทานและอนุมัติก่อนบันทึก';
      container.append(propose);
    }
    const summary=input('Checkpoint / ข้อมูลสำหรับทำต่อใน Session ถัดไป',task.summary||'',true);
    summary.el.rows=4;summary.el.maxLength=12000;
    const steps=input('ขั้นตอน (หนึ่งบรรทัดต่อหนึ่งขั้นตอน)',(task.steps||[]).map(s=>s.title).join('\n'),true);
    steps.el.rows=4;
    const statuses=new Map();
    for(const [index,step] of task.steps.entries()){
      const row=document.createElement('label');row.textContent=step.title.slice(0,100)+' — สถานะ';
      const select=document.createElement('select');
      for(const [value,label] of [['pending','ยังไม่ทำ'],['in_progress','กำลังทำ'],['verified','ตรวจสอบสำเร็จ'],['blocked','ติดปัญหา'],['skipped','ข้าม']]){
        const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);
      }
      select.value=step.status;statuses.set(index,select);
      row.append(select);container.append(row);
    }
    const save=btn('บันทึก Checkpoint และขั้นตอน','secondary',async()=>{
      try{
        const titles=steps.el.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
        // Retain step statuses by title where possible.
        const mapped=titles.map((title,index)=>({title,
          status:statuses.get(index)?.value||task.steps.find(x=>x.title===title)?.status||'pending'}));
        await api('/api/groups/'+gid+'/tasks/'+id,'PATCH',{
          expectedRevision:task.revision,summary:summary.el.value,steps:mapped
        });
        await showTaskDetail(gid,id);toast('บันทึก Checkpoint แล้ว');
      }catch(e){toast(e.message)}
    });
    container.append(summary.wrapper,steps.wrapper,save);
    const evidenceTitle=document.createElement('h3');
    evidenceTitle.textContent='ความคืบหน้าและหลักฐาน';
    container.append(evidenceTitle);
    const verified=task.steps.filter(s=>s.status==='verified').length;
    const attested=task.steps.filter(s=>s.status==='verified'&&s.verification?.kind==='operator_attestation').length;
    const progressHint=document.createElement('p');progressHint.className='hint';
    progressHint.textContent='ทั้งหมด '+task.steps.length+' ขั้นตอน · verified '+verified+
      ' · มีการยืนยันพร้อมหลักฐาน '+attested+' · ยังไม่มีหลักฐาน '+(verified-attested)+
      ' · คำตอบ AI หรือ Tool success ไม่ถือเป็นหลักฐานที่ผู้ใช้ยืนยันแล้ว';
    container.append(progressHint);
    for(const step of task.steps){
      const entry=document.createElement('div');entry.className='agentEvent';
      const proof=step.verification?.kind==='operator_attestation'
        ?' · ผู้ใช้ยืนยันพร้อมหลักฐาน'+(step.verification.actionIds?.length?' · อ้างอิง Tool '+step.verification.actionIds.length+' รายการ':'')
        :step.status==='verified'?' · ยังไม่มีหลักฐานประกอบ':'';
      const line=document.createElement('div');
      line.textContent='#'+step.id+' '+step.title+' — '+step.status+proof;
      entry.append(line);
      if(step.verification?.evidenceNote){
        const note=document.createElement('p');note.className='hint';
        note.textContent='บันทึกตรวจสอบ: '+step.verification.evidenceNote;
        entry.append(note);
      }
      if(['planned','paused'].includes(task.status)){
        entry.append(btn('บันทึกสถานะพร้อมหลักฐาน','secondary',()=>showTaskStepEvidence(gid,id,step.id)));
      }
      container.append(entry);
    }
    if(task.progressEvents?.length){
      const history=document.createElement('p');history.className='hint';
      history.textContent='บันทึกการยืนยันความคืบหน้า: '+task.progressEvents.length+' รายการ (ดูย้อนหลังได้ใน Task API)';
      container.append(history);
    }
    if(task.pauseReason){const warning=document.createElement('p');warning.className='hint';warning.textContent=task.pauseReason;container.append(warning);}
    if(task.actions.length){
      const title=document.createElement('h3');title.textContent='Tool Action Ledger';
      container.append(title);
      for(const action of task.actions.slice(-25)){
        const row=document.createElement('div');row.className='agentEvent';
        const status=action.status==='dismissed'?'เลิกรอตรวจ · ผลยังไม่ยืนยัน':action.status;
        row.textContent=(action.pluginId||'')+' / '+action.toolName+' — '+status+' · '+action.id.slice(0,8);
        container.append(row);
        if(action.status==='uncertain'){
          const reconcile=btn('ตรวจสอบผลและยืนยัน','secondary',()=>showTaskReconcile(gid,id,action.id));
          container.append(reconcile);
        }
      }
    }
    if(!['running','needs_review'].includes(task.status)){
      const statusTitle=document.createElement('p');statusTitle.className='hint';
      statusTitle.textContent='การเปลี่ยนสถานะจะไม่สั่ง Tool หรือ AI ให้ทำงาน';
      container.append(statusTitle);
      for(const [value,label] of [['completed','ทำเครื่องหมายว่าเสร็จแล้ว'],['paused','พัก Task'],['cancelled','ปิด Task']]){
        if(task.status===value)continue;
        container.append(btn(label,'secondary',async()=>{
          if(!window.confirm('ยืนยันการเปลี่ยนสถานะ Task เป็น '+value+' ?'))return;
          try{await api('/api/groups/'+gid+'/tasks/'+id,'PATCH',{expectedRevision:task.revision,status:value,note:'User changed Task status in UI'});
          if(['completed','cancelled'].includes(value)&&state.taskId===id){state.taskId=null;state.taskGroupId=null;updateTaskButton();}
          await showTaskDetail(gid,id);
          }catch(e){toast(e.message)}
        }));
      }
    }
  });
}
async function showTaskReconcile(gid,tid,actionId){
  const {task}=await api('/api/groups/'+gid+'/tasks/'+tid);
  const action=task.actions.find(a=>a.id===actionId);
  if(!action||action.status!=='uncertain')return toast('Action ไม่อยู่ในสถานะต้องตรวจสอบ');
  openModal('ตรวจสอบ Tool Action ที่ผลไม่แน่นอน',c=>{
    const label=document.createElement('p');label.textContent=action.pluginId+' / '+action.toolName+
      ' · ตรวจผลจริงก่อนยืนยัน Nori จะไม่สั่ง Tool นี้ซ้ำโดยอัตโนมัติ';
    const outcome=document.createElement('select');outcome.id='taskReconcileOutcome';
    for(const [id,name]of [['verified_succeeded','ตรวจแล้ว: สำเร็จ'],['verified_failed','ตรวจแล้ว: ไม่สำเร็จหรือเกิดผลบางส่วน'],['not_executed','ยืนยันว่าไม่ถูกดำเนินการ']]){
      const option=document.createElement('option');option.value=id;option.textContent=name;outcome.append(option);
    }
    const note=input('หลักฐานหรือเหตุผล (อย่างน้อย 10 ตัวอักษรเมื่อยืนยันผล)','',true);
    note.el.id='taskReconcileNote';note.el.maxLength=2000;
    const dismiss=btn('ลบรายการที่ต้องตรวจ','secondary',async()=>{
      const save=$('dialogSave');
      if(save.disabled)return;
      dismiss.disabled=true;save.disabled=true;
      try{
        await api('/api/groups/'+gid+'/tasks/'+tid+'/reconcile','POST',{
          expectedRevision:task.revision,actionId,outcome:'dismissed',note:note.el.value.trim()
        });
        if(gid===state.groupId&&$('dialog').open&&c.contains(dismiss)){
          await showTaskDetail(gid,tid);
        }
        toast('นำรายการออกจากสถานะรอตรวจแล้ว');
      }catch(e){toast(e.message);}
      finally{dismiss.disabled=false;save.disabled=false;}
    },'เอาออกจากรายการรอตรวจ และเก็บประวัติไว้');
    c.append(label,outcome,note.wrapper,dismiss);
  },async()=>{
    const outcome=$('taskReconcileOutcome').value,note=$('taskReconcileNote').value.trim();
    await api('/api/groups/'+gid+'/tasks/'+tid+'/reconcile','POST',{expectedRevision:task.revision,actionId,outcome,note});
    toast('บันทึกผลการตรวจสอบแล้ว');
  },'บันทึกผลตรวจสอบ');
}
async function openTasks(){
  if(!state.groupId)return;
  const gid=state.groupId;
  try{
    const result=await api('/api/groups/'+gid+'/tasks');
    openModal('Durable Tasks · SessionGroup',c=>{
      const tip=document.createElement('p');tip.className='hint';
      tip.textContent='Task ยังไม่ทำงานเอง สร้างหรือเลือก Task แล้วส่งข้อความ Chat เพื่อทำต่อได้ข้าม Session โดยไม่ Replay Tool เดิม';
      c.append(tip);
      for(const task of result.tasks){
        const row=document.createElement('div');row.className='agentEvent';
        row.append(btn(task.goal.slice(0,80)+' · '+task.status+(task.unresolved?' · ต้องตรวจสอบ':''),
          'secondary',()=>showTaskDetail(gid,task.id)));
        c.append(row);
      }
      const goal=input('สร้าง Task ใหม่ — เป้าหมาย','',true);goal.el.id='newTaskGoal';goal.el.rows=3;goal.el.maxLength=8000;
      const steps=input('ขั้นตอนเริ่มต้น (ไม่บังคับ, หนึ่งบรรทัดต่อหนึ่งขั้นตอน)','',true);
      steps.el.id='newTaskSteps';steps.el.rows=3;
      c.append(goal.wrapper,steps.wrapper);
    },async()=>{
      const goal=$('newTaskGoal').value,steps=$('newTaskSteps').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      const {task}=await api('/api/groups/'+gid+'/tasks','POST',{goal,steps,sessionId:state.sessionId||undefined});
      state.taskId=task.id;state.taskGroupId=gid;updateTaskButton();
      toast('สร้าง Task แล้ว · ส่งข้อความ Chat เพื่อเริ่มทำงาน');
    },'สร้าง Task และเลือกใช้');
  }catch(e){toast(e.message)}
}
$('taskInChat').onclick=openTasks;

const runningChatKey='nori.runningChat';
function rememberChat(gid,requestId){
  try{sessionStorage.setItem(runningChatKey,JSON.stringify({gid,requestId}));}catch{}
}
function forgetChat(){
  try{sessionStorage.removeItem(runningChatKey);}catch{}
}
function chatRequestUrl(gid,requestId){return '/api/groups/'+gid+'/chat/requests/'+requestId;}
async function waitForChatTicket(url,ticket){
  while(!ticket||['running','stopping'].includes(ticket.status)){
    if(ticket)await new Promise(resolve=>setTimeout(resolve,1100));
    ticket=(await api(url)).ticket;
    state.chatAttemptId=ticket.attemptId;
    state.chatStopUrl=ticket.status==='running'?url+'/stop':null;
    enableControls();
  }
  forgetChat();
  return ticket;
}
async function restoreChat(){
  let saved;
  try{saved=JSON.parse(sessionStorage.getItem(runningChatKey));}catch{}
  if(!saved||!state.groups.some(group=>group.id===saved.gid)||typeof saved.requestId!=='string')return;
  const url=chatRequestUrl(saved.gid,saved.requestId);
  state.busy=true;enableControls();
  try{
    const {ticket}=await api(url);
    state.groupId=saved.gid;state.sessionId=ticket.sessionId;
    state.chatAttemptId=ticket.attemptId;
    state.chatStopUrl=ticket.status==='running'?url+'/stop':null;
    renderSidebar();updateHeader();await showSession();
    const final=await waitForChatTicket(url,ticket);
    state.sessionId=final.sessionId;
    await refreshGroups({selectFirst:false});await showSession();
    if(final.status==='interrupted')toast('รอบเดิมหยุดลง กรุณาตรวจสถานะงานก่อนทำต่อ');
  }catch(e){
    if(e.status===404)forgetChat();
    else toast(e.message);
  }finally{
    state.busy=false;state.chatStopUrl=null;state.chatAttemptId=null;enableControls();
  }
}
async function sendMessage(){
  if(state.busy||state.stopPending||!state.viewReady||!state.online)return;
  const draft=ui.input.value,content=draft.trim(),model=ui.select.value,thinkMode=$('thinkMode').value,useTools=$('agentTools').checked;
  if(!content||!state.models.some(choice=>choice.id===model))return;
  let gid=state.groupId,sid=state.sessionId;
  state.busy=true;enableControls();
  if(!sid){
    try{
      const {group,session}=await api('/api/chat/session','POST',{groupId:gid,model});
      gid=state.groupId=group.id;sid=state.sessionId=session.id;
      const sessions=state.sessionLists.get(gid)||[];
      if(!state.groups.some(item=>item.id===gid))state.groups.push(group);
      if(!sessions.some(item=>item.id===sid))state.sessionLists.set(gid,[session,...sessions]);
      renderSidebar();updateHeader();
    }catch(e){
      try{await refreshGroups({selectFirst:false});await showSession();}catch{}
      state.busy=false;enableControls();toast(e.message);
      ui.input.focus();
      return;
    }
  }
  ui.empty.style.display='none';createMessage('user',content);const bubble=createMessage('assistant','',''+model);
  if(ui.input.value===draft)ui.input.value='';
  const chatUrl='/api/groups/'+gid+'/sessions/'+sid+'/chat',requestId=crypto.randomUUID();
  const ticketUrl=chatRequestUrl(gid,requestId);
  rememberChat(gid,requestId);
  state.chatAttemptId=null;
  state.chatStopUrl=ticketUrl+'/stop';
  enableControls();scrollBottom();
  try {
    const taskId=state.taskGroupId===gid?state.taskId:null;
    const response=await fetch(chatUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,content,model,thinkMode,useTools,...(taskId?{taskId}:{})})});
    if(!response.ok){
      const error=await response.json();
      if(error.ticket?.userMessageId&&error.ticket?.assistantId){
        forgetChat();
        sid=state.sessionId=error.ticket.sessionId;
        return;
      }
      if(!ui.input.value)ui.input.value=draft;
      if(response.status<500)forgetChat();
      throw new Error(error.error||'Chat failed');
    }
    if(response.headers.get('Content-Type')?.includes('application/json')){
      const final=await waitForChatTicket(ticketUrl,(await response.json()).ticket);
      sid=state.sessionId=final.sessionId;
      return;
    }
    if(!response.body)throw new Error('Streaming is unavailable');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='',finished=false,lastError='';
    const handle=(block)=>{
      let type='',data='';
      for(const line of block.split(/\r?\n/)){
        if(line.startsWith('event:'))type=line.slice(6).trim();
        if(line.startsWith('data:'))data+=line.slice(5).trim();
      }
      if(!type)return;
      let item={};try{item=JSON.parse(data);}catch{return;}
      if(type==='start')state.chatAttemptId=item.attemptId;
      if(type==='round_continued')showAgentEvent('ทำต่อจากจุดที่บันทึกไว้');
      if(type==='web_review')showAgentEvent('ทำต่อด้วยการอ่านเว็บ ผลเครื่องมือเดิมยังรอตรวจสอบ');
      if(type==='context_compacted')showAgentEvent('จัดบริบทใหม่ใน Session เดิม');
      if(type==='session_continued'){
        sid=state.sessionId=item.sessionId;
        const sessions=state.sessionLists.get(gid)||[];
        if(!sessions.some(session=>session.id===sid))
          state.sessionLists.set(gid,[{id:sid,title:item.title},...sessions]);
        renderSidebar();updateHeader();
      }
      if(type==='token'){bubble.textContent+=item.text||'';scrollBottom();}
      if(type==='agent_step'){showAgentEvent('ค้นหาความสามารถ: '+(item.step||'')+(item.query?' · '+item.query:''));}
      if(type==='tool_proposed'){showAgentEvent('Nori เตรียมใช้: '+item.toolName+' · '+item.permission);}
      if(type==='tool_result'){showAgentEvent((item.success?'สำเร็จ: ':'ไม่สำเร็จ: ')+item.toolName+' · '+item.status);}
      if(type==='approval_required'){showApproval(gid,sid,item);}
      if(type==='approval_resolved'){const card=document.getElementById('approval-'+item.ticketId);if(card)card.remove();}
      if(type==='work_checkpoint_error')toast('บันทึกงานลง OngoingUnderstanding ไม่สำเร็จ');
      if(type==='error'){lastError=item.error||'เกิดข้อผิดพลาดจากผู้ให้บริการโมเดล';}
      if(type==='done'||type==='paused'){
        if(item.assistant?.content)bubble.textContent=item.assistant.content;
        finished=true;forgetChat();
      }
    };
    while(true){
      const result=await reader.read();
      if(result.done)break;
      buffer+=decoder.decode(result.value,{stream:true});
      let idx;while((idx=buffer.indexOf('\n\n'))>=0){handle(buffer.slice(0,idx));buffer=buffer.slice(idx+2);}
    }
    buffer+=decoder.decode();if(buffer.trim())handle(buffer);
    if(!finished)throw new Error(lastError||'Stream closed before completion');
  }catch(e){
    try{
      const final=await waitForChatTicket(ticketUrl);
      sid=state.sessionId=final.sessionId;
      if(final.status==='failed'||final.status==='interrupted')toast(e.message);
      if(final.status==='needs_review')toast('ตรวจผลเครื่องมือก่อนทำงานต่อ');
    }catch{
      toast(e.message);if(!bubble.textContent)bubble.textContent='[ไม่สามารถตอบได้: '+e.message+']';
    }
  }finally{
    state.chatStopUrl=null;state.chatAttemptId=null;enableControls();
    try{await refreshGroups({selectFirst:false});await showSession();}catch(e){toast(e.message);}
    state.busy=false;enableControls();ui.input.focus();
    // The Core may still be creating the successor after the completed Chat
    // stream closes. Poll only this opted-in Session, with a hard 100s bound.
    if(state.groupId===gid&&state.sessionId===sid)
      followAutomaticRollover(gid,sid).catch(e=>toast(e.message));
  }
}
async function followAutomaticRollover(gid,sid){
 const base='/api/groups/'+gid+'/sessions/'+sid+'/auto-rollover';
 let info=await api(base);
 if(!info.settings.enabled&&!['pending','running','completed'].includes(info.status.state))return;
 for(let i=0;i<21;i++){
   if(state.groupId!==gid||state.sessionId!==sid||state.busy)return;
   if(info.status.state==='completed'&&info.status.successorSessionId){
     const successor=info.status.successorSessionId;
     state.sessionId=successor;
     await refreshGroups({selectFirst:false});await showSession();
     return;
   }
   if(info.status.state==='skipped')return;
   if(['failed','interrupted'].includes(info.status.state)){
     toast('Automatic Rollover ไม่ได้สร้าง Session ใหม่: '+(info.status.error||info.status.reason||'ตรวจสอบสถานะ Context'));
     return;
   }
   if(!['checking','pending','running'].includes(info.status.state))return;
   await new Promise(resolve=>setTimeout(resolve,5000));
   info=await api(base);
 }
}
(async()=>{try{await refreshGroups();await refreshModels();await showSession();await restoreChat();}catch(e){toast(e.message);$('connectionText').textContent=e.message;}})();