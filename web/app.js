import {createVoiceComposer,mountVoiceSettings} from './voice-input.js';
import {createLiveVoiceClient,mountLiveVoiceSTTSettings,mountLiveVoiceSTSSettings} from './live-voice.js';
import {mountModelPackagePage} from './model-packages-ui.js';
import {createReadAloudClient,mountReadAloudSettings} from './read-aloud.js';
let disposeModelPackagePage=()=>{};
import {createAttachmentComposer,disposeAttachmentViews,renderCodeBlocks,renderMessageAttachments,renderGroupArchive,renderGroupOutputs} from './attachment-ui.js';

import {createSkillPicker} from './skill-picker.js';
import {createChatActivity} from './chat-activity.js';
import {describeTunnelStatus} from './tunnel-status-ui.js';
import {mountNoriComputer} from './nori-computer-ui.js';

const $ = id => document.getElementById(id);
const state = {groups:[], sessionLists:new Map(), groupId:null, sessionId:null, models:[], nativeVoiceCatalog:null, unavailableModelIds:new Set(), providers:[], modelProvider:'ollama', modelBackendProvider:'ollama', externalIntelligenceProvider:'none', preferredThinkMode:'auto', preferredUseTools:true, online:false, busy:false, chatStopUrl:null, chatAttemptId:null, stopPending:false, pausePending:false, pauseRequested:false, steeringPending:false, steeringDraft:null, activeBubble:null, expanded:new Set(), refreshTimer:null, messagePage:null,viewReady:false,preferredModel:''};
const currentViewStorageKey='nori.currentView';
const scopedGroup=gid=>state.groups.find(g=>g.id===gid)?.sessionExecution==='scoped';
const groupMain=gid=>state.groups.find(g=>g.id===gid)?.rootSessionId||null;
let attachedChatRun=null;
let restoredCurrentView=null;
try{const saved=JSON.parse(sessionStorage.getItem(currentViewStorageKey));
  if(saved&&typeof saved.groupId==='string'&&(typeof saved.sessionId==='string'||saved.sessionId===null))restoredCurrentView=saved;
}catch{}
function persistCurrentView(){
  try{sessionStorage.setItem(currentViewStorageKey,JSON.stringify({groupId:state.groupId,sessionId:state.sessionId}));}catch{}
}
const isExternalControlMode=()=>state.externalIntelligenceProvider==='chatgpt-mcp';
let providerChangePending=false;
let liveTalkNormalProvider=null,liveAgentPrevious=null;
const ui = {groups:$('groups'), messages:$('messages'), empty:$('empty'), input:$('messageInput'), send:$('sendBtn'), pause:$('pauseBtn'), select:$('modelSelect'), toast:$('toast')};
const composerDraftKey=(gid,sid)=>'nori.composerDraft.'+(gid||'workspace')+'.'+(sid||'none');
function persistComposerDraft(){
  try{const key=composerDraftKey(state.groupId,state.sessionId);
    if(ui.input.value)sessionStorage.setItem(key,ui.input.value);else sessionStorage.removeItem(key);
  }catch{}
}
function restoreComposerDraft(gid,sid){
  try{ui.input.value=sessionStorage.getItem(composerDraftKey(gid,sid))||'';}catch{ui.input.value='';}
}
ui.input.addEventListener('input',persistComposerDraft);
const activity=createChatActivity({api,notify:toast,onOpen:()=>{if($('shell').dataset.inspector==='open'){closeSurface();}}});
const activityThinking=$('activityThinking');
const fileDraft=createAttachmentComposer({
  picker:$('attachmentPicker'),trigger:$('attachFiles'),composer:$('composer'),input:ui.input,list:$('composerAttachments'),
  canChange:()=>state.viewReady&&(!isExternalControlMode()||!!state.sessionId)&&!state.stopPending&&!state.steeringPending&&(!state.busy||!!state.chatStopUrl),
  onChange:enableControls,onError:toast
});
const voiceComposer=createVoiceComposer({button:$('voiceInputBtn'),status:$('voiceInputStatus'),input:ui.input,canRecord:()=>!ui.input.disabled&&!state.stopPending&&!state.steeringPending,notify:toast});
const readAloudClient=createReadAloudClient({api,notify:toast});
const liveVoiceClient=createLiveVoiceClient({mode:$('chatMode'),button:$('liveVoiceBtn'),status:$('liveVoiceStatus'),caption:$('liveVoiceCaption'),api,notify:toast,onFinal:submitLiveVoice,onNativeCommitted:event=>{if(event.groupId===state.groupId&&event.sessionId===state.sessionId)return showSession();},onMode:live=>voiceComposer.setModeAllowed(!live)});
async function submitLiveVoice(final){
 if(!final?.text||!final.id)return;
 // Once recognition finalized, stopping the microphone does not revoke the already-finalized Chat input.
 const current=()=>state.groupId===final.gid&&state.sessionId===final.sid;
 for(let i=0;i<200&&current()&&(state.steeringPending||state.stopPending||state.busy&&!state.chatAttemptId||!state.viewReady);i++)await new Promise(r=>setTimeout(r,50));
 if(!current()||state.steeringPending||state.stopPending||state.busy&&!state.chatAttemptId||!state.viewReady){
  // Only an unadmitted final falls back to the original Session's editable draft.
  const append=old=>old+(old&&!/\s$/.test(old)?' ':'')+final.text;
  try{if(current()){ui.input.value=append(ui.input.value);persistComposerDraft();enableControls();}else{const key=composerDraftKey(final.gid,final.sid);sessionStorage.setItem(key,append(sessionStorage.getItem(key)||''));}}catch{}
  toast('LiveTalk final not sent automatically; kept in its Chat draft.');return;
 }
 if(state.busy)await sendChatInput(final);else void sendMessage(final);
}
function attachSpeechButton(root,messageId,gid=state.groupId,sid=state.sessionId){if(!root||!messageId||!gid||!sid)return;let actions=root.querySelector('.messageAudioActions');if(!actions){actions=document.createElement('div');actions.className='messageAudioActions';root.append(actions);}readAloudClient.addButton(actions,{gid,sid,messageId});}
let groupFilesRequest=0;
function openGroupFiles(gid){
  const group=state.groups.find(item=>item.id===gid);
  if(!group)return;
  const request=++groupFilesRequest;
  let archiveList,outputsList;
  inspectorGroup=gid;
  openInspector('GroupFile · '+group.name,content=>{
    content.classList.add('groupFilesContent');
    const archive=document.createElement('section');archive.className='groupFileSection';
    const archiveTitle=document.createElement('h3');archiveTitle.textContent='Archived Attachments';
    archiveList=document.createElement('div');archiveList.id='groupFilesArchiveList';archiveList.className='chatAttachments groupFileList';
    archiveList.textContent='กำลังโหลดไฟล์แนบเก็บถาวร…';
    archive.append(archiveTitle,archiveList);
    const outputs=document.createElement('section');outputs.className='groupFileSection';
    const outputsTitle=document.createElement('h3');outputsTitle.textContent='Generated Files';
    outputsList=document.createElement('div');outputsList.id='groupFilesOutputsList';outputsList.className='chatAttachments groupFileList';
    outputsList.textContent='กำลังโหลดไฟล์ที่สร้าง…';
    outputs.append(outputsTitle,outputsList);
    content.append(archive,outputs);
  });
  const dialog=$('dialog');
  Promise.all([
    api('/api/groups/'+encodeURIComponent(gid)+'/attachments'),
    api('/api/groups/'+encodeURIComponent(gid)+'/outputs')
  ]).then(([archive,outputs])=>{
    if(request!==groupFilesRequest||!dialog.open||!archiveList.isConnected)return;
    renderGroupArchive(archiveList,archive.attachments||[],gid);
    renderGroupOutputs(outputsList,outputs.outputs||[]);
  }).catch(error=>{
    if(request!==groupFilesRequest||!dialog.open||!archiveList.isConnected)return;
    archiveList.textContent=error.message||'โหลดไฟล์แนบเก็บถาวรไม่สำเร็จ';
    outputsList.textContent=error.message||'โหลดไฟล์ที่สร้างไม่สำเร็จ';
  });
}

const skillPicker=createSkillPicker({input:ui.input,popup:$('skillPicker'),list:$('skillOptions'),status:$('skillPickerStatus'),
  scope:()=>state.viewReady?(state.groupId??''):null,
  async load(gid){
    const [catalog,group]=await Promise.all([api('/api/plugins'),gid?api('/api/groups/'+gid+'/plugin-access'):null]);
    return catalog.plugins.filter(plugin=>plugin.capabilities.skill&&
      (group?group.access.enabled[plugin.id]:!plugin.capabilities.tools));
  }
});
const hasChatInput=()=>Boolean(ui.input.value.trim())||fileDraft.hasFiles;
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
let surfaceEpoch=0,inspectorGroup=null,surfacePageScope=null;
let computerPanel=null;
function disposeComputerPanel(){computerPanel?.dispose();computerPanel=null;}
function openNoriComputer(gid){
  const group=state.groups.find(item=>item.id===gid);if(!group)return;
  inspectorGroup=gid;
  openInspector('NoriComputer · '+group.name,content=>{
    computerPanel=mountNoriComputer({container:content,gid,api,notify:toast});
  });
}
let inspectorWidth=420;try{const saved=Number(localStorage.getItem('nori.inspectorWidth'));if(saved>=300&&saved<=760)inspectorWidth=saved;}catch{}
const resizeInspector=$('inspectorResize');
function applyInspectorWidth(value=inspectorWidth,save=false){
 inspectorWidth=Math.min(760,Math.max(300,Math.round(value)));
 $('dialog').style.setProperty('--inspector-width',inspectorWidth+'px');resizeInspector.setAttribute('aria-valuenow',String(inspectorWidth));$('shell').style.setProperty('--inspector-width',inspectorWidth+'px');
 if(save)try{localStorage.setItem('nori.inspectorWidth',String(inspectorWidth));}catch{}
}
let inspectorResizing=false;
resizeInspector.addEventListener('pointerdown',event=>{if(event.button!==0)return;inspectorResizing=true;resizeInspector.setPointerCapture(event.pointerId);event.preventDefault();});
resizeInspector.addEventListener('pointermove',event=>{if(inspectorResizing)applyInspectorWidth(innerWidth-event.clientX);});
resizeInspector.addEventListener('lostpointercapture',()=>{if(inspectorResizing){inspectorResizing=false;applyInspectorWidth(inspectorWidth,true);}});
resizeInspector.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();applyInspectorWidth(event.key==='Home'?300:event.key==='End'?760:inspectorWidth+(event.key==='ArrowLeft'?30:-30),true);});
function syncSurface(){
 const d=$('dialog'),mode=d.open?d.dataset.surface:null;
 const full=mode==='page'||mode==='inspector'&&d.dataset.expanded==='true';
 $('main').inert=full;$('shell').dataset.fullSurface=full?'open':'closed';
 $('shell').dataset.inspector=mode==='inspector'?'open':'closed';$('understandingToggle').setAttribute('aria-expanded',String($('shell').dataset.inspector==='open'));
 activity.syncLayout();
}
function closeSurface(){
 const d=$('dialog');surfaceEpoch++;disposeModelPackagePage();disposeModelPackagePage=()=>{};disposeComputerPanel();parkUnderstanding();
 $('noteScriptFrame')?.remove();
 if(d.open)d.close();
 syncSurface();
}
function setInspectorOpenActivity(){activity.openPane();}
function surfaceNav(mode,scope){
 const nav=$('surfaceNav');nav.replaceChildren();nav.hidden=mode==='modal'||mode==='page'&&!scope;
 const add=(label,action)=>nav.append(btn(label,'surfaceNavButton',()=>{surfaceEpoch++;Promise.resolve().then(action).catch(e=>toast(e.message));}));
 if(mode==='inspector'){
   const gid=inspectorGroup;
   add('Activity',setInspectorOpenActivity);
   if(gid){
     add('Cortex home',()=>openNoriCortex(gid));
     add('GroupFile',()=>openGroupFiles(gid));
     add('GroupStatus',()=>openWorkspaceStatus(gid));
     add('NoriComputer',()=>openNoriComputer(gid));
     add('Understanding',()=>gid===state.groupId?openLiveUnderstanding(gid):openCortexUnderstanding(gid,groupMain(gid)));
     add('Working Plan',()=>openWorkingPlan(gid));
   }
 }else if(scope?.kind==='global'){
   const label=text=>{const e=document.createElement('div');e.className='surfaceNavLabel';e.textContent=text;nav.append(e);};
   label('Main Core');add('Plugin Default',()=>openPluginSettings());add('Role Configuration Default',openRoleDefaults);add('Generation Process Scheduler',openModelScheduler);add('Local Runtime Models',()=>openModelPackages('localpython-models'));
   label('Normal Mode');add('Providers',openSettings);add('Voice Input',openVoiceInputSettings);
   label('LiveTalk Mode');add('LiveTalk STS + LiveAgent',()=>openLiveVoiceSettings('sts'));add('LiveTalk STT',()=>openLiveVoiceSettings('stt'));add('LiveTalk TTS + ReadAloud',openReadAloudSettings);
   label('MCP Control Mode');add('ChatGPT-MCP Tunnel',openChatGPTMcpTunnelSettings);
 }else if(scope?.kind==='group'){
   add('Group Settings',()=>openGroupSettings(scope.gid));add('Plugins & Permissions',()=>openPluginSettings(scope.gid));

 }else if(scope?.kind==='session'){
   add('Session Settings',()=>openSessionSettings(scope.gid,scope.sid));
   add('Group Settings',()=>openGroupSettings(scope.gid));
 }
}
function openSurface(mode,title,setup,saveAction=null,saveLabel='บันทึก',scope=null){
 const d=$('dialog'), content=$('dialogContent'),epoch=++surfaceEpoch;
 const sameMode=d.open&&d.dataset.surface===mode;
 const wasExpanded=sameMode&&mode==='inspector'&&d.dataset.expanded==='true';
 disposeModelPackagePage();disposeModelPackagePage=()=>{};
 disposeComputerPanel();
 if(d.open&&!sameMode)d.close();
 parkUnderstanding();
 content.querySelectorAll('.groupFileList').forEach(disposeAttachmentViews);
 content.classList.remove('groupFilesContent');
 content.replaceChildren();delete content.dataset.workingPlanScope;d.dataset.surface=mode;d.dataset.expanded=String(wasExpanded);
 surfacePageScope=mode==='page'?scope:null;
 $('dialogTitle').textContent=title;$('dialogSave').textContent=saveLabel;
 $('dialogFooter').hidden=!saveAction;$('dialogSave').classList.toggle('hidden',!saveAction);$('dialogSave').disabled=false;
 const saveStatus=$('dialogSaveStatus');saveStatus.textContent='';saveStatus.dataset.state='';content.oninput=()=>{if(saveStatus.dataset.state==='saved'){saveStatus.textContent='';saveStatus.dataset.state='';}};
 $('surfaceExpand').hidden=mode!=='inspector';resizeInspector.hidden=mode!=='inspector';applyInspectorWidth();
 $('surfaceExpand').textContent='↔';$('surfaceExpand').title='ขยาย Inspector';$('surfaceExpand').setAttribute('aria-pressed',String(wasExpanded));
 surfaceNav(mode,scope);
 setup(content);
 $('dialogForm').onsubmit=async event=>{
  event.preventDefault();if(!saveAction){closeSurface();return;}
  try{$('dialogSave').disabled=true;saveStatus.textContent='Saving…';saveStatus.dataset.state='saving';await saveAction();if(surfaceEpoch===epoch){if(scope?.kind==='global'&&mode==='page'){saveStatus.textContent='Saved';saveStatus.dataset.state='saved';}else closeSurface();}}
  catch(e){if(surfaceEpoch===epoch){saveStatus.textContent=e.message;saveStatus.dataset.state='error';}toast(e.message);}finally{if(surfaceEpoch===epoch)$('dialogSave').disabled=false;}
 };
 if(!d.open){if(mode==='modal')d.showModal();else d.show();}
 if(mode!=='modal')closeSidebar();
 syncSurface();d.scrollTop=0;content.scrollTop=0;
 if(!d.contains(document.activeElement))$('dialogClose').focus({preventScroll:true});
}
function openModal(title,setup,saveAction=null,saveLabel='บันทึก'){openSurface('modal',title,setup,saveAction,saveLabel);}
function openInspector(title,setup,saveAction=null,saveLabel='บันทึก'){openSurface('inspector',title,setup,saveAction,saveLabel);}
function openGlobalPage(title,setup,saveAction=null,saveLabel='บันทึก'){openSurface('page',title,setup,saveAction,saveLabel,{kind:'global'});}
function openGroupPage(gid,title,setup,saveAction=null,saveLabel='บันทึก'){openSurface('page',title,setup,saveAction,saveLabel,{kind:'group',gid});}
function openSessionPage(gid,sid,title,setup,saveAction=null,saveLabel='บันทึก'){openSurface('page',title,setup,saveAction,saveLabel,{kind:'session',gid,sid});}
$('dialogClose').onclick=closeSurface;
$('surfaceExpand').onclick=()=>{
 const d=$('dialog'),expanded=d.dataset.expanded==='true';d.dataset.expanded=String(!expanded);
 $('surfaceExpand').setAttribute('aria-pressed',String(!expanded));$('surfaceExpand').title=expanded?'ขยาย Inspector':'คืนขนาด Inspector';syncSurface();
};
$('dialog').addEventListener('close',()=>{
 if($('dialog').open)return;
 disposeComputerPanel();parkUnderstanding();
 $('dialogContent').querySelectorAll('.groupFileList').forEach(disposeAttachmentViews);
 surfacePageScope=null;syncSurface();
});
$('dialog').addEventListener('cancel',event=>{event.preventDefault();closeSurface();});
document.addEventListener('keydown',event=>{
 const d=$('dialog');if(event.key==='Escape'&&$('rowMenu').hidden&&d.open&&d.dataset.surface!=='modal'&&d.contains(event.target)){event.preventDefault();closeSurface();}
});

$('openSidebar').onclick = () => $('sidebar').classList.add('visible');
$('closeSidebar').onclick = () => $('sidebar').classList.remove('visible');
function closeSidebar() { $('sidebar').classList.remove('visible'); }
function escapeTime(value) { return value ? new Date(value).toLocaleString('th-TH', {dateStyle:'short', timeStyle:'short'}) : ''; }
const providerName=id=>state.providers.find(item=>item.id===id)?.label||
  ({ollama:'Ollama',openrouter:'OpenRouter',opencode:'OpenCode',chatgpt:'ChatGPT'})[id]||id;
const modelCountText=({modelCount})=>modelCount+' โมเดล';
const effortLabels={default:'Provider default',low:'Low',medium:'Medium',high:'High',xhigh:'Extra High'};
function modelEffortField(id,{model,initial='default',think=()=>true,locked=()=>false}){
 const select=document.createElement('select');select.id=id;select.setAttribute('aria-label','Reasoning effort');
 const title=document.createElement('small');title.className='hint';title.textContent='Reasoning Effort';
 let selected=initial||'default',choices=[],serial=0,loading=false,knownModel='';
 function render(note=''){
  select.replaceChildren();for(const value of ['default',...choices]){
   const opt=document.createElement('option');opt.value=value;opt.textContent=effortLabels[value];select.append(opt);
  }
  select.value=choices.includes(selected)?selected:'default';
  select.disabled=locked()||loading||!think()||!choices.length;select.title=note||(!think()?'Thinking is off':!choices.length?'This model does not support configurable Effort.':'Reasoning Effort');
  select.setAttribute('aria-description',select.title);
 }
 async function refresh({reset=false}={}){
  const id=++serial,m=model()||'';if(reset&&knownModel&&knownModel!==m)selected='default';knownModel=m;choices=[];loading=!!m&&think();render(loading?'Checking model capability...':'');
  if(!loading)return;
  try{
   const item=state.models.find(v=>v.id===m);const levels=item?.reasoningEfforts??(await api('/api/models/reasoning-efforts?model='+encodeURIComponent(m))).reasoningEfforts;
   if(id!==serial)return;choices=Array.isArray(levels)?levels.filter(v=>v!=='default'&&Object.hasOwn(effortLabels,v)):[];
   if(selected!=='default'&&!choices.includes(selected))selected='default';
  }catch{if(id!==serial)return;choices=[];}
  finally{if(id===serial){loading=false;render();}}
 }
 select.onchange=()=>{selected=select.value;};render();
 return {select,title,refresh,value:()=>!think()?'default':selected,sync:()=>render()};
}
const effortBox=$('reasoningEffort');
let selectedEffort='default',supportedEfforts=[],effortRequest=0,effortLoading=false;
const effortResetNotice='ใช้ Provider default เพราะระดับ Reasoning effort เดิมใช้กับโมเดลหรือ Think mode ที่เลือกไม่ได้';
function showEffortOptions(note){
  effortBox.replaceChildren();
  for(const value of ['default',...supportedEfforts]){
    const option=document.createElement('option');
    option.value=value;option.textContent=effortLabels[value];
    effortBox.append(option);
  }
  effortBox.value=supportedEfforts.includes(selectedEffort)?selectedEffort:'default';
  effortBox.title=note||'Reasoning effort';
  effortBox.setAttribute('aria-description',effortBox.title);
}
async function refreshEfforts({resetOnSwitch=false}={}){
  if(isExternalControlMode()){
    ++effortRequest;supportedEfforts=[];effortLoading=false;
    showEffortOptions('External Intelligence controls model reasoning; Effort is unavailable.');
    enableControls();return;
  }
  const request=++effortRequest,model=ui.select.value;
  supportedEfforts=[];
  effortLoading=!!model;
  showEffortOptions(model?'กำลังตรวจระดับ Reasoning effort':'เลือกโมเดลเพื่อดูระดับ Reasoning effort');
  enableControls();
  if(!model)return;
  let note='';
  try{
    const item=state.models.find(choice=>choice.id===model);
    const levels=item?.reasoningEfforts??(await api('/api/models/reasoning-efforts?model='+encodeURIComponent(model))).reasoningEfforts;
    if(request!==effortRequest)return;
    supportedEfforts=levels.filter(value=>value!=='default'&&Object.hasOwn(effortLabels,value));
    if(selectedEffort!=='default'&&!supportedEfforts.includes(selectedEffort)){
      selectedEffort='default';toast(effortResetNotice);
    }
    if(!supportedEfforts.length)note='โมเดลและผู้ให้บริการนี้ใช้ค่าเริ่มต้นของระบบ';
  }catch{
    if(request!==effortRequest)return;
    if(resetOnSwitch&&selectedEffort!=='default'){selectedEffort='default';toast(effortResetNotice);}
    note='ตรวจระดับ Reasoning effort ของโมเดลนี้ไม่สำเร็จ';
  }finally{
    if(request===effortRequest){
      effortLoading=false;
      showEffortOptions($('thinkMode').value==='off'?'เปิด Think mode เพื่อเลือกระดับ Reasoning effort':note);
      enableControls();
    }
  }
}
function renderGenerationQueue(value){
 const label=$('generationQueueStatus');
 if(!label)return;
 const active=value&&['queued','generating'].includes(value.state);
 label.classList.toggle('hidden',!active);
 const reasons={model_busy:'โมเดลเดียวกันกำลังทำงาน',global_slot_busy:'Single: รอช่องประมวลผล',provider_pool_busy:'รอช่องของ Provider',role_lane_busy:'Role lane busy',group_slot_busy:'รอช่องของ SessionGroup'};
 label.textContent=!active?'':value.state==='queued'?' · รอคิวโมเดล ('+(reasons[value.reason]||value.pool)+(value.model?' · '+value.model:'')+')':' · กำลังประมวลผลโมเดล ('+value.pool+')';
}
function composerModels(){
  if(!liveVoiceClient.nativeMode()&&!liveVoiceClient.agentMode())return state.models;
  const rows=new Map(state.models.filter(m=>['llamacpp','typhoon'].includes(m.provider)).map(m=>[m.id,{...m,agentQualified:true}]));
  const cat=state.nativeVoiceCatalog;for(const m of cat?.models||[]){if(!m.available)continue;const provider=cat.id==='typhoon'?'typhoon':'llamacpp';const id=provider+'://'+m.id;
    const prior=rows.get(id);rows.set(id,{...prior,...m,id,provider,name:m.label||m.id,nativeAudio:true,toolsAvailable:m.agentToolQualified===true||prior?.toolsAvailable===true,agentQualified:m.agentQualified===true||prior?.agentQualified===true});}
  return [...rows.values()].filter(m=>!liveVoiceClient.agentMode()||m.agentQualified===true);
}
function composerProviders(){
  const choices=[...state.providers];const cat=state.nativeVoiceCatalog;if((liveVoiceClient.nativeMode()||liveVoiceClient.agentMode())&&cat?.available&&!choices.some(p=>p.id===(cat.id||'llamacpp')))choices.push({id:cat.id||'llamacpp',label:cat.label||'llama.cpp (local audio)',available:true,online:true,modelCount:cat.models?.length||0});
  return choices;
}
function enableControls() {
  const ready = state.viewReady&&!providerChangePending,externalMode=isExternalControlMode(),roleWorking=state.coreRole==='working';
  const selected=composerModels().find(model=>model.id===ui.select.value);
  const modelAvailable=!!selected;
  ui.input.disabled=!ready||(externalMode&&!state.sessionId)||roleWorking;
  ui.input.placeholder=externalMode?'ส่งข้อความไปยัง ChatGPT-MCP · รอ External Intelligence อ่าน':'Message Nori...';
  skillPicker.syncScope();
  const inherited=state.modelPolicy?.inherited===true;
  if(liveAgentPrevious&&liveAgentPrevious.key!==state.groupId+':'+state.sessionId)liveAgentPrevious=null;
  $('chatMode').disabled=!ready||state.busy;
  $('modelProvider').disabled=!ready||externalMode||state.busy||inherited||roleWorking||!state.providers.length;
  const canBrowseModels=composerModels().some(model=>model.provider===state.modelBackendProvider);
  ui.select.disabled=!ready||externalMode||state.busy||inherited||roleWorking||!canBrowseModels;
  $('modelProvider').title=inherited?(state.modelPolicy?.mainExternal?'Single: shared Group native worker model':'Single: inherits Main Chat provider and model'):'';
  ui.select.title=inherited?(state.preferredModel?(state.modelPolicy?.mainExternal?'Single: Group native worker model':'Single: inherits Main Chat model'):(state.modelPolicy?.mainExternal?'Choose a native Group worker model in Group Settings':'Single: choose the model in Main Chat first')):'';
  $('thinkMode').disabled=!ready||externalMode||state.busy||selected?.reasoningAvailable===false;
  effortBox.disabled=!ready||externalMode||state.busy||roleWorking||effortLoading||!supportedEfforts.length||$('thinkMode').value==='off';
  const tools=$('agentTools');
  tools.checked=externalMode?true:selected?.toolsAvailable===false?false:state.preferredUseTools;
  tools.disabled=!ready||externalMode||state.busy||selected?.toolsAvailable===false;
  tools.closest('label').title=externalMode?'Tools are available through ChatGPT-MCP by default':selected?.toolsAvailable===false?'โมเดลนี้ไม่รองรับ Tools':
    'ให้ Nori ใช้เครื่องมือตามสิทธิ์ของ Workspace';
  $('refreshModels').disabled=!ready||externalMode||state.busy;
  $('attachFiles').disabled=!ready||(externalMode&&!state.sessionId)||roleWorking||state.stopPending||state.steeringPending;
  voiceComposer.setScope(state.groupId,state.sessionId);
  liveVoiceClient.setScope({gid:state.groupId,sid:state.sessionId,eligible:!!state.sessionId&&state.sessionId===groupMain(state.groupId)&&['split_conversation','split_all'].includes(state.roleRoutingMode),ready:ready&&modelAvailable&&!externalMode,transportReady:ready&&!externalMode&&modelAvailable&&['llamacpp','typhoon'].includes(selected?.provider),external:externalMode,mcpEligible:!!state.groupId&&!state.modelPolicy&&(!scopedGroup(state.groupId)||state.sessionId===groupMain(state.groupId))&&!!state.providers.find(p=>p.id==='chatgpt-mcp')?.available,agentEligible:!!state.sessionId&&state.sessionId===groupMain(state.groupId)&&scopedGroup(state.groupId)&&!['split_conversation','split_all'].includes(state.roleRoutingMode),agentReady:ready&&!externalMode&&modelAvailable&&['llamacpp','typhoon'].includes(selected?.provider)&&!state.busy,thinking:state.busy,model:ui.select.value});
  fileDraft.setScope(state.groupId,state.sessionId);
  fileDraft.render();
  const hasInput=hasChatInput();
  const stopping=state.busy&&!hasInput;
  const label=externalMode?'ส่งข้อความไปยัง ChatGPT-MCP':stopping?'หยุดการตอบ':state.busy?'ส่งข้อความระหว่างทำงาน':'ส่งข้อความ';
  ui.send.textContent=stopping?'':'↑';
  ui.send.classList.toggle('is-stop',stopping);
  ui.send.setAttribute('aria-label',label);
  ui.send.title=label;
  ui.send.disabled=externalMode?(!ready||!state.sessionId||!hasInput||state.steeringPending):state.stopPending||(stopping?!state.chatStopUrl:
    !ready||!hasInput||state.steeringPending||(state.busy?!state.chatStopUrl:!(state.sessionId||(state.groupId&&ui.input.value.trim())||(state.online&&modelAvailable))));
  if(roleWorking&&!state.busy)ui.send.disabled=true;
  ui.pause.hidden=!state.busy||!state.chatStopUrl;
  ui.pause.disabled=state.stopPending||state.steeringPending||state.pausePending||state.pauseRequested;
  $('understandingToggle').disabled = !ready || !state.groupId;
}
function appendThinking(text,live=false){
  let body=activityThinking.querySelector('.modelThinkingText');
  if(!body){
    const panel=document.createElement('details');panel.className='modelThinking';panel.open=live;
    const title=document.createElement('summary');title.textContent='ความคิดของโมเดล';
    body=document.createElement('div');body.className='modelThinkingText';
    panel.append(title,body);activityThinking.append(panel);
  }
  body.append(document.createTextNode(text));
  activity.controls();activity.snap();
}
function appendTimelineThinking(text,{attemptId=state.chatAttemptId,provider='',model='',status='partial',replace=false,before=null,round=null,sequence=null}={}){
  if(typeof text!=='string'||!text)return;
  const key=String(attemptId||'active'),part=Number.isSafeInteger(sequence)?'seq-'+sequence:Number.isSafeInteger(round)?'round-'+round:'legacy';
  let panel=[...ui.messages.querySelectorAll('details.modelThinking')].find(item=>item.dataset.attemptId===key&&item.dataset.thinkingPart===part);
  if(!panel){
    panel=document.createElement('details');panel.className='modelThinking';panel.dataset.attemptId=key;panel.dataset.thinkingPart=part;panel.open=status==='partial';
    if(Number.isSafeInteger(round))panel.dataset.round=String(round);
    if(Number.isSafeInteger(sequence))panel.dataset.sequence=String(sequence);
    const title=document.createElement('summary'),body=document.createElement('div');body.className='modelThinkingText';
    panel.append(title,body);ui.messages.insertBefore(panel,before||null);
  }
  const identity=[provider,model].filter(Boolean).join(' · '),title=panel.querySelector('summary');
  title.textContent='Model Thinking'+(Number.isSafeInteger(round)?' · รอบ '+round:'')+(identity?' · '+identity:'')+(status==='discarded'?' · รอบที่ยกเลิก':'');
  const body=panel.querySelector('.modelThinkingText');
  if(replace)body.textContent=text;else body.append(document.createTextNode(text));
  panel.dataset.status=status;
  if(status!=='partial')panel.open=false;
  scrollBottom();
}
function markTimelineThinking(attemptId,sequence,status){
  const panel=[...ui.messages.querySelectorAll('details.modelThinking')].find(item=>item.dataset.attemptId===String(attemptId||'active')&&item.dataset.sequence===String(sequence));
  if(panel){panel.dataset.status=status;panel.open=false;if(status==='discarded'&&!panel.querySelector('summary').textContent.includes('รอบที่ยกเลิก'))panel.querySelector('summary').textContent+=' · รอบที่ยกเลิก';}
}
function renderTimelinePhase({attemptId=state.chatAttemptId,phase,id,provider='',model='',status='running',durationMs,providerTimingMs,providerTimingReports,providerRequests,providerRetries,requestCountSource,usageReports,promptTokens,completionTokens,cachedPromptTokens,cachedPromptReports,reasoningTokens,reasoningTokensReports,generations},before=null){
  if(!Number.isSafeInteger(id))return;
  const key=String(attemptId||'active'),phaseKey=String(phase),part=String(id);
  let panel=[...ui.messages.querySelectorAll('.modelRoundPhase')].find(x=>x.dataset.attemptId===key&&x.dataset.phase===phaseKey&&x.dataset.phaseId===part);
  if(!panel){panel=document.createElement('div');panel.className='modelRoundPhase';panel.dataset.attemptId=key;panel.dataset.phase=phaseKey;panel.dataset.phaseId=part;ui.messages.insertBefore(panel,before||null)}
  const phaseName=phase==='main'?'Model รอบ '+id:phase==='understanding_analysis'?'Understanding Analysis · รอบช่วย '+id:phase==='context_handoff'?'Context handoff · '+id:phase==='understanding_consolidation'?'Understanding Consolidation · รอบช่วย '+id:phase+' · '+id;
  const label=({running:'กำลังทำงาน',completed:'เสร็จแล้ว',failed:'ไม่สำเร็จ',interrupted:'หยุดแล้ว',partial:'กำลังทำงาน'})[status]||status;
  const time=Number.isFinite(durationMs)&&durationMs>=0?formatDuration(durationMs):'';
  const parts=[];
  if(Number.isSafeInteger(generations)&&generations>1)parts.push('Generations '+generations);
  if(usageReports>0){
    if(Number.isSafeInteger(promptTokens))parts.push('Input '+promptTokens.toLocaleString());
    if(Number.isSafeInteger(completionTokens))parts.push('Output '+completionTokens.toLocaleString());
    if(Number.isSafeInteger(cachedPromptTokens))parts.push('Cached input '+cachedPromptTokens.toLocaleString()+(Number.isSafeInteger(cachedPromptReports)&&cachedPromptReports<usageReports?' (partial)':''));
    if(Number.isSafeInteger(reasoningTokens))parts.push('Reasoning '+reasoningTokens.toLocaleString()+(Number.isSafeInteger(reasoningTokensReports)&&reasoningTokensReports<usageReports?' (partial)':''));
  }
  if(Number.isSafeInteger(providerRequests))parts.push((phase==='main'?'Generation API requests ':'Requests ')+(requestCountSource==='provider_callback'?'':'≈ ')+providerRequests,Number.isSafeInteger(providerRetries)?'Retries '+providerRetries:'Retries unobserved');
  const reports=providerTimingMs?[providerTimingMs]:Array.isArray(providerTimingReports)?providerTimingReports:[];
  for(let i=0;i<reports.length;i++){
    const values=Object.entries(reports[i]||{}).filter(([,v])=>Number.isFinite(v)).map(([k,v])=>k+' '+formatDuration(v));
    if(values.length){if(reports.length>1)parts.push('Timing report '+(i+1));parts.push(...values);}
  }
  panel.dataset.status=status;panel.textContent=[phaseName,[provider,model].filter(Boolean).join(' / '),label,time,...parts].filter(Boolean).join(' · ');
}
function renderModelTimeline(message,before=null){
  const attemptId=message.chatAttemptId||message.id||state.chatAttemptId,provider=message.provider,model=message.model;
  const aux=Array.isArray(message.modelAuxiliaryGenerations)?message.modelAuxiliaryGenerations:[];
  const thoughts=Array.isArray(message.thinkingRounds)?message.thinkingRounds:[];
  const timing=Array.isArray(message.modelRoundTimings)?message.modelRoundTimings:[],usage=Array.isArray(message.modelRoundUsage)?message.modelRoundUsage:[];
  for(const item of aux.filter(x=>x.phase==='understanding_analysis'))renderTimelinePhase({...item,attemptId},before);
  const rounds=[...new Set([...timing,...usage,...thoughts].map(x=>x.round).filter(Number.isSafeInteger))].sort((a,b)=>a-b);
  const status=message.status==='complete'?'final':'interrupted';
  for(const round of rounds){
    const t=timing.find(x=>x.round===round)||{},u=usage.find(x=>x.round===round)||{};
    renderTimelinePhase({...u,...t,attemptId,phase:'main',id:round,provider:u.provider||provider,model:u.model||model,status:t.durationMs!==undefined?'completed':status==='final'?'completed':'interrupted'},before);
    for(const item of thoughts.filter(x=>x.round===round))appendTimelineThinking(item.text,{attemptId,provider,model,round:item.round,sequence:item.sequence,status:item.status||status,replace:true,before});
    for(const item of aux.filter(x=>x.phase==='context_handoff'&&x.afterModelRound===round))renderTimelinePhase({...item,attemptId},before);
  }
  if(!thoughts.length&&typeof message.thinking==='string'&&message.thinking)appendTimelineThinking(message.thinking,{attemptId,provider,model,status,replace:true,before});
  for(const item of aux.filter(x=>x.phase!=='understanding_analysis'&&!(x.phase==='context_handoff'&&rounds.includes(x.afterModelRound))))renderTimelinePhase({...item,attemptId},before);
}
let goalCardKey='';
function renderGoalContinuity(gid,sid,goal){
  if(gid!==state.groupId||sid!==state.sessionId)return;
  const root=$('activityNotices'),old=$('goalContinuityCard'),key=goal?JSON.stringify([gid,sid,goal.goalId,goal.state,goal.updatedAt]):'';
  if(!goal){old?.remove();goalCardKey='';return;}
  if(old&&goalCardKey===key)return;
  goalCardKey=key;
  const card=document.createElement('section');card.id='goalContinuityCard';card.className='workProgress';card.dataset.state=goal.state;
  const names={scheduled:'Scheduled',running:'Running',needs_strategy:'Needs a new strategy',result_reported:'Result reported (not proof of goal completion)',stopped:'Stopped'};
  const title=document.createElement('strong');title.textContent='Goal Continuity · '+(names[goal.state]||goal.state);
  const name=document.createElement('p');name.textContent=goal.goal;
  const next=document.createElement('p');next.textContent='Next experiment: '+goal.experiment;
  const status=document.createElement('p');status.textContent=goal.state==='scheduled'?'Next run: '+new Date(goal.wakeAt).toLocaleString():'Continuation '+goal.sequence+(goal.terminalReason?' · '+goal.terminalReason:'');
  card.append(title,name,next,status);
  if(['scheduled','running'].includes(goal.state))card.append(btn('Stop goal','secondary',async()=>{
    try{const result=await api('/api/groups/'+gid+'/sessions/'+sid+'/goal-continuity/stop','POST',{goalId:goal.goalId});renderGoalContinuity(gid,sid,result.goal);await refreshGroups({selectFirst:false});}
    catch(e){toast(e.message);}
  }));
  if(old)old.replaceWith(card);else root.prepend(card);
}
function renderWorkProgress(container,progress,before=null){
  if(!progress)return;
  const key=String(progress.taskId||'active');
  let panel=[...container.querySelectorAll(':scope > .workProgress')].find(item=>item.dataset.taskId===key);
  if(!panel){
    panel=document.createElement('details');
    panel.className='workProgress';panel.dataset.taskId=key;
    container.insertBefore(panel,before);
  }
  const header=document.createElement('summary');
  const done=progress.stages.filter(stage=>['checkpointed','verified','skipped'].includes(stage.status)).length;
  const next=progress.stages.filter(stage=>progress.readyStageIds.includes(stage.id));
  const statusLabel=({planned:'วางแผนแล้ว',running:'กำลังทำงาน',paused:'พักงาน',needs_review:'ต้องตรวจสอบผล',completed:'เสร็จแล้ว',cancelled:'ยกเลิกแล้ว'})[progress.status]||progress.status||'';
  header.textContent=progress.blockedTool?'งานติดที่ '+progress.blockedTool
    :next.length?'ขั้นที่พร้อมทำต่อ · '+next.map(stage=>stage.title).join(' / ')
    :'บันทึกครบ '+done+' ขั้น';
  const goal=document.createElement('strong');goal.textContent=progress.goal;
  const steps=document.createElement('ul');
  for(const stage of progress.stages){
    const step=document.createElement('li');
    const status=stage.status==='checkpointed'?'บันทึกแล้ว':progress.readyStageIds.includes(stage.id)?'พร้อมทำ':'รอ';
    const waiting=stage.dependsOn.filter(id=>progress.stages.some(item=>item.id===id&&item.status!=='checkpointed'))
      .map(id=>progress.stages.find(item=>item.id===id).title);
    step.textContent=status+' · '+stage.title+(stage.summary?' · '+stage.summary:'')+
      (waiting.length?' · รอ '+waiting.join(', '):'');
    steps.append(step);
  }
  header.textContent+=' · '+statusLabel;
  panel.replaceChildren(header,goal,steps);
  if(progress.lastReopened){
    const reason=document.createElement('p');
    reason.textContent='เหตุที่กลับมาตรวจใหม่ · '+progress.lastReopened.summary;
    panel.append(reason);
  }
}
function formatDuration(ms){
  if(!Number.isFinite(ms)||ms<0)return '';
  const total=Math.max(0,Math.round(ms/100)/10),minutes=Math.floor(total/60),seconds=total-minutes*60;
  if(minutes)return minutes+' นาที '+(seconds<10?'0':'')+seconds.toFixed(1)+' วินาที';
  return total.toFixed(1)+' วินาที';
}
function renderMessageTiming(root,message){
  if(!root||!message)return;
  const meta=root.querySelector('.msgMeta');
  if(meta&&Number.isFinite(message.durationMs)){
    const base=meta.textContent.split(' · ใช้เวลา ')[0].split(' · กำลังคิด ')[0];
    meta.textContent=base+' · ใช้เวลา '+formatDuration(message.durationMs);
  }
  // Detailed per-generation evidence is rendered only in its timeline phase card.
  // Preserve the compact provider/model + complete wall-clock time on the reply.
  root.querySelectorAll('.modelRoundTimings,.modelRoundUsage,.modelAuxiliaryGenerations').forEach(item=>item.remove());
}
function renderLiveTurnDuration(root,startedAt){
  const meta=root?.querySelector('.msgMeta');if(!meta)return;
  const base=meta.textContent.split(' · ใช้เวลา ')[0].split(' · กำลังคิด ')[0];
  meta.textContent=base+' · กำลังคิด '+formatDuration(performance.now()-startedAt);
}
function createMessage(role,content='',model='',status='',before=null,attachments=[]){
  const root = document.createElement('div'); root.className='message '+role+(status==='interrupted'?' interrupted':'');
  const bubble=document.createElement('div');bubble.className='bubble';bubble.textContent=content;
  const meta=document.createElement('div');meta.className='msgMeta'; meta.textContent=(role==='assistant'?('Nori'+(model?' · '+model:'')):'You')+(status==='interrupted'?' · Interrupted':'');
  root.append(bubble,meta);
  if(role==='assistant'){
    renderCodeBlocks(bubble,content);
  }
  renderMessageAttachments(bubble,attachments,state.groupId,state.sessionId);
  if(before)ui.messages.insertBefore(root,before);else ui.messages.append(root);
  return bubble;
}
function renderStoredMessage(message,before=null){
  if(!message?.id||ui.messages.querySelector('[data-message-id="'+CSS.escape(message.id)+'"]'))return;
  if(message.role==='assistant')renderModelTimeline(message,before);
  const bubble=createMessage(message.role,message.content,message.model,message.status,before,message.attachments);
  const root=bubble.parentElement;
  root.dataset.messageId=message.id;
  if(message.role==='assistant'){renderMessageTiming(root,message);attachSpeechButton(root,message.id);}
  if(Number.isSafeInteger(message.activityId)){
    const link=btn('ดูกิจกรรม','secondary compact activityLink',()=>activity.reveal(message.activityId).catch(error=>toast(error.message)));
    root.append(link);
  }
  ui.empty.style.display='none';
  return bubble;
}
const chatArea=$('chatArea');
let followLatestChat=true;
chatArea.addEventListener('scroll',()=>{
  followLatestChat=chatArea.scrollHeight-chatArea.clientHeight-chatArea.scrollTop<=24;
},{passive:true});
chatArea.addEventListener('wheel',event=>{
  if(event.deltaY<0&&chatArea.scrollTop>0)followLatestChat=false;
},{passive:true});
function scrollBottom(){
  if(followLatestChat)chatArea.scrollTop=chatArea.scrollHeight;
}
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
  transcriptView.history=[...batch.messages,...transcriptView.history];
  for(const item of batch.messages)
   renderStoredMessage(item,anchor);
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
  state.scopedSessionsEnabled=results.scopedSessionsEnabled===true;
  if(!state.groupId&&restoredCurrentView&&state.groups.some(group=>group.id===restoredCurrentView.groupId)){
    state.groupId=restoredCurrentView.groupId;state.sessionId=restoredCurrentView.sessionId;
  }
  restoredCurrentView=null;
  if (selectFirst && !state.groupId && state.groups.length) state.groupId=state.groups[0].id;
  if (state.groupId && !state.groups.some(g=>g.id===state.groupId)) {state.groupId=state.groups[0]?.id||null;state.sessionId=null;}
  const rows = await Promise.all(state.groups.map(g=>api('/api/groups/'+g.id+'/sessions').then(v=>[g.id,v.sessions])));
  state.sessionLists=new Map(rows);
  if(state.groupId){
    const sessions=state.sessionLists.get(state.groupId)||[];
    if(!sessions.some(session=>session.id===state.sessionId))state.sessionId=(scopedGroup(state.groupId)?groupMain(state.groupId):null)||sessions[0]?.id||null;
  }
  persistCurrentView();
  renderSidebar();
  updateHeader();
  enableControls();
}
let rowMenuAnchor=null;
const menuNode=$('rowMenu');
function menuAnchor(){return rowMenuAnchor?document.querySelector('[data-menu-key="'+CSS.escape(rowMenuAnchor)+'"]'):null;}
function placeRowMenu(){
 if(menuNode.hidden)return;
 const anchor=menuAnchor();if(!anchor){closeRowMenu();return;}
 const r=anchor.getBoundingClientRect(),w=menuNode.offsetWidth,h=menuNode.offsetHeight;
 const left=r.right+w+10<=innerWidth?r.right+6:r.right-w;
 menuNode.style.left=Math.max(6,Math.min(innerWidth-w-6,left))+'px';
 menuNode.style.top=Math.max(6,Math.min(innerHeight-h-6,r.top))+'px';
}
function closeRowMenu(restore=false){
 const anchor=menuAnchor();if(anchor)anchor.setAttribute('aria-expanded','false');
 menuNode.hidden=true;rowMenuAnchor=null;if(restore)anchor?.focus();
}
function openRowMenu(key,items){
 if(!menuNode.hidden&&rowMenuAnchor===key){closeRowMenu(true);return;}
 closeRowMenu();rowMenuAnchor=key;menuNode.replaceChildren();
 for(const [label,id,action,danger=false] of items){
  const item=btn(label,'rowMenuItem'+(danger?' menuDanger':''),()=>{
    closeRowMenu();surfaceEpoch++;Promise.resolve().then(action).catch(e=>toast(e.message));
  });if(id)item.id=id;item.setAttribute('role','menuitem');menuNode.append(item);
 }
 menuNode.hidden=false;menuAnchor()?.setAttribute('aria-expanded','true');placeRowMenu();menuNode.firstElementChild?.focus();
}
document.addEventListener('pointerdown',event=>{if(!menuNode.hidden&&!menuNode.contains(event.target)&&!event.target.closest('.rowOptions'))closeRowMenu();});
document.addEventListener('keydown',event=>{
 if(menuNode.hidden)return;
 const items=[...menuNode.querySelectorAll('[role=menuitem]')],index=items.indexOf(document.activeElement);
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeRowMenu(true);}
 else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const i=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[i]?.focus();}
 else if(event.key==='Tab')closeRowMenu();
});
window.addEventListener('resize',placeRowMenu);ui.groups.addEventListener('scroll',placeRowMenu,{passive:true});
const statusNames={running:'Running',queued:'Queued',scheduled:'Scheduled',needs_strategy:'Needs strategy',result_reported:'Result reported',pending_approval:'Approval needed',complete:'Completed',completed:'Completed',paused:'Paused',error:'Failed',failed:'Failed',interrupted:'Stopped',cancelled:'Stopped',idle:'Idle',handoff:'Continued'};
function renderAgentMeta(session){
 const meta=document.createElement('span');meta.className='agentMeta';
 const status=document.createElement('span');const phase=session?.sidebarStatus||session?.status||'idle';
 status.className='agentStatus';status.dataset.state=phase;status.textContent=statusNames[phase]||phase;
 status.title=['complete','completed'].includes(phase)?'Last Chat turn completed; not a claim that every project goal is finished':status.textContent;
 const model=document.createElement('span');model.className='agentModel';
 model.textContent=session?.externalIntelligenceProvider==='chatgpt-mcp'?'ChatGPT-MCP':session?.model||'Model not selected';model.title=model.textContent;
 meta.append(status,model);return meta;
}
function rowOptions(key,label,items){
 const option=btn('···','icon rowOptions',()=>openRowMenu(key,items),label);
 option.dataset.menuKey=key;option.setAttribute('aria-label',label);option.setAttribute('aria-haspopup','menu');option.setAttribute('aria-expanded',String(rowMenuAnchor===key));return option;
}
let sidebarRenderKey='';
function renderSidebar() {
  const renderKey=JSON.stringify([state.groupId,state.sessionId,[...state.expanded],state.groups.map(g=>[g.id,g.name,g.rootSessionId,g.sessionExecution,(state.sessionLists.get(g.id)||[]).map(s=>[s.id,s.title,s.sidebarStatus||s.status,s.model,s.externalIntelligenceProvider])])]);
  if(renderKey===sidebarRenderKey){placeRowMenu();return;}sidebarRenderKey=renderKey;
  const scroll=ui.groups.scrollTop,focused=document.activeElement?.dataset?.menuKey;
  ui.groups.replaceChildren();
  for(const group of state.groups) {
    const section=document.createElement('div');section.className='groupSection';
    const row=document.createElement('div');row.className='groupRow';row.dataset.groupRow=group.id;row.dataset.currentGroup=String(state.groupId===group.id);
    const isExpanded=state.expanded.has(group.id);
    const disclosure=btn(isExpanded?'⌄':'›','icon',()=>{ if(state.expanded.has(group.id))state.expanded.delete(group.id);else state.expanded.add(group.id);renderSidebar();},'Sessions');
    disclosure.classList.add('sessionDisclosure');disclosure.setAttribute('aria-label',(scopedGroup(group.id)?'Subagents ของ ':'ประวัติ Session ของ ')+group.name);disclosure.setAttribute('aria-expanded',String(isExpanded));
    const root=(state.sessionLists.get(group.id)||[]).find(session=>session.id===group.rootSessionId);
    const title=btn('','groupTitle',()=>openGroup(group.id),'เปิด Main Session');const name=document.createElement('span');name.className='agentName';name.textContent=group.name;title.append(name);if(root)title.append(renderAgentMeta(root));else if(!scopedGroup(group.id)){const legacy=document.createElement('small');legacy.className='agentMeta';legacy.textContent='Legacy Group';title.append(legacy);}
    if(state.groupId===group.id&&(!scopedGroup(group.id)||state.sessionId===group.rootSessionId))title.setAttribute('aria-current','true');
    const childLabel=scopedGroup(group.id)?'New Subagent':'New Session';
    const add=btn('+','icon addChild newSession',()=>newSession(group.id),childLabel);add.setAttribute('aria-label',childLabel);
    const options=rowOptions('group:'+group.id,'Group options: '+group.name,[
      ['Group Settings','groupSettings',()=>openGroupSettings(group.id)],
      ['Rename Group',null,()=>renameGroup(group.id)],
      ['Delete Group','groupDelete',()=>confirmDeleteGroup(group.id),true]
    ]);
    row.append(disclosure,title,add,options);section.append(row);
    if(isExpanded) {
      const sessions=document.createElement('div');sessions.className='groupSessions';
      for(const session of state.sessionLists.get(group.id)||[]) {
        if(scopedGroup(group.id)&&session.id===group.rootSessionId)continue;
        const item=btn('','sessionItem'+(state.sessionId===session.id&&state.groupId===group.id?' active':''),()=>selectSession(group.id,session.id));const name=document.createElement('span');name.className='agentName';name.textContent=session.title;item.append(name);
        item.title=session.title;item.append(renderAgentMeta(session));
        const sessionRow=document.createElement('div');sessionRow.className='sessionRow';sessionRow.dataset.sessionRow=session.id;
        const options=rowOptions('session:'+session.id,'Session options: '+session.title,[
         ['Session Settings',null,()=>openSessionSettings(group.id,session.id)],
         [scopedGroup(group.id)?'Rename Subagent':'Rename Session',null,()=>renameSession(group.id,session.id)],
         [scopedGroup(group.id)?'Delete Subagent':'Delete Session',null,()=>confirmDeleteSession(group.id,session.id),true]
        ]);
        sessionRow.append(item,options);sessions.append(sessionRow);
      }
      section.append(sessions);
    }
    ui.groups.append(section);
  }
  if (!state.groups.length) {
    const p=document.createElement('p');p.style.cssText='color:#9ba5ae;font-size:12px;padding:10px 13px;line-height:1.7';p.textContent='ยังไม่มี SessionGroup';ui.groups.append(p);
  }
  ui.groups.scrollTop=scroll;if(focused&&menuNode.hidden)document.querySelector('[data-menu-key="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  placeRowMenu();
}

// Display the persisted Ollama-native prompt count used by Core rollover.
// Last invocation's input context; never a cumulative total of all messages.
let contextViewKey='',contextRequestId=0;
const contextNumber=value=>Number(value).toLocaleString('en-US');
const contextWindowLabel=source=>({ollama_active_runtime:'ขนาดที่ Ollama โหลดจริง',
 openrouter_model_catalog:'ขนาดตามรายการโมเดล OpenRouter',
 opencode_model_catalog:'ขนาดตามรายการโมเดล OpenCode',chatgpt_model_catalog:'ขนาดตามรายการโมเดล ChatGPT',operator_requested:'ขนาดที่ตั้งไว้ใน Workspace'})[source];
function renderContextUsage(usage){
 const control=$('contextUsage'),label=$('contextUsageText'),fill=$('contextUsageFill'),native=$('contextNativeUsageText'),target=$('contextRenewalTarget'),tick=$('contextRenewalTick');
 const decision=usage?.renewalDecision?.round===usage?.round&&Number.isInteger(usage?.renewalDecision?.decisionTokens)?usage.renewalDecision:null;
 const nativeCount=usage?.lastNativeContextTokens??decision?.nativeContextTokens??(!usage?.estimated?usage?.contextTokens??usage?.promptTokens:null);
 const nativeRound=usage?.lastNativeModelRound??decision?.modelRound??usage?.modelRound;
 const sameEpoch=usage?.lastNativeExecutionRound==null||usage.lastNativeExecutionRound===usage.round;
 const nativeCurrent=Number.isInteger(nativeCount)&&(!!decision||sameEpoch);
 const effectiveWindow=decision?.windowTokens??usage?.windowTokens;
 const targetPercent=decision&&effectiveWindow?decision.effectiveThresholdTokens/effectiveWindow*100:null;
 target.textContent=decision?'Renew: '+contextNumber(decision.effectiveThresholdTokens)+' ('+targetPercent.toFixed(1)+'%)':Number.isInteger(usage?.renewalThresholdPercent)?'Set: '+usage.renewalThresholdPercent+'%':'Renew: —';
 tick.hidden=targetPercent===null;if(targetPercent!==null)tick.style.left=targetPercent+'%';
 if(native){native.hidden=false;native.textContent=Number.isInteger(nativeCount)?'Native last: '+contextNumber(nativeCount)+(nativeRound?' · Model '+nativeRound:'')+(!sameEpoch&&!decision?' (prior context)':''):'Native last: —';}
 control.classList.remove('near','over');
 const understanding=$('understandingUsageText'),understandingFill=$('understandingUsageFill');
 const u=usage?.understandingTokens,w=usage?.windowTokens;
 const up=Number.isInteger(u)&&Number.isInteger(w)&&w>0?u/w*100:null;
 understanding.textContent=Number.isInteger(u)?'Understanding ≈'+contextNumber(u)+(up===null?' tokens':' · '+up.toFixed(1)+'%'):'Understanding —';
 understandingFill.style.width=up===null?'0%':Math.min(100,up)+'%';
 control.classList.toggle('understanding-near',up!==null&&up>=85);
 if(!usage||!Number.isInteger(usage.promptTokens)||usage.promptTokens<0){
  label.textContent='Context —';fill.style.width='0%';
  control.title='ยังไม่มี Prompt Tokens ที่โมเดลรายงานสำหรับ Session นี้';
 }else{
  const hasWindow=Number.isInteger(effectiveWindow)&&effectiveWindow>=1024;
  const used=decision?.decisionTokens??(nativeCurrent?nativeCount:usage.contextTokens??usage.promptTokens);
  const estimated=decision?decision.source==='projected_next_prompt':!nativeCurrent&&usage.estimated;
  const percent=hasWindow?used/effectiveWindow*100:null;
  label.textContent=hasWindow?
   'Context '+(estimated?'≈':'')+contextNumber(used)+' / '+contextNumber(effectiveWindow)+' · '+percent.toFixed(1)+'%':
   'Context '+(estimated?'≈':'')+contextNumber(used)+' tokens';
  fill.style.width=hasWindow?Math.min(100,Math.max(0,percent))+'%':'0%';
  if(percent!==null&&percent>=100&&(decision||!estimated))control.classList.add('over');
  else if(decision?.thresholdReached)control.classList.add('near');
  control.title=(usage.contextTokens!==undefined?'Execution round '+(usage.round??1)+' · '+(usage.estimated?'Estimated':'Native')+' context including output · ':'')+'Prompt ล่าสุดจาก '+providerName(usage.provider||'ollama')+' · '+contextNumber(usage.promptTokens)+' tokens'+
   (hasWindow?' / Context '+contextNumber(usage.windowTokens)+' ('+
     contextWindowLabel(usage.windowSource)+')':' · ไม่ทราบขนาด Context')+
   ' · ไม่ใช่ยอด Token สะสม';
 }
 if(usage?.configuredWindowTokens!=null&&usage?.reportedWindowTokens!=null&&usage.configuredWindowTokens!==usage.reportedWindowTokens)control.title+=' · Workspace '+contextNumber(usage.configuredWindowTokens)+' / Ollama รายงาน '+contextNumber(usage.reportedWindowTokens)+' tokens';
 if(Number.isInteger(usage?.modelRound))control.title+=' · Model round '+usage.modelRound;
 if(Number.isInteger(usage?.lastNativeContextTokens))control.title+=' · Last provider measurement '+contextNumber(usage.lastNativeContextTokens)+' tokens (model round '+(usage.lastNativeModelRound??'-')+')';
 if(decision)control.title+=' · Last Core renewal decision (Model '+decision.modelRound+'): '+(decision.source==='projected_next_prompt'?'projected next prompt ≈':'native total ')+contextNumber(decision.decisionTokens)+' / '+contextNumber(decision.effectiveThresholdTokens)+' threshold (configured '+decision.thresholdPercent+'%, effective '+targetPercent.toFixed(1)+'%)';
 else if(usage?.estimated)control.title+=nativeCurrent?' · Displaying latest native measurement; current invocation estimate is not a renewal decision.':' · Current estimate is NOT a Core renewal decision; waiting for native provider usage.';
 if(usage?.freshHeadroomTokens!=null)control.title+=' · Fresh-round headroom '+(usage.baseEstimated?'≈':'')+contextNumber(usage.freshHeadroomTokens)+' tokens (base prompt incl. Understanding, system and tools)';
 control.setAttribute('aria-label',control.title+' · เปิดรายละเอียด Context');
}
async function refreshContextUsage(gid,sid){
 const seq=++contextRequestId;
 if(!gid||!sid)return;
 const result=await api('/api/groups/'+gid+'/sessions/'+sid+'/context');
 if(seq!==contextRequestId||state.groupId!==gid||state.sessionId!==sid)return;
 renderContextUsage(result.liveUsage??result.nativeUsage);
}
$('contextUsage').onclick=()=>openContextBudget();
let understandingGroup=null,understandingFetch=0,understandingState=null,understandingRecord=null;
const understandingBase=(gid,sid=state.sessionId)=>'/api/groups/'+gid+(scopedGroup(gid)&&sid?'/sessions/'+sid:'')+'/understanding/';
function parkUnderstanding(){
  const pane=$('understandingSidebar');pane.hidden=true;
  if(pane.parentNode!==$('understandingParking'))$('understandingParking').append(pane);
}
function openLiveUnderstanding(gid=state.groupId){
  if(!gid)return;
  if(gid!==state.groupId)return openCortexUnderstanding(gid,groupMain(gid));
  inspectorGroup=gid;openInspector('Understanding',container=>{
    const pane=$('understandingSidebar');container.append(pane);pane.hidden=false;
    renderUnderstandingSidebar();
  });
  void refreshUnderstandingSidebar();
}
$('understandingToggle').onclick=()=>{if($('shell').dataset.inspector==='open'){closeSurface();return;}if(state.groupId){surfaceEpoch++;openNoriCortex(state.groupId).catch(e=>toast(e.message));}};
function panelLine(container,label,value){
  if(value===null||value===undefined||value===''||Array.isArray(value)&&!value.length)return;
  const title=document.createElement('div');title.className='understandingLabel';title.textContent=label;container.append(title);
  if(Array.isArray(value)){
    const list=document.createElement('ul');for(const item of value){const li=document.createElement('li');li.textContent=String(item);list.append(li);}container.append(list);
  }else{const p=document.createElement('p');p.textContent=String(value);container.append(p);}
}
function panelAnalysis(id,entry){
  const container=$(id);container.replaceChildren();
  const status=document.createElement('div');status.className='understandingStatus';
  const phases={analyzing:'กำลังวิเคราะห์',acting:'กำลังดำเนินการ',consolidating:'กำลังปรับความเข้าใจ',completed:'บันทึกแล้ว',deferred:'รอสังเคราะห์ใหม่',interrupted:'ถูกขัดจังหวะ',failed:'ไม่สำเร็จ',paused:'พักงาน'};
  status.textContent=entry?(phases[entry.phase]||entry.phase)+' · R'+entry.baseRevision+(entry.finalRevision!==null?' → R'+entry.finalRevision:''):'ยังไม่มี Analysis';
  container.append(status);
  if(!entry)return;
  for(const [label,key] of [['ความเข้าใจข้อความ','interpretation'],['เป้าหมาย','goal'],['บริบทที่เกี่ยวข้อง','context'],['สิ่งที่ยังไม่แน่ใจ','uncertainty'],['แนวทางดำเนินการ','approach']])panelLine(container,label,entry.analysis?.[key]);
  if(entry.analysis?.workIntent)panelLine(container,'Work intent',entry.analysis.workIntent);
  if(entry.analysis?.liveInputAction)panelLine(container,'Live input',entry.analysis.liveInputAction);
  if(entry.workCheckpoint)panelLine(container,'Work Checkpoint','Round '+entry.workCheckpoint.roundsCompleted+' · '+escapeTime(entry.workCheckpoint.recordedAt));
  if(entry.notice)panelLine(container,'สถานะ',entry.notice);
}
function renderUnderstandingSidebar(){
  const data=understandingState,record=understandingRecord;
  panelAnalysis('currentAnalysis',data?.current);
  panelAnalysis('previousAnalysisContent',data?.previous);
  const core=$('understandingCore');core.replaceChildren();
  if(record){
    const tag=document.createElement('div');tag.className='understandingStatus';tag.textContent='Revision '+record.revision+(record.created_at?' · '+escapeTime(record.created_at):'');core.append(tag);
    const u=record.understanding||{};
    for(const [label,key] of [['เป้าหมาย','goal'],['ความเข้าใจปัจจุบัน (AI สังเคราะห์)','current_state'],['ข้อกำหนด','requirements'],['การตัดสินใจ','decisions'],['คำถามที่ยังเปิดอยู่','open_questions'],['ข้อเสนอสิ่งที่ควรทำต่อ','next_steps']])panelLine(core,label,u[key]);
    panelLine(core,'หลักฐานล่าสุด',(u.evidence||[]).slice(-8).map(e=>e.interpretation?'ต้นทาง: '+e.claim+' ['+e.status+']\nความเข้าใจ (AI): '+e.interpretation.meaning+'\nขอบเขต: '+e.interpretation.scope:e.claim+' ['+e.status+']'));
  }else core.textContent='เลือก SessionGroup เพื่อดู Understanding';
  const effects=$('understandingEffects');effects.replaceChildren();
  for(const entry of [...(data?.unresolved||[]),...(data?.dismissed||[])]){
    const box=document.createElement('div');box.className='understandingWarn';
    box.textContent=(['dismissed','superseded_unverified'].includes(entry.status)?'ผลในอดีตยังไม่ยืนยัน (ไม่ทำซ้ำ): ':'ผลเครื่องมือยังไม่ยืนยัน: ')+entry.pluginId+' / '+entry.toolName;
    if(!['dismissed','superseded_unverified'].includes(entry.status))box.append(document.createTextNode(' · Nori จะตรวจสอบจากหลักฐานจริง'));effects.append(box);
  }
  panelLine(effects,'ผลเครื่องมือล่าสุด',(data?.recent||[]).slice(0,6).map(e=>e.toolName+' · '+e.status));
  if(data?.legacyTasks?.length)panelLine(effects,'งานเดิมที่นำเข้า Core (ประวัติ)',data.legacyTasks.slice(0,5).map(t=>t.goal+' · '+t.status));
  const recovery=$('understandingRecovery');recovery.replaceChildren();
  if(data?.recovery?.state==='review_required'){
    const box=document.createElement('div');box.className='understandingWarn';
    box.textContent='กู้คืนจาก Backup R'+data.recovery.restoredRevision+' · Nori ต้องตรวจสอบผลภายนอกที่อาจขาดหายก่อนเปลี่ยนแปลงต่อ';
    recovery.append(box);
  }
  if(data?.damagedBackups?.length)panelLine(recovery,'Backup เสียหาย (เก็บไฟล์ไว้ตรวจสอบ)',String(data.damagedBackups.length));
  if(data?.pendingCount)panelLine(recovery,'รายการรอสังเคราะห์',String(data.pendingCount));
  const backup=data?.backups?.[0];
  if(backup)panelLine(recovery,'Backup ล่าสุด','R'+backup.revision+' · '+escapeTime(backup.createdAt));
  $('understandingHistory').disabled=!state.groupId||!record;
}
async function refreshUnderstandingSidebar(){
  const gid=state.groupId,sid=state.sessionId,seq=++understandingFetch;
  if(!gid){understandingState=null;understandingRecord=null;renderUnderstandingSidebar();return}
  try{
    const result=await api(understandingBase(gid,sid)+'lifecycle');
    if(seq!==understandingFetch||state.groupId!==gid||(scopedGroup(gid)&&state.sessionId!==sid))return;
    understandingState=result.lifecycle;understandingRecord=result.record;renderUnderstandingSidebar();
  }catch(error){if(seq===understandingFetch&&state.groupId===gid&&(!scopedGroup(gid)||state.sessionId===sid)){$('understandingCore').textContent=error.message}}
}
$('understandingHistory').onclick=async()=>{
  const gid=state.groupId,sid=state.sessionId;if(!gid)return;
  try{
    const [result,verified]=await Promise.all([api(understandingBase(gid,sid)+'revisions?limit=100'),api(understandingBase(gid,sid)+'verify')]);
    if(state.groupId!==gid||(scopedGroup(gid)&&state.sessionId!==sid))return;
    inspectorGroup=gid;openInspector('Understanding Core · Revision History',container=>{
      container.append(btn('‹ Live Understanding','secondary compact dialogBack',()=>openLiveUnderstanding(gid)));
      const p=document.createElement('p');p.textContent='Integrity: '+(verified.verification.valid?'Verified':'Unverified')+' · '+result.history.total+' revisions';container.append(p);
      for(const item of result.history.revisions)container.append(btn('R'+item.revision+' · '+item.change_reason+' · '+escapeTime(item.created_at),'secondary',async()=>{
        try{
          const {record}=await api(understandingBase(gid,sid)+'revisions/'+item.revision);
          openInspector('Understanding Core · R'+item.revision,c=>{
            const pre=document.createElement('pre');pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';pre.textContent=JSON.stringify(record.understanding,null,2);c.append(pre);
          });
        }catch(e){toast(e.message)}
      }));
    });
  }catch(e){toast(e.message)}
};
function updateHeader() {
  const group=state.groups.find(g=>g.id===state.groupId);
  const session=(state.sessionLists.get(state.groupId)||[]).find(s=>s.id===state.sessionId);
  $('crumbGroup').textContent=group?.name||'Nori';
  $('crumbSession').textContent=session?.title||'';
  $('topbar').classList.toggle('hasSession',!!session);
  const key=session?state.groupId+':'+session.id:'';
  $('contextUsage').classList.toggle('hidden',!key);
  $('understandingToggle').disabled=!state.groupId;
  const understandingKey=scopedGroup(state.groupId)?key:state.groupId;
  if(understandingGroup!==understandingKey){understandingGroup=understandingKey;understandingState=null;understandingRecord=null;renderUnderstandingSidebar();void refreshUnderstandingSidebar();}
  if(contextViewKey!==key){
   contextViewKey=key;contextRequestId++;renderContextUsage(null);
  }
}
let navigationEpoch=0;
async function detachChatView(){
  if(state.steeringPending||state.stopPending||state.pausePending)return false;
  if(!state.busy)return true;
  // Core ticket admission, not arrival of a UI stream, owns the job.
  // Legacy group exclusivity governs new work, never the right to inspect a view.
  const run=attachedChatRun;
  if(!run)return false; // still staging the original input, not model work
  if(!state.chatAttemptId){
    let accepted;
    try{accepted=(await api(chatRequestUrl(run.gid,run.requestId))).ticket;}catch{return false;}
    if(attachedChatRun!==run||run.detached)return !state.busy;
    if(!accepted||accepted.requestId!==run.requestId||accepted.sourceSessionId!==run.sid)return false;
    state.chatAttemptId=accepted.attemptId;
  }
  if(attachedChatRun!==run||state.steeringPending||state.stopPending||state.pausePending)return false;
  run.onAdmitted?.();
  run.detached=true;
  run.controller?.abort();
  attachedChatRun=null;
  state.busy=false;state.chatStopUrl=null;state.chatAttemptId=null;state.activeBubble=null;renderGenerationQueue(null);
  state.steeringDraft=null;state.pausePending=false;state.pauseRequested=false;
  return true;
}
async function openGroup(gid) {
  const navigation=++navigationEpoch;
  closeRowMenu();closeSurface();
  const next=(scopedGroup(gid)?groupMain(gid):null)||(state.sessionLists.get(gid)||[])[0]?.id||null;
  if(scopedGroup(gid)&&state.groupId===gid&&state.sessionId===next){state.expanded.add(gid);renderSidebar();closeSidebar();return;}
  if(!await detachChatView()){toast('กรุณารอให้ Core รับข้อความก่อนเปลี่ยน Session');return;}
  if(navigation!==navigationEpoch)return;
  state.groupId=gid;state.sessionId=next;
  if(scopedGroup(gid))state.expanded.add(gid);
  renderSidebar();updateHeader();await showSession();closeSidebar();
}
async function selectSession(gid,sid) {
  const navigation=++navigationEpoch;
  closeRowMenu();closeSurface();
  if(state.groupId===gid&&state.sessionId===sid){closeSidebar();return;}
  if(!await detachChatView()){toast('กรุณารอให้ Core รับข้อความก่อนเปลี่ยน Session');return;}
  if(navigation!==navigationEpoch)return;
  state.groupId=gid;state.sessionId=sid;state.expanded.add(gid);
  renderSidebar();updateHeader();await showSession();closeSidebar();
}
function renderComposerProviders(){
 const menu=$('modelProvider');menu.replaceChildren();
 const choices=composerProviders().length?composerProviders():[{id:'ollama',label:'Ollama',available:false}];
 for(const p of choices){
  if(p.id==='chatgpt-mcp')continue;
  if((liveVoiceClient.agentMode()||liveVoiceClient.nativeMode())&&!['llamacpp','typhoon'].includes(p.id))continue;
  const option=document.createElement('option');option.value=p.id;option.textContent=p.label;option.disabled=p.id==='chatgpt-mcp'&&!p.available;menu.append(option);
 }
}
function setComposerModel(preferred='',provider='ollama'){
  const nativeChat=liveVoiceClient.agentMode()||liveVoiceClient.nativeMode();
  if(nativeChat&&!['llamacpp','typhoon'].includes(provider)&&! /^(llamacpp|typhoon):\/\//.test(preferred)){preferred=liveVoiceClient.defaultNativeModel()||composerModels().find(m=>['llamacpp','typhoon'].includes(m.provider))?.id||'';provider=preferred.split('://')[0]||'llamacpp';}
  renderComposerProviders();
  const externalMode=isExternalControlMode();
  const known=composerModels().find(model=>model.id===preferred);
  state.preferredModel=preferred;
  state.modelBackendProvider=known?.provider||composerProviders().find(item=>preferred.startsWith(item.id+'://'))?.id||provider||state.modelBackendProvider||'ollama';
  state.modelProvider=state.externalIntelligenceProvider==='chatgpt-mcp'?'chatgpt-mcp':state.modelBackendProvider;
  $('modelProvider').value=state.modelBackendProvider;
  const available=composerModels().filter(model=>model.provider===state.modelBackendProvider);
  const placeholder=document.createElement('option');
  placeholder.value='';placeholder.disabled=!externalMode;
  placeholder.textContent=available.length?'เลือกโมเดล':'ไม่มีโมเดลให้เลือก';
  ui.select.replaceChildren(placeholder);
  if(externalMode)placeholder.textContent='';
  for(const model of (externalMode?[]:available)){const option=document.createElement('option');option.value=model.id;option.textContent=model.name;ui.select.append(option);}
  const hiddenPreferred=!known&&state.unavailableModelIds.has(preferred);
  if(!externalMode&&preferred&&!known&&!hiddenPreferred){const option=document.createElement('option');option.value=preferred;option.textContent=preferred.replace(/^[a-z]+:\/\//,'')+' · ใช้งานไม่ได้';option.disabled=true;ui.select.append(option);}
  ui.select.value=externalMode?'':hiddenPreferred?'':preferred||(state.modelPolicy?.inherited?'':(state.modelBackendProvider==='ollama'||nativeChat)?available[0]?.id||'':'');
  if(externalMode){$('thinkMode').selectedIndex=-1;$('agentTools').checked=true;}
  else $('thinkMode').value=state.preferredThinkMode||'auto';
  const connection=composerProviders().find(item=>item.id===state.modelProvider),name=providerName(state.modelProvider);
  $('connectionDot').className='dot '+(connection?.online?'online':'offline');
  const chatGPT=state.modelBackendProvider==='chatgpt';
  const backendConnection=state.providers.find(item=>item.id===state.modelBackendProvider);
  $('chatGPTManageUsage').classList.toggle('hidden',externalMode||!(chatGPT&&backendConnection?.available));
  $('connectionText').textContent=state.modelProvider==='chatgpt-mcp'?
    (connection?.online?'ChatGPT-MCP external control channel · Tools available by default':name+' · '+(connection?.reason||'Not connected')):
    connection?.online?(chatGPT?'Using ChatGPT plan':name+' เชื่อมต่อแล้ว')+' · '+modelCountText(connection):
    name+' · '+(connection?.error||connection?.reason||'ยังไม่เชื่อมต่อ');
  void refreshEfforts();
}
function applyComposerPolicy(policy={}){
  state.modelPolicy=policy.modelPolicy||null;state.coreRole=policy.coreRole||null;state.roleRoutingMode=policy.roleRoutingMode||null;
  selectedEffort=policy.reasoningEffort||'default';
  state.preferredThinkMode=policy.thinkMode||'auto';
  $('thinkMode').value=state.preferredThinkMode;
  state.preferredUseTools=policy.useTools!==false;
  $('agentTools').checked=state.preferredUseTools;
  state.externalIntelligenceProvider=policy.externalIntelligenceProvider||'none';
  if(!liveAgentPrevious||liveAgentPrevious.key!==state.groupId+':'+state.sessionId)$('chatMode').value=isExternalControlMode()?'mcp':'normal';
  setComposerModel(policy.model);
}
let transcriptView=null,sessionLoad=0;
let groupNoticeScope=null,groupNoticeCursor=null,groupNoticeRefresh=false;
let roleStatusScope=null,lastRoleReportId=null,roleStatusRefresh=false;
const groupNoticeLabels={provider_quota_exhausted:'ChatGPT quota exhausted',provider_rate_limited:'Provider rate limited',provider_auth_failed:'Provider sign-in required',provider_unavailable:'Provider unavailable',pending_approval:'Waiting for approval',approval_resolved:'Approval resolved',completed:'Completed',paused:'Paused',failed:'Failed',tool_outcome_uncertain:'Tool outcome uncertain',cancelled:'Cancelled',interrupted:'Interrupted'};
function resetGroupNotifications(gid){
 if(groupNoticeScope===gid)return;
 groupNoticeScope=gid;groupNoticeCursor=null;$('groupNotifications').hidden=true;$('groupNotificationItems').replaceChildren();
 $('activityToggle').removeAttribute('data-notifications');
}
async function syncRoleStatus(){
 const gid=state.groupId,section=$('roleExecutionStatus');if(!gid||!scopedGroup(gid)){section.hidden=true;roleStatusScope=null;return;}
 if(roleStatusRefresh)return;roleStatusRefresh=true;
 try{
  const result=await api('/api/groups/'+gid+'/roles');
  if(gid!==state.groupId)return;
  const fresh=roleStatusScope!==gid;roleStatusScope=gid;
  const old=fresh?null:lastRoleReportId;lastRoleReportId=result.lastReportId;
  section.hidden=result.configuration.mode==='unified';if(section.hidden)return;
  const items=$('roleExecutionItems');items.replaceChildren();
  for(const [key,title] of [['conversation','Conversation'],['understanding','Understanding / Supervisor'],['working','Working']]){
   const item=document.createElement('div');item.className='groupNotification';const value=result.status[key];
   const label=document.createElement('span');label.textContent=title+' · '+(result.externalMain?'External Main control':value.state);
   const detail=document.createElement('small');detail.textContent=(result.models?.[key]||'')+(key==='understanding'?' · '+(value.pending??0)+' pending':key==='working'?' · '+(value.queued??0)+' queued':'');item.append(label,detail);
   if(value.error){const error=document.createElement('small');error.textContent=value.error;item.append(error);}
   const generation=result.generations?.[key];if(generation){const metrics=document.createElement('small');metrics.textContent='Last generation: '+(generation.durationMs/1000).toFixed(1)+'s'+(generation.usage?.promptTokens!=null?' · '+generation.usage.promptTokens+' input / '+(generation.usage.completionTokens??'?')+' output tokens':'');item.append(metrics);}
   items.append(item);
  }
  const controls=$('roleExecutionControls');controls.replaceChildren();
  if(!result.externalMain){
    const working=result.status.working;
    if(working.state==='running'||working.queued>0&&!working.paused)controls.append(btn('Stop Working','secondary compact',async()=>{try{await api('/api/groups/'+gid+'/roles/stop','POST',{});}catch(e){toast(e.message);}}));
    if(working.paused||working.state==='reconciliation_required'||working.state==='failed'||result.status.understanding.state==='failed')controls.append(btn('Resume roles','secondary compact',async()=>{try{await api('/api/groups/'+gid+'/roles/resume','POST',{});}catch(e){toast(e.message);}}));
  }
  if(!fresh&&old!==result.lastReportId&&result.lastReportId&&state.sessionId===groupMain(gid)&&!state.busy)await showSession();
 }catch{/* Retry the next local status poll. */}finally{roleStatusRefresh=false;}
}
async function syncGroupNotifications(){
 const gid=state.groupId;if(!gid)return;resetGroupNotifications(gid);
 if(groupNoticeRefresh)return;groupNoticeRefresh=true;
 try{
  const result=await api('/api/groups/'+gid+'/notifications?limit=25');
  if(state.groupId!==gid||groupNoticeScope!==gid)return;
  const items=result.items||[],previous=groupNoticeCursor;
  const newest=items.at(-1)?.sequence??0;
  if(previous===newest)return;
  groupNoticeCursor=newest;
  const list=$('groupNotificationItems');list.replaceChildren();
  for(const item of items.slice(-12).reverse()){
   const row=document.createElement('div');row.className='groupNotification';row.dataset.kind=item.kind;
   const label=document.createElement('span');label.textContent=item.childTitle+' · '+(groupNoticeLabels[item.kind]||item.kind);
   const time=document.createElement('time');time.dateTime=item.createdAt;time.textContent=new Date(item.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
   row.append(label,time);if(item.toolName){const detail=document.createElement('small');detail.textContent=item.toolName;row.append(detail);}list.append(row);
  }
  $('groupNotifications').hidden=!items.length;
  const fresh=previous===null?[]:items.filter(item=>item.sequence>previous);
  if(fresh.length){const last=fresh.at(-1);toast(last.childTitle+' · '+(groupNoticeLabels[last.kind]||last.kind));}
  if(items.length)$('activityToggle').dataset.notifications=String(items.length);else $('activityToggle').removeAttribute('data-notifications');
 }catch{/* Next scoped status refresh recovers the durable notices. */}finally{groupNoticeRefresh=false;}
}
function clearTranscript(){
  state.messagePage=null;showOlderButton();
  disposeAttachmentViews(ui.messages);
  ui.messages.replaceChildren();
  ui.empty.style.display='flex';
}
function showTranscriptFor(groupId,sessionId){
  if(transcriptView?.groupId===groupId&&transcriptView.sessionId===sessionId)return transcriptView;
  clearTranscript();
  followLatestChat=true;
  activity.setScope(groupId,sessionId);resetGroupNotifications(groupId);void syncGroupNotifications();void syncRoleStatus();
  $('goalContinuityCard')?.remove();goalCardKey='';
  transcriptView={groupId,sessionId,ready:false,history:[]};
  return transcriptView;
}
async function showSession() {
  const g=state.groupId,s=state.sessionId;
  persistCurrentView();restoreComposerDraft(g,s);
  const load=++sessionLoad;
  const current=()=>load===sessionLoad&&g===state.groupId&&s===state.sessionId;
  const view=showTranscriptFor(g,s);
  state.viewReady=false;enableControls();
  try {
    if(!s){
      const policy=g?(await api('/api/groups/'+g+'/workspace')).workspace:{};
      if(!current())return;
      applyComposerPolicy(policy);
    }else{
      const base='/api/groups/'+g+'/sessions/'+s;
      const [details,history,waiting,activityHistory,stagedAttachments]=await Promise.all([
        api(base),api(base+'/messages?limit=80'),api(base+'/chat/pending'),api(base+'/activity?limit=100'),api(base+'/attachments')
      ]);
      const continuation=details.session.handoff?.provenance?.kind==='live_task_continuation'&&!history.paging?.hasMore?
        await api(base+'/continuation-source').catch(()=>null):null;
      if(!current())return;
      applyComposerPolicy(details.session);
      fileDraft.restore(stagedAttachments.attachments||[]);
      const holdScroll=view.ready&&!followLatestChat;
      const previousTop=chatArea.scrollTop;
      const boundary=holdScroll?view.history.findIndex(message=>message.id===history.messages[0]?.id):-1;
      // Keep earlier pages already loaded by a reader during a same-Session refresh.
      const earlier=boundary>0?view.history.slice(0,boundary):[];
      const paging=earlier.length?state.messagePage:
        {cursor:history.paging?.nextCursor||null,hasMore:!!history.paging?.hasMore};
      view.history=[...earlier,...history.messages];
      clearTranscript();
      $('activityNotices').querySelectorAll(':scope > .workProgress').forEach(item=>item.remove());
      $('contextHandoffCount').textContent='Context handoffs: '+(details.contextHandoffCount??details.session.contextHandoffCount??0);
      renderGoalContinuity(g,s,details.goalContinuity||null);
      for(const work of details.workItems||[])renderWorkProgress($('activityNotices'),work);
      if(continuation?.message)createMessage('user',continuation.message.content,'','',null,continuation.message.attachments);
      for(const m of view.history)renderStoredMessage(m);

      const completedThinking=new Set(view.history.filter(message=>message.role==='assistant'&&(message.thinking||message.thinkingRounds?.length)&&message.chatAttemptId)
        .map(message=>message.chatAttemptId));
      const partialThinking=new Map();
      for(const event of activityHistory.events||[]){
        if(event.event!=='model_thinking'||!event.attemptId||completedThinking.has(event.attemptId))continue;
        const key=event.attemptId+':'+(event.sequence??event.round??'legacy');
        const item=partialThinking.get(key)||{attemptId:event.attemptId,round:event.round,sequence:event.sequence,text:'',provider:event.provider,model:event.model,status:event.status,createdAt:event.createdAt};
        item.text+=event.summary||'';item.status=event.status||item.status;partialThinking.set(key,item);
      }
      for(const item of partialThinking.values()){
        if(!item.text)continue;
        const next=view.history.find(message=>message.createdAt>item.createdAt);
        const before=next?ui.messages.querySelector('[data-message-id="'+CSS.escape(next.id)+'"]'):null;
        appendTimelineThinking(item.text,{attemptId:item.attemptId,round:item.round,sequence:item.sequence,provider:item.provider,model:item.model,status:item.status||'partial',replace:true,before});
      }
      if(!waiting.activeChat)activityThinking.replaceChildren();
      if(details.activeWork&&!details.workItems?.some(work=>work.taskId===details.activeWork.taskId))renderWorkProgress($('activityNotices'),details.activeWork);
      void activity.sync().catch(error=>{if(current())toast(error.message);});

      state.messagePage={...paging,loading:false};
      showOlderButton();
      if(view.history.length||waiting.pending||continuation?.message)ui.empty.style.display='none';
      if(details.session.status==='running')toast('Session กำลังประมวลผลที่ Core');
      if(waiting.pending)showApproval(g,s,waiting.pending);
      if(holdScroll)chatArea.scrollTop=previousTop;
      else scrollBottom();
      if(waiting.activeChat&&!state.busy)void restoreChat({gid:g,requestId:waiting.activeChat.requestId});
    }
    view.ready=state.viewReady=true;
  }catch(e){
    if(current()){state.viewReady=view.ready;toast(e.message);}
  }finally{
   if(current()){
    enableControls();
    if(s)refreshContextUsage(g,s).catch(()=>{if(current())renderContextUsage(null);});
   }
  }
}
async function newSession(groupId) {
  closeRowMenu();closeSurface();
  if(!await detachChatView()){toast('กรุณารอข้อความปัจจุบันก่อนสร้าง Session');return;}
  try {
    const r=await api('/api/groups/'+groupId+'/sessions','POST',scopedGroup(groupId)?{title:'New Subagent'}:{title:'New Session',model:state.models.find(model=>model.provider==='ollama')?.id||''});
    state.groupId=groupId;state.sessionId=r.session.id;state.expanded.add(groupId);
    await refreshGroups({selectFirst:false});await showSession();closeSidebar();
  }catch(e){toast(e.message);}
}
$('addGroup').onclick=()=>openModal('New SessionGroup',c=>{
  const name=input('ชื่อกลุ่ม');name.el.id='groupName';name.el.maxLength=100;
  const goal=input('เป้าหมายของกลุ่ม (ไม่บังคับ)','',true);goal.el.id='groupGoal'; c.append(name.wrapper,goal.wrapper);name.el.focus();
},async()=>{
  if(!await detachChatView())throw new Error('กรุณารอให้ Core รับข้อความก่อนสร้าง SessionGroup');
  const group=(await api('/api/groups','POST',{name:$('groupName').value,goal:$('groupGoal').value})).group;
  state.groupId=group.id;state.sessionId=group.rootSessionId||null;state.expanded.add(group.id);
  await refreshGroups({selectFirst:false});await showSession();closeSidebar();
  setTimeout(()=>ui.input.focus({preventScroll:true}),0);
});
function showDeletePrompt({title,description,confirmText,action,buttonLabel}){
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
    description:'การลบ Session จะลบข้อความ ไฟล์แนบ Tool Event Journal และ Checkpoint ของ Session นี้อย่างถาวร แต่ Workspace Policy, Plugin Permissions, Durable Tasks, OngoingUnderstanding และ Group Continuity ที่บันทึกไว้ใน SessionGroup จะยังอยู่ ข้อความบางส่วนที่บันทึกเป็น Group Continuity อาจยังคงอยู่แม้ลบ Session แล้ว จึงไม่ใช่การลบข้อความทุกสำเนา',
    action:async title=>{
      await api('/api/groups/'+gid+'/sessions/'+sid,'DELETE',{confirmTitle:title,permanent:true});
      const selected=state.groupId===gid&&state.sessionId===sid;
      if(selected)state.sessionId=null;
      await refreshGroups({selectFirst:false});if(selected)await showSession();
      toast('ลบ Session แล้ว · ความจำของกลุ่มยังคงอยู่');
    }
  });
}
function confirmDeleteGroup(gid){
  const group=state.groups.find(g=>g.id===gid);
  if(!group)return toast('ไม่พบ SessionGroup ที่ต้องการลบ');
  const n=(state.sessionLists.get(gid)||[]).length;
  showDeletePrompt({title:'ลบ SessionGroup',confirmText:group.name,buttonLabel:'ลบทั้ง SessionGroup ถาวร',
    description:'การลบนี้จะลบ SessionGroup “'+group.name+'” พร้อม Sessions จำนวน '+n+' รายการ ข้อความ ไฟล์แนบ Checkpoint การตั้งค่า Plugin และฐานข้อมูล SQLite OngoingUnderstanding ของกลุ่มนี้ทั้งหมด แต่ไม่ลบ Global Memory หรือ SessionGroup อื่น การลบไม่สามารถย้อนกลับจากหน้าเว็บได้',
    action:async name=>{
      await api('/api/groups/'+gid,'DELETE',{confirmName:name,permanent:true});
      state.expanded.delete(gid);
      const selected=state.groupId===gid;
      if(selected){state.groupId=null;state.sessionId=null;}
      await refreshGroups({selectFirst:true});if(selected)await showSession();
      toast('ลบ SessionGroup แล้ว · Global Memory และกลุ่มอื่นไม่เปลี่ยน');
    }
  });
}
function renameGroup(gid){
 const group=state.groups.find(g=>g.id===gid);if(!group)return;
 openModal('Rename Group',c=>{const name=input('Group name',group.name);name.el.id='renameValue';name.el.maxLength=100;c.append(name.wrapper);name.el.focus();name.el.select();},async()=>{
  const name=$('renameValue').value.trim();if(!name)throw Error('Enter a Group name');
  await api('/api/groups/'+gid,'PATCH',{name});await refreshGroups({selectFirst:false});
 });
}
function renameSession(gid=state.groupId,sid=state.sessionId) {
 const session=(state.sessionLists.get(gid)||[]).find(s=>s.id===sid);if(!session)return;
 openModal(scopedGroup(gid)?'Rename Subagent':'Rename Session',c=>{
  const title=input('Session name',session.title);title.el.id='renameValue';title.el.maxLength=160;c.append(title.wrapper);title.el.focus();title.el.select();
 },async()=>{const title=$('renameValue').value.trim();if(!title)throw Error('Enter a Session name');
  await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',{title});await refreshGroups({selectFirst:false});});
}
async function openSessionSettings(gid,sid){
 const request=surfaceEpoch;const {session:s}=await api('/api/groups/'+gid+'/sessions/'+sid);if(request!==surfaceEpoch)return;
 if(s.coreRole==='working')return openGroupSettings(gid);
 const inherited=!!s.modelPolicy?.inherited,active=['running','pending_approval'].includes(s.status);
 let sessionEffort;
 let selectedProvider=s.externalIntelligenceProvider==='chatgpt-mcp'?'chatgpt-mcp':s.provider||'ollama';
 openSessionPage(gid,sid,'Session Settings · '+s.title,c=>{
  const note=document.createElement('p');note.className='hint';note.textContent=inherited?(s.modelPolicy?.mainExternal?'Single: uses the shared native Group worker model; ChatGPT-MCP controls Main only.':'Single: model inherits Main. Other Session settings are independent.'):scopedGroup(gid)?'These controls affect only this Session.':'Legacy Session: shared Workspace policy is managed in Group Settings.';
  c.append(note);
  const provider=document.createElement('select');provider.id='sessionSettingsProvider';
  for(const p of state.providers.filter(p=>p.id!=='chatgpt-mcp'||s.sessionRole==='root')){const o=document.createElement('option');o.value=p.id;o.textContent=p.label;provider.append(o);}
  provider.value=selectedProvider;
  const model=document.createElement('select');model.id='sessionSettingsModel';
  function models(preferred){
   model.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent=provider.value==='chatgpt-mcp'?'External inbox':'Choose model';model.append(blank);
   const available=state.models.filter(m=>m.provider===provider.value);
   for(const m of available){const o=document.createElement('option');o.value=m.id;o.textContent=m.name;model.append(o);}
   if(preferred&&!available.some(m=>m.id===preferred)&&provider.value!=='chatgpt-mcp'){const o=document.createElement('option');o.value=preferred;o.textContent=preferred+' · unavailable';model.append(o);}
   model.value=provider.value==='chatgpt-mcp'?'':preferred||'';model.disabled=inherited||active||!scopedGroup(gid)||provider.value==='chatgpt-mcp';
  }
  const label=document.createElement('label');label.textContent='Provider / Model';label.append(provider,model);c.append(label);
  provider.disabled=inherited||active||!scopedGroup(gid);provider.onchange=()=>{models('');};models(s.model);
  const think=document.createElement('select');think.id='sessionSettingsThink';for(const value of ['auto','on','off']){const o=document.createElement('option');o.value=value;o.textContent=value;think.append(o);}think.value=s.thinkMode||'auto';
  const thinking=document.createElement('label');thinking.textContent='Thinking';thinking.append(think);c.append(thinking);
   const effort=sessionEffort=modelEffortField('sessionSettingsEffort',{model:()=>model.value,think:()=>think.value!=='off',locked:()=>active||!scopedGroup(gid)||provider.value==='chatgpt-mcp',initial:s.reasoningEffort});
   const effortLabel=document.createElement('label');effortLabel.textContent='Reasoning Effort';effortLabel.append(effort.select);c.append(effortLabel);
   provider.addEventListener('change',()=>void effort.refresh({reset:true}));model.addEventListener('change',()=>void effort.refresh({reset:true}));think.addEventListener('change',()=>void effort.refresh());void effort.refresh();
  const tools=document.createElement('input');tools.type='checkbox';tools.id='sessionSettingsTools';tools.checked=s.useTools!==false;
  const toolLabel=document.createElement('label');toolLabel.textContent='Tools (shared Group permissions)';toolLabel.append(tools);c.append(toolLabel);
  const window=input('Context window (empty = runtime)',s.contextWindow??'');window.el.id='sessionSettingsWindow';window.el.type='number';window.el.min='1024';window.el.max='262144';c.append(window.wrapper);
  for(const el of [think,tools,window.el])el.disabled=active||!scopedGroup(gid);
  if(active)panelLine(c,'Status','Running — stop or wait before changing Session settings');
 },!active&&scopedGroup(gid)?async()=>{
  const provider=$('sessionSettingsProvider').value,model=$('sessionSettingsModel').value;
  const desired={thinkMode:$('sessionSettingsThink').value,reasoningEffort:provider==='chatgpt-mcp'?'default':sessionEffort.value(),useTools:$('sessionSettingsTools').checked,contextWindow:$('sessionSettingsWindow').value?Number($('sessionSettingsWindow').value):null};
  if(!inherited){
   if(provider!=='chatgpt-mcp'&&!model)throw Error('Choose a model');
   desired.externalIntelligenceProvider=provider==='chatgpt-mcp'?'chatgpt-mcp':'none';
   if(provider!=='chatgpt-mcp')desired.model=model;
  }
  const patch=Object.fromEntries(Object.entries(desired).filter(([key,value])=>s[key]!==value));if(Object.keys(patch).length)await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',patch);
  await refreshGroups({selectFirst:false});if(state.groupId===gid&&state.sessionId===sid&&!state.busy)await showSession();
 }:null);
}

async function openContextBudget(){
  if(!state.groupId||!state.sessionId)return;
  try{
    const gid=state.groupId,sid=state.sessionId;
    const [r,details,auto,{workspace:policy}]=await Promise.all([api('/api/groups/'+gid+'/sessions/'+sid+'/context'),api('/api/groups/'+gid+'/sessions/'+sid),api('/api/groups/'+gid+'/sessions/'+sid+'/auto-rollover'),api('/api/groups/'+gid+'/workspace')]);
    const managedWorking=details.session.coreRole==='working';
    openSessionPage(gid,sid,'Context · '+details.session.title,c=>{
      const usage=r.liveUsage??r.nativeUsage;
      panelLine(c,'Context',usage?contextNumber(usage.contextTokens??usage.promptTokens)+' / '+(usage.windowTokens?contextNumber(usage.windowTokens):'—')+(usage.estimated?' (estimated)':''):'—');
      panelLine(c,'Understanding',usage?.understandingTokens!=null?contextNumber(usage.understandingTokens)+' tokens':'—');
      panelLine(c,'Configured window',r.context.configuredWindowTokens?contextNumber(r.context.configuredWindowTokens):'Model default');
      panelLine(c,'Automatic continuation',auto.settings.enabled?'Managed by Nori Core · ON':'Legacy policy · runtime status OFF');
      panelLine(c,'Execution context',String(usage?.round??1));panelLine(c,'Model round',String(usage?.modelRound??'-'));panelLine(c,'Last native context',Number.isInteger(usage?.lastNativeContextTokens)?contextNumber(usage.lastNativeContextTokens)+' tokens (Model '+(usage.lastNativeModelRound??'-')+')':'-');panelLine(c,'Context renewal threshold',String(auto.settings.thresholdPercent??85)+'%');const decision=usage?.renewalDecision;if(decision){panelLine(c,'Last Core renewal decision',(decision.source==='projected_next_prompt'?'Projected ≈':'Native ')+contextNumber(decision.decisionTokens)+' / '+contextNumber(decision.windowTokens)+' tokens · Model '+decision.modelRound);panelLine(c,'Effective renewal threshold',contextNumber(decision.effectiveThresholdTokens)+' tokens ('+(decision.effectiveThresholdTokens/decision.windowTokens*100).toFixed(1)+'%)');panelLine(c,'Native total at decision',contextNumber(decision.nativeContextTokens)+' tokens');}
      if(!state.busy){
        const threshold=input('Context renewal threshold (%)',auto.settings.thresholdPercent??85);threshold.el.id='contextRenewalPercentInput';threshold.el.type='number';threshold.el.min='30';threshold.el.max='85';threshold.el.step='1';threshold.el.disabled=managedWorking;c.append(threshold.wrapper);if(r.context.provider==='ollama'){const limit=input('Context window (tokens; ว่าง = ค่าโมเดล)',r.context.configuredWindowTokens??'');limit.el.id='contextWindowInput';limit.el.type='number';limit.el.min='1024';limit.el.max='262144';limit.el.disabled=managedWorking;c.append(limit.wrapper);}
        for(const [label,key] of [['Agent rounds (ว่าง = ไม่จำกัด)','agentRoundLimit'],['Tool calls (ว่าง = ไม่จำกัด)','agentToolCallLimit']]){
          const field=input(label,(managedWorking?details.session[key]:policy[key])??'');field.el.id='runtime_'+key;field.el.type='number';field.el.min='1';field.el.step='1';field.el.disabled=managedWorking;c.append(field.wrapper);
        }
      }
    },!state.busy?async()=>{
      const raw=managedWorking?undefined:$('contextWindowInput')?.value.trim();
      const desired=managedWorking?{}:{agentRoundLimit:readWorkspaceLimit($('runtime_agentRoundLimit')),agentToolCallLimit:readWorkspaceLimit($('runtime_agentToolCallLimit'))};const thresholdValue=Number($('contextRenewalPercentInput').value);if(!Number.isInteger(thresholdValue)||thresholdValue<30||thresholdValue>85)throw Error('Context renewal percentage must be 30-85');if(!managedWorking&&thresholdValue!==auto.settings.thresholdPercent)desired.contextRenewalPercent=thresholdValue;
      if(raw!==undefined){
        const contextWindow=raw===''?null:Number(raw);
        if(scopedGroup(gid)){if(contextWindow!==details.session.contextWindow)await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',{contextWindow});}
        else desired.contextWindow=contextWindow;
      }
      if(Object.entries(desired).some(([key,value])=>value!==policy[key]))
        await api('/api/groups/'+gid+'/workspace','PUT',{...desired,expectedRevision:policy.revision});
      await showSession();
    }:null,'บันทึกค่าการรัน');
  }catch(e){toast(e.message);}
}
async function openHandoff(){
  if(!state.groupId||!state.sessionId||state.busy)return;
  const gid=state.groupId,sid=state.sessionId;
  try{
    const source=(await api('/api/groups/'+gid+'/sessions/'+sid)).session;
    let rolloverDraft=null;
    openModal('ส่งต่อไป Session ใหม่',c=>{
      const expl=document.createElement('p');expl.className='hint';
      expl.textContent='สร้าง Session ใหม่ที่ว่าง พร้อมสรุปที่คุณตรวจทาน การทำงานต่อให้สั่งในแชท';
      const title=input('ชื่อ Session ใหม่','ต่อจาก '+source.title);title.el.id='handoffTitle';title.el.maxLength=160;
      const summary=input('สรุปบริบทสำหรับ Session ใหม่ (ผู้ใช้ตรวจแก้ไขก่อนยืนยัน)','',true);
      summary.el.id='handoffSummary';summary.el.maxLength=4000;
      const draftStatus=document.createElement('div');draftStatus.className='hint';
      draftStatus.id='rolloverDraftStatus';
      draftStatus.textContent='ให้ Nori สร้างสรุปด้วย AI พร้อม Message IDs ต้นทาง แล้วตรวจแก้ไขก่อนยืนยันได้';
      const makeDraft=btn('Generate Rollover Draft','secondary',async()=>{
        makeDraft.disabled=true;makeDraft.textContent='Generating rollover summary...';
        try{
          const draft=(await api('/api/groups/'+gid+'/sessions/'+sid+'/rollover/preview','POST',{
            model:ui.select.value||source.model})).preview;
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
      c.append(expl,title.wrapper,summary.wrapper,makeDraft,draftStatus);
    },async()=>{
      const result=rolloverDraft?
        await api('/api/groups/'+gid+'/sessions/'+sid+'/rollover/commit','POST',{
          token:rolloverDraft.token,confirmed:true,title:$('handoffTitle').value,
          summary:$('handoffSummary').value
        }):
        await api('/api/groups/'+gid+'/sessions/'+sid+'/handoff','POST',{
          confirmed:true,expectedSourceUpdatedAt:source.updatedAt,
          title:$('handoffTitle').value,summary:$('handoffSummary').value
        });
      state.groupId=gid;state.sessionId=result.session.id;state.expanded.add(gid);
      await refreshGroups({selectFirst:false});await showSession();closeSidebar();
      toast('สร้าง Session ใหม่และส่งต่อบริบทอย่างปลอดภัยแล้ว');
    },'ยืนยันและสร้าง Session');
  }catch(e){toast(e.message);}
}
function openGroupWorkspace(){if(state.groupId)openGroupSettings(state.groupId).catch(e=>toast(e.message));}

async function openNoriCortex(gid=null){
  const url=gid?'/api/groups/'+gid+'/cortex':'/api/cortex';
  const request=surfaceEpoch;const {cortex}=await api(url);if(request!==surfaceEpoch)return;
  inspectorGroup=gid;
  openInspector('NoriCortex',c=>{
    if(gid)c.append(btn('Live Understanding','secondary compact',()=>gid===state.groupId?openLiveUnderstanding(gid):openCortexUnderstanding(gid,groupMain(gid)).catch(e=>toast(e.message))));
    else c.append(btn('‹ Settings','secondary compact dialogBack',()=>openSettings().catch(e=>toast(e.message))));
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='Nori manages understanding, memory and knowledge itself. Inspect records and sources here; correct understanding by talking to Nori.';
    c.append(hint);
    for(const service of cortex.services){
      panelLine(c,service.id,(service.enabled?'Active':'Unavailable')+' · '+service.role+(service.installed===false?' · component not found':''));
    }
    const action=(label,callback,id)=>{const item=btn(label,'secondary',()=>callback().catch(e=>toast(e.message)));if(id)item.id=id;c.append(item);};
    if(gid){
      action('Current Understanding & Revision History',()=>openCortexUnderstanding(gid,gid===state.groupId?state.sessionId:groupMain(gid)),'groupUnderstanding');
      action('Working Plan & Revision History',()=>openWorkingPlan(gid),'groupWorkingPlan');
      action('Knowledge & Evidence',()=>openGroupKnowledge(gid),'groupKnowledge');
      action('SessionGroup Memory records',()=>openWorkspaceMemory('group',gid),'groupMemory');
      if(cortex.profileQueue)panelLine(c,'Profile memory queue','Pending '+cortex.profileQueue.queued+' · Completed '+cortex.profileQueue.done+' · Failed '+cortex.profileQueue.failed);
    }
    action('Global Memory records',()=>openWorkspaceMemory('global',gid),'workspaceGlobalMemory');
  });
}
async function openWorkingPlan(gid,sid=null,revision=null,before=null){
  sid=sid||(gid===state.groupId?state.sessionId:groupMain(gid))||(state.sessionLists.get(gid)||[])[0]?.id;
  const epoch=surfaceEpoch;
  if(!sid){inspectorGroup=gid;openInspector('NoriCortex · Working Plan',c=>panelLine(c,'Working Plan','Select a Session to inspect its plan.'));return;}
  const base='/api/groups/'+gid+'/sessions/'+sid+'/working-plan';
  const [current,history]=await Promise.all([api(base+(revision?'?revision='+revision:'')),api(base+'?history=true'+(before?'&revision='+before:''))]);if(epoch!==surfaceEpoch)return;
  const plan=current.plan,session=(state.sessionLists.get(gid)||[]).find(s=>s.id===sid);
  inspectorGroup=gid;openInspector('NoriCortex · Working Plan',c=>{
    if(!revision)c.dataset.workingPlanScope=gid+':'+sid;
    const panel=document.createElement('section');panel.className='workingPlanPanel';c.append(panel);c=panel;
    panelLine(c,'Session',session?.title||sid);
    const hint=document.createElement('p');hint.className='hint';hint.textContent='Model-authored, evolving plan. Not proof of completion or permission. Nori updates it as work and evidence change.';c.append(hint);
    c.append(btn('Refresh current plan','secondary compact',()=>openWorkingPlan(gid,sid).catch(e=>toast(e.message))));
    if(!plan.revision)panelLine(c,'Working Plan','No plan saved for this Session. Simple conversation and small work may not need one.');
    else{panelLine(c,'Revision','R'+plan.revision+' / R'+plan.currentRevision);panelLine(c,'Goal',plan.goal);panelLine(c,'Scale',plan.scale);panelLine(c,'Frameworks',plan.frameworks?.length?plan.frameworks.join(', '):'General scientific work');panelLine(c,'Next step',plan.nextStep);panelLine(c,'Updated',escapeTime(plan.updatedAt));const pre=document.createElement('pre');pre.id='workingPlanDocument';pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';pre.textContent=plan.document;c.append(pre);}
    panelLine(c,'Revision history',history.plan.history?.length?'Select a recorded version.':'No revisions');
    for(const entry of history.plan.history||[])c.append(btn('R'+entry.revision+' · '+escapeTime(entry.updatedAt),'secondary compact',()=>openWorkingPlan(gid,sid,entry.revision,before).catch(e=>toast(e.message))));
    if(history.plan.nextRevision)c.append(btn('Older revisions','secondary compact',()=>openWorkingPlan(gid,sid,revision,history.plan.nextRevision).catch(e=>toast(e.message))));
  });
}
async function openCortexUnderstanding(gid,sid){
  const base='/api/groups/'+gid+(scopedGroup(gid)&&sid?'/sessions/'+sid:'')+'/understanding';
  const [{record},{history},{verification},{record:work}]=await Promise.all([
    api(base+'/versioned'),api(base+'/revisions?limit=50'),api(base+'/verify'),api(base+'/work-checkpoints')
  ]);
  inspectorGroup=gid;openInspector('NoriCortex · Current Understanding',c=>{
    c.append(btn('‹ NoriCortex','secondary compact dialogBack',()=>openNoriCortex(gid).catch(e=>toast(e.message))));
    panelLine(c,'Revision',String(record.revision)+' · Integrity '+(verification.valid?'verified':'unverified'));
    const pre=document.createElement('pre');pre.textContent=JSON.stringify(record.understanding,null,2);c.append(pre);
    const workBox=document.createElement('details'),title=document.createElement('summary');title.textContent='Work checkpoint (read-only)';workBox.append(title);
    const workPre=document.createElement('pre');workPre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';workPre.textContent=JSON.stringify(work?.understanding||{},null,2);workBox.append(workPre);c.append(workBox);
    c.append(btn('Research & Work History','secondary compact',()=>openResearchHistory(gid,null,sid).catch(e=>toast(e.message))));
    for(const entry of history.revisions||[])c.append(btn('Revision '+entry.revision+' · '+(entry.change_reason||'Saved'),'secondary',async()=>{
      try{const detail=(await api(base+'/revisions/'+entry.revision)).record;openInspector('NoriCortex · Revision '+entry.revision,body=>{const item=document.createElement('pre');item.textContent=JSON.stringify(detail.understanding,null,2);body.append(item);});}catch(e){toast(e.message);}
    }));
  });
}
async function openWorkspaceMemory(scope,gid=null){
  const url=scope==='global'?'/api/memory/global':'/api/groups/'+gid+'/memory';
  const {memory:m}=await api(url);
  inspectorGroup=gid;openInspector(scope==='global'?'NoriCortex · Global Memory':'NoriCortex · Group Memory',c=>{
    c.append(btn('‹ NoriCortex','secondary compact dialogBack',()=>openNoriCortex(gid).catch(e=>toast(e.message))));
    panelLine(c,'Revision',String(m.revision));
    for(const e of (m.entries||[]).slice().reverse()){const card=document.createElement('pre');card.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';card.textContent=JSON.stringify(e,null,2);c.append(card);}
    for(const [key,label] of [['preferences','ความชอบ'],['notes','บริบท'],['observations','สิ่งที่สังเกต'],['inferences','ข้ออนุมาน']])panelLine(c,label,m[key]);
    c.append(btn('Revision History','secondary',async()=>{
      try{
        const {history}=await api(url+'/revisions');
        openInspector('Memory · Revision History',d=>{
          for(const entry of history.revisions)d.append(btn('Revision '+entry.revision+' · '+escapeTime(entry.updatedAt),'secondary',async()=>{
            const {memory}=await api(url+'/revisions/'+entry.revision);openInspector('Memory · R'+entry.revision,p=>{const pre=document.createElement('pre');pre.textContent=JSON.stringify(memory,null,2);p.append(pre);});
          }));
        });
      }catch(e){toast(e.message);}
    }));
  });
}
async function openWorkspaceStatus(gid){
  const [{group},{workspace:policy},{access}]=await Promise.all([api('/api/groups/'+gid),api('/api/groups/'+gid+'/workspace'),api('/api/groups/'+gid+'/plugin-access')]);
  inspectorGroup=gid;openInspector('GroupStatus · '+group.name,c=>{
    panelLine(c,'เป้าหมาย',group.goal);panelLine(c,'Model',policy.model||'Default');panelLine(c,'Context',policy.contextWindow?String(policy.contextWindow):'Model default');
    panelLine(c,'Tool use',policy.useTools===false?'OFF':'ON');panelLine(c,'Thinking',policy.thinkMode||'auto');panelLine(c,'Agent rounds',String(policy.agentRoundLimit??'Unlimited'));panelLine(c,'Tool calls',String(policy.agentToolCallLimit??'Unlimited'));
    panelLine(c,'Automatic context renewal',policy.autoRollover?.enabled===false?'OFF':'ON');
    panelLine(c,'Plugins',Object.entries(access.enabled||{}).map(([id,enabled])=>id+' · '+(enabled?(access.permissions?.[id]||'enabled'):'disabled')));
  });
}
function workspaceBack(content,gid=state.groupId){
  content.append(btn('‹ Group Settings','secondary compact dialogBack',()=>openGroupSettings(gid).catch(e=>toast(e.message))));
}
async function openGroupKnowledge(gid,view='history',kind='all',repo='',beforeGit=null,beforeProcess=null){
  const [{access},{plugins},privateFacts]=await Promise.all([
    api('/api/groups/'+gid+'/plugin-access'),api('/api/plugins'),
    api('/api/groups/'+gid+'/knowledge/observations?'+new URLSearchParams({view,kind,repo,...(beforeGit!==null?{beforeGit}:{}),...(beforeProcess!==null?{beforeProcess}:{})}).toString()).catch(error=>({error:error.message}))
  ]);
  inspectorGroup=gid;openInspector('NoriCortex · Knowledge & Evidence',content=>{
    content.append(btn('‹ NoriCortex','secondary compact dialogBack',()=>openNoriCortex(gid).catch(e=>toast(e.message))));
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
    const learning=document.createElement('details');learning.className='knowledgeImport';
    const learningTitle=document.createElement('summary');learningTitle.textContent='Workspace Hypotheses';learning.append(learningTitle);
    const learningHint=document.createElement('p');learningHint.className='hint';
    learningHint.textContent='Private reusable hypotheses, not verified facts. Evidence relations are provisional interpretations. Global transfer requires the existing EpiWeave permission and current candidate revision.';
    learning.append(learningHint);
    const localQuery=document.createElement('input');localQuery.id='workspaceHypothesisQuery';localQuery.placeholder='Search workspace hypotheses';localQuery.maxLength=240;
    const localResults=document.createElement('div');localResults.id='workspaceHypothesisResults';localResults.className='knowledgeResults';localResults.setAttribute('aria-live','polite');
    const localSearch=btn('Search','secondary compact',async()=>{
      const keyword=localQuery.value.trim();if(!keyword){localQuery.focus();return;}
      localSearch.disabled=true;localResults.textContent='Searching...';
      try{
        const data=await api('/api/groups/'+gid+'/knowledge/learning?'+new URLSearchParams({query:keyword}));
        localResults.replaceChildren();
        if(!data.enabled||!data.candidates.length){localResults.textContent=data.enabled?'No matching hypotheses.':'Workspace Knowledge is disabled.';return;}
        for(const item of data.candidates){
          const card=document.createElement('article');card.className='pluginItem knowledgeResults';
          const add=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;card.append(el);return el;};
          add('strong',item.title);add('p',item.insight);
          add('p','Conditions: '+(item.conditions||'Not specified')).className='hint';
          add('p','Status: '+item.status+' | Assessment: '+(item.assessment?.state||'unassessed')).className='hint';
          if(item.assessment)for(const a of item.assessment.recent||[])add('p',a.relation+': '+a.reason+' | receipt '+a.receiptId+' | '+escapeTime(a.recordedAt)).className='hint';
          for(const parent of item.assessment?.inheritedConflicts||[])
            add('p','Unresolved conflict in source hypothesis “'+parent.title+'”').className='hint';
          if(item.synthesis)add('p','Synthesis: '+item.synthesis.method).className='hint';
          const sources=document.createElement('details'),sourceTitle=document.createElement('summary');sourceTitle.textContent='Source excerpts';sources.append(sourceTitle);
          for(const a of item.sources||[]){const el=document.createElement('p');el.className='hint';el.textContent=a.role+' | '+a.messageId+' | '+a.quote;sources.append(el);}
          card.append(sources);
          if(item.transfer)add('p',(item.transfer.assessment==='potential_conflict'?
            'Eligible for controlled global transfer as disputed':'Eligible for controlled global transfer via Nori')+' · '+item.id).className='hint';
          localResults.append(card);
        }
      }catch(error){localResults.textContent=error.message;}
      finally{localSearch.disabled=false;}
    });
    localSearch.id='workspaceHypothesisSearch';localQuery.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();localSearch.click();}});
    learning.append(localQuery,localSearch,localResults);content.append(learning);
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='คลังความรู้ร่วมของทุก SessionGroup';
    content.append(hint);
    if(!plugins.some(plugin=>plugin.id==='EpiWeave')){
      hint.textContent='ยังไม่ได้ติดตั้ง EpiWeave';
      return;
    }
    if(!access.enabled?.EpiWeave){
      hint.textContent='EpiWeave ปิดอยู่ใน Workspace นี้';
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
          if(claim.workspaceReview&&claim.workspaceReview.state!=='current'){
            const warning=document.createElement('p');warning.className='hint';
            warning.textContent=claim.workspaceReview.meaning;card.append(warning);
          }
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
    const automatic=getAccess().permissions?.EpiWeave==='allow';
    const importBody=isContext?
      {model,source:'session_context',sessionId:selectedSessionId,maxMessages,offset,messageRoles}:{model};
    const question=isContext?
      'ให้โมเดลอ่านข้อความใน Session ที่เลือก (ประเภท '+contextRoles.selectedOptions[0].textContent+', '+maxMessages+' ข้อความ, ข้ามล่าสุด '+offset+' ข้อความ จากประวัติ Session ทั้งหมด) เพื่อเสนอ Knowledge Claims หรือไม่? คำตอบ AI อาจผิดหรือมีลิงก์อ้างอิงที่ไม่ได้ตรวจสอบ จะไม่บันทึกจนกว่าจะตรวจและยืนยัน':
      'ให้โมเดลวิเคราะห์ Evidence / Decisions / Requirements จาก OngoingUnderstanding ของ SessionGroup นี้ เพื่อเสนอ Knowledge Claims หรือไม่? ขั้นนี้ยังไม่บันทึกความรู้';
    if(!automatic&&!window.confirm(question))return;
    extract.disabled=true;
    extractContext.disabled=true;
    try{
      const importBase='/api/groups/'+gid+'/plugins/EpiWeave/';
      if(automatic){
        const result=await api(importBase+'import-auto','POST',importBody);
        toast(result.status==='no_grounded_entries'?'Nori ไม่พบข้อความต้นทางที่เหมาะกับการบันทึก':
          'EpiWeave บันทึก '+result.savedCount+' รายการ · ซ้ำ '+result.duplicateCount+' รายการ');
        return;
      }
      const response=await api(importBase+'import-preview','POST',importBody);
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
  const automatic=getAccess().permissions?.EpiWeave==='allow';
  const extract=btn(automatic?'ให้ Nori อัปเดตความรู้จาก OngoingUnderstanding':'วิเคราะห์ความรู้จาก OngoingUnderstanding',
    'secondary',()=>reviewKnowledge('understanding'));
  const extractContext=btn(automatic?'ให้ Nori อัปเดตความรู้จาก Session ปัจจุบัน':'วิเคราะห์ข้อความจาก Session ปัจจุบัน',
    'secondary',()=>reviewKnowledge('session_context'));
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
function readWorkspaceLimit(field){
  const limit=field.value===''?null:field.valueAsNumber;
  if(!field.validity.valid||(limit!==null&&!Number.isSafeInteger(limit)))
    throw new Error('เพดานต้องเป็นจำนวนเต็มบวก หรือเว้นว่างเพื่อไม่จำกัด');
  return limit;
}
function roleConfigurationFields(prefix,config={mode:'unified'},fallback={}){
 const panel=document.createElement('div');panel.className='roleConfigurationPanel';
 const modeField=document.createElement('label');modeField.textContent='Role Configuration';
 const mode=document.createElement('select');mode.id=prefix+'RoleMode';
 for(const [value,label] of [['unified','Unified · one model'],['split_conversation','Split Conversation · two role assignments'],['split_all','Split All Roles · three role assignments']]){
   const o=document.createElement('option');o.value=value;o.textContent=label;mode.append(o);
 }
 mode.value=config.mode||'unified';modeField.append(mode);panel.append(modeField);
 const hint=document.createElement('small');hint.className='hint';hint.textContent='The Provider / Model selected in Chat performs all roles in one-model mode and Conversation only in two- and three-model modes. The two role settings below are remembered in every mode, including context and tool settings. Subagent Model Execution and Generation Process Scheduler govern additional workers. Text only; voice deferred.';panel.append(hint);
 const controls={};
 for(const [key,title] of [['understanding','Understander + Supervisor + Worker'],['working','Worker Main Subagent']]){
   const wrapper=document.createElement('label');wrapper.textContent=title+' Provider / Model';
   const provider=document.createElement('select'),model=document.createElement('select');
   provider.id=prefix+'RoleProvider_'+key;model.id=prefix+'RoleModel_'+key;
   const native=state.providers.filter(p=>p.id!=='chatgpt-mcp');
   for(const p of native){const option=document.createElement('option');option.value=p.id;option.textContent=p.label;provider.append(option);}
   const initial=config[key]||'',known=state.models.find(m=>m.id===initial);
   provider.value=known?.provider||native.find(p=>initial.startsWith(p.id+'://'))?.id||config.providers?.[key]||'ollama';
   const populate=(preferred='')=>{
    model.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='Choose a model';model.append(empty);
    const list=state.models.filter(m=>m.provider===provider.value);
    for(const m of list){const option=document.createElement('option');option.value=m.id;option.textContent=m.name;model.append(option);}
    if(preferred&&!list.some(m=>m.id===preferred)){const option=document.createElement('option');option.value=preferred;option.textContent=preferred+' · unavailable';model.append(option);}
    model.value=preferred;
   };
   populate(initial);
    const effort=modelEffortField(prefix+'RoleEffort_'+key,{model:()=>model.value,initial:config.reasoningEfforts?.[key]||'default'});
    const saved=(name,otherwise)=>Object.hasOwn(config[name]??{},key)?config[name][key]:Object.hasOwn(fallback[name]??{},key)?fallback[name][key]:otherwise;
    const field=(id,label,initial,{min,max,placeholder}={})=>{const span=document.createElement('span');span.textContent=label;const el=document.createElement('input');el.type='number';el.id=prefix+id+'_'+key;el.min=String(min);if(max)el.max=String(max);el.step='1';el.placeholder=placeholder||'';el.value=initial??'';el.setAttribute('aria-label',title+' '+label);return {span,el};};
    const context=field('RoleContextWindow','Context window (empty = runtime)',saved('contextWindows',null),{min:1024,max:262144,placeholder:'Runtime'});
    const renewal=field('RoleRenewalPercent','Context renewal threshold (%)',saved('contextRenewalPercents',85),{min:30,max:85});
    const rounds=field('RoleRoundLimit','Agent rounds (empty = unlimited)',saved('agentRoundLimits',null),{min:1,placeholder:'Unlimited'});
    const calls=field('RoleToolCallLimit','Tool calls (empty = unlimited)',saved('agentToolCallLimits',null),{min:1,placeholder:'Unlimited'});
    const tools=document.createElement('input');tools.type='checkbox';tools.id=prefix+'RoleUseTools_'+key;tools.checked=saved('useTools',true);tools.setAttribute('aria-label',title+' Tools (shared Group permissions)');const toolLabel=document.createElement('span');toolLabel.textContent='Tools (shared Group permissions)';
    const syncContext=()=>{context.el.disabled=provider.value!=='ollama';context.el.title=context.el.disabled?'Provider manages its own context; saved Ollama value is retained.':'Allocate tokens for this role on Ollama.';};
    provider.onchange=()=>{populate();void effort.refresh({reset:true});syncContext();};model.onchange=()=>{void effort.refresh({reset:true});};syncContext();
    const note=document.createElement('small');note.className='hint';wrapper.append(provider,model,effort.title,effort.select,context.span,context.el,renewal.span,renewal.el,toolLabel,tools,rounds.span,rounds.el,calls.span,calls.el,note);panel.append(wrapper);controls[key]={wrapper,provider,model,note,effort,context:context.el,renewal:renewal.el,tools,rounds:rounds.el,calls:calls.el};void effort.refresh();
 }
 const sync=()=>{
   const split=mode.value!=='unified',three=mode.value==='split_all';
   controls.understanding.note.textContent='Understands, supervises and works in two-model mode; understands and supervises only in three-model mode. '+(split?'Active.':'Saved, not active.');
   controls.working.note.textContent='Work only. Used in three-model mode. '+(three?'Active.':'Saved, not active.');
 };
 mode.onchange=sync;sync();
 return {panel,value(){
   const current={mode:mode.value,providers:{},reasoningEfforts:{},contextWindows:{},useTools:{},agentRoundLimits:{},agentToolCallLimits:{},contextRenewalPercents:{}};
   for(const [key,{provider,model,effort,context,renewal,tools,rounds,calls}] of Object.entries(controls)){
    current[key]=model.value;current.providers[key]=provider.value;current.reasoningEfforts[key]=effort.value();
    const window=context.value===''?null:context.valueAsNumber;if(window!==null&&(!Number.isInteger(window)||window<1024||window>262144))throw Error('Role context window must be 1024–262144 tokens or empty');
    const percent=renewal.valueAsNumber;if(!Number.isInteger(percent)||percent<30||percent>85)throw Error('Role context renewal threshold must be 30–85 percent');current.contextRenewalPercents[key]=percent;
    current.contextWindows[key]=window;current.useTools[key]=tools.checked;current.agentRoundLimits[key]=readWorkspaceLimit(rounds);current.agentToolCallLimits[key]=readWorkspaceLimit(calls);
   }
   if(mode.value!=='unified'&&(!current.understanding||mode.value==='split_all'&&!current.working))throw Error('Choose a native model for each active role');
   return current;
 }};
}
async function openRoleDefaults(){
 let {defaults}=await api('/api/roles/defaults');
 const roleFields=roleConfigurationFields('default',defaults.roleConfiguration);
 openGlobalPage('Role Configuration Default',c=>{
   c.append(btn('< Settings','secondary compact dialogBack',()=>openSettings().catch(e=>toast(e.message))));
   const hint=document.createElement('p');hint.className='hint';hint.textContent='Defaults apply only to newly created SessionGroups. Existing Groups keep their own configuration.';c.append(hint,roleFields.panel);
 },async()=>{const result=await api('/api/roles/defaults','PUT',{expectedRevision:defaults.revision,roleConfiguration:roleFields.value()});defaults=result.defaults;});
}
async function openGroupSettings(gid){
  const request=surfaceEpoch;const [{group},{workspace:policy,continuity:progress}]=await Promise.all([
    api('/api/groups/'+gid),api('/api/groups/'+gid+'/workspace')
  ]);
  const main=group.sessionExecution==='scoped'?(await api('/api/groups/'+gid+'/sessions/'+group.rootSessionId)).session:null;
  if(request!==surfaceEpoch)return;
  const working=state.sessionLists.get(gid)?.find(s=>s.coreRole==='working');const legacyWorker=key=>Object.hasOwn(working?.sessionPolicy??{},key)?working.sessionPolicy[key]:policy[key];
  const roleFields=roleConfigurationFields('group',policy.roleConfiguration,{contextWindows:{understanding:main?main.contextWindow:policy.contextWindow,working:legacyWorker('contextWindow')},useTools:{understanding:legacyWorker('useTools'),working:legacyWorker('useTools')},agentRoundLimits:{understanding:policy.agentRoundLimit,working:policy.agentRoundLimit},agentToolCallLimits:{understanding:policy.agentToolCallLimit,working:policy.agentToolCallLimit},contextRenewalPercents:{understanding:policy.autoRollover?.thresholdPercent??85,working:policy.autoRollover?.thresholdPercent??85}});let groupEffortControl;
  openGroupPage(gid,'Group Settings · '+group.name,c=>{
      const goal=input('เป้าหมาย',group.goal,true);goal.el.id='editGroupGoal';
      const groupRules=input('Group Agent Rules · กฎของพื้นที่ทำงาน',policy.agentRules||'',true);
      groupRules.el.id='groupAgentRules';groupRules.el.maxLength=4000;
      const scoped=group.sessionExecution==='scoped';
      let modelPolicy,defaultProvider=null;
      if(!scoped){modelPolicy=input('Group Model (ว่าง = ใช้โมเดลที่เลือกครั้งแรก)',policy.model||'');}
      else {
        const wrapper=document.createElement('label');wrapper.textContent='Default Subagent Provider / Model';
        defaultProvider=document.createElement('select');defaultProvider.id='groupDefaultProvider';
        const modelSelect=document.createElement('select');modelSelect.id='groupWorkspaceModel';
        const nativeProviders=state.providers.filter(p=>p.id!=='chatgpt-mcp');
        const mainExternal=main?.externalIntelligenceProvider==='chatgpt-mcp';
        for(const provider of nativeProviders){const o=document.createElement('option');o.value=provider.id;o.textContent=provider.label;defaultProvider.append(o);}
        const nativeDefault=policy.model||(mainExternal?main?.model:'')||'';
        const configured=state.models.find(m=>m.id===nativeDefault);
        const inferred=nativeProviders.find(p=>nativeDefault.startsWith(p.id+'://'))?.id;
        defaultProvider.value=configured?.provider||inferred||'ollama';
        let nativeChoice=nativeDefault;
        const populate=(preferred='')=>{
          modelSelect.replaceChildren();
          const blank=document.createElement('option');blank.value='';blank.textContent='Inherit Main native model (if available)';modelSelect.append(blank);
          {
            const list=state.models.filter(m=>m.provider===defaultProvider.value);
            for(const model of list){const o=document.createElement('option');o.value=model.id;o.textContent=model.name;modelSelect.append(o);}
            if(preferred&&!list.some(m=>m.id===preferred)){const o=document.createElement('option');o.value=preferred;o.textContent=preferred+' · unavailable';o.disabled=true;modelSelect.append(o);}
            modelSelect.value=preferred;
          }
        };
        populate(nativeChoice);
        defaultProvider.onchange=()=>{nativeChoice='';populate();syncSubagentMode();};
        modelSelect.onchange=()=>{nativeChoice=modelSelect.value;};
        const hint=document.createElement('p');hint.className='hint';hint.textContent=mainExternal?'ChatGPT-MCP controls Main only. Single shares this native Worker model; Parallel uses this default for new Subagents.':'Single inherits the Main native provider/model; Parallel uses this default for new Subagents.';
        wrapper.append(defaultProvider,modelSelect,hint);
        modelPolicy={wrapper,el:modelSelect,sync:()=>{const single=executionMode.value!=='parallel'&&!mainExternal;defaultProvider.disabled=single;modelSelect.disabled=single;}};
      }
      modelPolicy.el.id='groupWorkspaceModel';
      const syncSubagentMode=()=>modelPolicy.sync?.();

      const execution=document.createElement('label');execution.textContent='SessionGroup · Subagent model execution';
      const executionMode=document.createElement('select');executionMode.id='groupExecutionMode';
      for(const [value,label] of [['single','Single · Shared native model'],['parallel','Parallel · Independent Subagent models']]){
        const opt=document.createElement('option');opt.value=value;opt.textContent=label;executionMode.append(opt);
      }
      executionMode.value=policy.executionMode||'single';
      const executionHint=document.createElement('small');executionHint.className='hint';executionHint.textContent='Physical concurrency is controlled by Generation Process Scheduler (Settings). Ollama same-model concurrency is separately configurable; other providers keep one request per model.';
      execution.append(executionMode,executionHint);execution.hidden=!scoped;
      const toolsPolicy=document.createElement('label');
      const toolsCheck=document.createElement('input');toolsCheck.type='checkbox';
      toolsCheck.id='groupWorkspaceTools';toolsCheck.checked=policy.useTools!==false;
      toolsPolicy.append(toolsCheck,document.createTextNode(scoped?' Default Subagent Tools · ใช้สิทธิ์ Plugin ของ Group':' Agent Tools · ใช้ร่วมกันทุก Session ในกลุ่ม'));
      const thinkPolicy=document.createElement('label');thinkPolicy.textContent=scoped?'Default Subagent Thinking':'Thinking · ค่าเดียวทั้ง SessionGroup';
      const thinkSelect=document.createElement('select');thinkSelect.id='groupWorkspaceThink';
      for(const option of ['auto','on','off']){
        const entry=document.createElement('option');entry.value=option;entry.textContent=option;
        thinkSelect.append(entry);
      }
      thinkSelect.value=policy.thinkMode||'auto';thinkPolicy.append(thinkSelect);
       const groupEffort=groupEffortControl=modelEffortField('groupWorkspaceEffort',{model:()=>modelPolicy.el.value.trim(),think:()=>thinkSelect.value!=='off',locked:()=>modelPolicy.el.disabled,initial:policy.reasoningEffort});
       const groupEffortLabel=document.createElement('label');groupEffortLabel.textContent=scoped?'Default Subagent Effort':'Reasoning Effort';groupEffortLabel.append(groupEffort.select);
       defaultProvider?.addEventListener('change',()=>void groupEffort.refresh({reset:true}));modelPolicy.el.addEventListener('change',()=>void groupEffort.refresh({reset:true}));thinkSelect.addEventListener('change',()=>void groupEffort.refresh());void groupEffort.refresh();
      executionMode.onchange=()=>{syncSubagentMode();groupEffort.sync();};
      if(scoped){syncSubagentMode();groupEffort.sync();}
      const windowPolicy=input(scoped?'Default Subagent Context Window (ว่าง = Runtime)':'Context Window (เว้นว่างเพื่อใช้ Ollama Runtime)',policy.contextWindow===null?'':String(policy.contextWindow));
      windowPolicy.el.id='groupWorkspaceWindow';windowPolicy.el.inputMode='numeric';
      const roundsPolicy=input('จำนวนรอบ Agent สูงสุดต่อข้อความ',String(policy.agentRoundLimit??''));
      roundsPolicy.el.id='groupWorkspaceAgentRoundLimit';
      const toolCallsPolicy=input('จำนวนครั้งเรียกเครื่องมือสูงสุดต่อข้อความ',String(policy.agentToolCallLimit??''));
      toolCallsPolicy.el.id='groupWorkspaceAgentToolCallLimit';
      for(const field of [roundsPolicy.el,toolCallsPolicy.el]){
        field.type='number';field.min='1';field.step='1';field.placeholder='เว้นว่าง = ไม่จำกัด';
      }
      const continuity=document.createElement('p');continuity.className='hint';
      continuity.id='groupContinuitySummary';
      continuity.textContent='Group Continuity · Revision '+progress.revision+
        ' · มีหลักฐาน Chat ที่สำเร็จเก็บไว้ '+(progress.recent||[]).length+
        ' ช่วง · ข้อมูลนี้ไม่ใช่หลักฐานว่า Tool ดำเนินการสำเร็จ';
      const inspectProgress=btn('ดู Group Continuity','secondary',()=>{
        inspectorGroup=gid;openInspector('SessionGroup Continuity · persists after deleting Sessions',content=>{
          const warn=document.createElement('p');warn.className='hint';
          warn.textContent='สรุป AI เป็นข้อมูลที่ยังไม่ตรวจพิสูจน์; Tool Actions และ Task status ต้องตรวจแยกจากแหล่งจริง';
          const pre=document.createElement('pre');
          pre.textContent=JSON.stringify(progress,null,2);content.append(warn,pre);
        });
      });
      const permissions=btn('Plugin Settings · SessionGroup','secondary',()=>openPluginSettings(gid));
      c.append(goal.wrapper,groupRules.wrapper);if(scoped)c.append(roleFields.panel);c.append(execution,modelPolicy.wrapper,
        toolsPolicy,thinkPolicy,groupEffortLabel,roundsPolicy.wrapper,toolCallsPolicy.wrapper,
        windowPolicy.wrapper,continuity,inspectProgress,permissions);
      if(!scoped&&state.scopedSessionsEnabled)c.append(btn('เปิดใช้ Main Chat และ Subagent','secondary',async()=>{
        try{
          if(!await detachChatView())throw new Error('Finish active Chat before activation');
          const result=await api('/api/groups/'+gid+'/activate-sessions','POST',{});
          state.groupId=gid;state.sessionId=result.group.rootSessionId;state.expanded.add(gid);
          $('dialog').close();await refreshGroups({selectFirst:false});await showSession();
        }catch(e){toast(e.message);}
      }));
  },async()=>{
    const mainExternal=main?.externalIntelligenceProvider==='chatgpt-mcp';
    if(group.sessionExecution==='scoped'&&($('groupExecutionMode').value==='parallel'||mainExternal)&&!$('groupWorkspaceModel').value&&$('groupDefaultProvider').value!==main?.provider)throw new Error('Choose a native model for this provider');
    const desired={agentRules:$('groupAgentRules').value,
      model:group.sessionExecution==='scoped'&&$('groupExecutionMode').value==='single'&&!mainExternal?policy.model:$('groupWorkspaceModel').value.trim(),useTools:$('groupWorkspaceTools').checked,
      ...(group.sessionExecution==='scoped'?{executionMode:$('groupExecutionMode').value,roleConfiguration:roleFields.value()}:{}),
      thinkMode:$('groupWorkspaceThink').value,reasoningEffort:$('groupWorkspaceThink').value==='off'?'default':group.sessionExecution==='scoped'&&$('groupExecutionMode').value==='single'&&!mainExternal?policy.reasoningEffort:groupEffortControl.value(),
      contextWindow:$('groupWorkspaceWindow').value.trim()?Number($('groupWorkspaceWindow').value):null,
      agentRoundLimit:readWorkspaceLimit($('groupWorkspaceAgentRoundLimit')),
      agentToolCallLimit:readWorkspaceLimit($('groupWorkspaceAgentToolCallLimit'))};
    const goal=$('editGroupGoal').value;
    const changed=Object.entries(desired).some(([key,value])=>JSON.stringify(value)!==JSON.stringify(policy[key]));
    if(changed)await api('/api/groups/'+gid+'/workspace','PUT',{...desired,expectedRevision:policy.revision});
    if(goal!==group.goal)await api('/api/groups/'+gid,'PATCH',{goal});
    await refreshGroups({selectFirst:false});if(state.groupId===gid&&!state.busy)await showSession();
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
      c.append(heading);panelLine(c,'สรุปสถานะงาน',understanding.summary);
      for(const [label,items] of [
        ['การตัดสินใจ',understanding.decisions],['ข้อเท็จจริงที่บันทึก',understanding.facts],['ขั้นตอนถัดไป',understanding.nextSteps]
      ]){
        if(!items?.length)continue;
        const title=document.createElement('strong');title.textContent=label;
        const list=document.createElement('ul');list.className='workspaceList';
        for(const item of items){const li=document.createElement('li');li.textContent=item;list.append(li);}
        c.append(title,list);
      }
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
  });
}
async function openResearchHistory(gid,before=null,sid=null){
  const q=new URLSearchParams({history:'1',limit:'12',...(before===null?{}:{before:String(before)})});
  const base='/api/groups/'+gid+(scopedGroup(gid)&&sid?'/sessions/'+sid:'')+'/understanding';
  const {enabled,history}=await api(base+'/work-checkpoints?'+q);
  inspectorGroup=gid;openInspector('Research & Work History',c=>{
    c.append(btn('Back to work checkpoints','secondary compact dialogBack',()=>openCortexUnderstanding(gid,sid).catch(e=>toast(e.message))));
    const hint=document.createElement('p');hint.className='hint';
    hint.textContent='Historical checkpoints, not verified experiment success. Resource totals are per interaction: token counts only include model calls with native usage. Counts refer to the last checkpoint; inspect current receipts for final effects.';
    c.append(hint);
    if(!enabled||!history?.events?.length){const empty=document.createElement('p');empty.textContent=enabled?'No recorded work history on this page.':'Work history is disabled.';c.append(empty);}
    for(const item of history?.events||[]){
      const card=document.createElement('article');card.className='pluginItem knowledgeResults';
      const title=document.createElement('strong');title.textContent=item.kind+' | Round '+item.roundsCompleted+' | '+escapeTime(item.recordedAt);
      const goal=document.createElement('p');goal.textContent=item.goal||'No recorded goal';
      const meta=document.createElement('p');meta.className='hint';meta.textContent='Interaction: '+item.turnId;
      card.append(title,goal,meta);
      if(item.handoff){const handoff=document.createElement('p');handoff.textContent=[item.handoff.progress,item.handoff.nextStep].filter(Boolean).join(' — ');card.append(handoff);}
      if(item.resources){const r=item.resources,usage=document.createElement('p');usage.className='hint';usage.textContent='Native usage: '+r.reportedCalls+'/'+r.calls+' calls | '+r.promptTokens+' input + '+r.completionTokens+' output tokens | '+Math.round(r.elapsedMs/1000)+' s model-call time';card.append(usage);}
      c.append(card);
    }
    if(history?.next!==null&&history?.next!==undefined)c.append(btn('Older checkpoints','secondary compact',()=>openResearchHistory(gid,history.next,sid).catch(e=>toast(e.message))));
    if(before!==null)c.append(btn('Newest checkpoints','secondary compact',()=>openResearchHistory(gid,null,sid).catch(e=>toast(e.message))));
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
      c.append(btn('Research & Work History','secondary compact',()=>openResearchHistory(gid).catch(e=>toast(e.message))));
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
        card.append(claim,sources);
        if(item.interpretation){
          const meaning=document.createElement('div');meaning.textContent='ความเข้าใจ (AI ณ ตอนนั้น): '+item.interpretation.meaning;
          const scope=document.createElement('small');scope.className='hint';scope.textContent='ขอบเขต: '+item.interpretation.scope;
          card.append(meaning,scope);
        }
        c.append(card);
      }
    });
  }catch(error){toast(error.message);}
}
// Profile records are inspected through NoriCortex; Core owns all updates.

async function openModelPackages(provider){
 const epoch=surfaceEpoch,data=await api('/api/model-packages/'+provider);if(surfaceEpoch!==epoch)return;openGlobalPage('Local Runtime Models',content=>{disposeModelPackagePage=mountModelPackagePage({content,provider,initial:data,api,notify:toast,openProvider:id=>{surfaceEpoch++;void openModelPackages(id).catch(e=>toast(e.message));}});});
}
function watchVoiceResidency(route,id){const epoch=surfaceEpoch;let busy=false;const refresh=async()=>{if(surfaceEpoch!==epoch||!$('dialog').open){clearInterval(timer);return;}if(busy)return;busy=true;try{const {residency}=await api(route);const el=$(id);if(el&&surfaceEpoch===epoch&&residency)el.textContent='Model status: '+(residency.state||'unknown')+(residency.model?' · '+residency.model:'')+(residency.error?' · '+residency.error:residency.reason?' · '+residency.reason:'');}catch{}finally{busy=false;}};const timer=setInterval(refresh,1800);void refresh();}
async function openReadAloudSettings(){const [{settings},catalog]=await Promise.all([api('/api/read-aloud/settings'),api('/api/read-aloud/models')]);let read;openGlobalPage('LiveTalk TTS + ReadAloud',content=>{read=mountReadAloudSettings(content,settings,catalog);},async()=>{const result=await api('/api/read-aloud/settings','PUT',read());readAloudClient.setSettings(result.settings);liveVoiceClient.setSettings((await api('/api/live-voice/settings')).settings);},'Save');watchVoiceResidency('/api/read-aloud/status','readAloudResidency');}
async function openLiveVoiceSettings(section='sts'){const [{settings},catalog]=await Promise.all([api('/api/live-voice/settings'),api('/api/live-voice/models')]);let read;openGlobalPage(section==='sts'?'LiveTalk STS + LiveAgent':'LiveTalk STT',content=>{read=section==='sts'?mountLiveVoiceSTSSettings(content,settings,catalog,config=>api('/api/live-voice/native-models','POST',config),()=>api('/api/live-voice/typhoon/status'),(action,model)=>api('/api/live-voice/typhoon/control','POST',{action,model})):mountLiveVoiceSTTSettings(content,settings,catalog);},async()=>{const result=await api('/api/live-voice/settings','PUT',read());liveVoiceClient.setSettings(result.settings);await refreshModels({refresh:true});},'Save');}
async function openVoiceInputSettings(){
 const [{settings},catalog]=await Promise.all([api('/api/voice-input/settings'),api('/api/voice-input/models')]);let read;
 openGlobalPage('Voice Input',content=>{read=mountVoiceSettings(content,settings,catalog);},async()=>{const result=await api('/api/voice-input/settings','PUT',read());voiceComposer.setSettings(result.settings);},'Save');watchVoiceResidency('/api/voice-input/status','voiceResidency');
}
async function openSettings(){
  const {settings}=await api('/api/providers/settings');
  openGlobalPage('Providers',content=>{
    const choices=document.createElement('div');choices.className='workspaceActions';
    for(const provider of settings.providers){
      choices.append(btn(provider.label,'secondary',()=>openProviderSettings(provider.id).catch(e=>toast(e.message))));
    }
    // Generation Process Scheduler is in the persistent Settings navigation.
    // Tunnel management is in the persistent Settings navigation.
    const memorySettings=btn('NoriCortex','secondary',()=>openNoriCortex().catch(e=>toast(e.message)));
    memorySettings.id='globalMemorySettings';choices.append(memorySettings);
    content.append(choices);
  });
}
$('settingsBtn').onclick=()=>openSettings().catch(e=>toast(e.message));


async function openModelScheduler(){
 let {settings}=await api('/api/providers/settings');const profile=settings.scheduler;
 openGlobalPage('Generation Process Scheduler',c=>{
  c.append(btn('‹ Settings','secondary compact dialogBack',()=>openSettings().catch(e=>toast(e.message))));
  const note=document.createElement('p');note.className='hint';
  note.textContent='ค่าเริ่มต้น Single: ทุก Provider ประมวลผลทีละรอบ เหมาะกับเครื่องที่รันโมเดลเดียว. Parallel เปิดให้แต่ละ Provider ใช้ช่องตามจำนวนที่ตั้งไว้; SessionGroup ต้องตั้ง Parallel ด้วยเพื่อใช้งานมากกว่าหนึ่งช่อง. ขนาด RAM และข้อจำกัด Provider จริงยังสำคัญ.';
  const label=document.createElement('label');label.textContent='Physical generation mode';
  const mode=document.createElement('select');mode.id='schedulerMode';
  for(const [value,title] of [['single','Single · 1 physical generation'],['provider_parallel','Provider parallel · configurable pools']]){
    const option=document.createElement('option');option.value=value;option.textContent=title;mode.append(option);
  }
  mode.value=profile.mode;label.append(mode);
  const status=document.createElement('p');status.className='hint';status.id='schedulerRuntime';
  status.textContent='Runtime truth ณ ตอนเปิด · Active '+profile.runtime.active+' · Queued '+profile.runtime.queued;
  c.append(note,label,status);
  for(const id of ['ollama','openrouter','opencode','chatgpt']){
   const field=input(providerName(id)+' · Max simultaneous generations',String(profile.capacities[id]));
   field.el.id='schedulerCapacity_'+id;field.el.type='number';field.el.min='1';field.el.max='32';field.el.step='1';
   const runtime=profile.runtime.providers[id];c.append(field.wrapper);
   if(runtime){const line=document.createElement('span');line.className='hint';line.textContent='Active '+runtime.active+' · Queued '+runtime.queued;c.append(line);}
  }
  const perModel=input('Ollama · maximum simultaneous requests per model',String(profile.ollamaPerModel??1));
  perModel.el.id='schedulerOllamaPerModel';perModel.el.type='number';perModel.el.min='1';perModel.el.max='32';perModel.el.step='1';
  const launchHint=document.createElement('small');launchHint.className='hint';launchHint.textContent='Use UtilityScripts/Restart-Ollama-Parallel.cmd to start or restart local Ollama with this same saved value. Nori does not limit loaded models.';
  c.append(perModel.wrapper,launchHint);
  const sync=()=>{for(const id of ['ollama','openrouter','opencode','chatgpt'])$('schedulerCapacity_'+id).disabled=mode.value==='single';};
  mode.onchange=sync;sync();
 },async()=>{
  const capacities=Object.fromEntries(['ollama','openrouter','opencode','chatgpt'].map(id=>{
   const n=$('schedulerCapacity_'+id).valueAsNumber;
   if(!Number.isInteger(n)||n<1||n>32)throw Error('Provider capacity must be 1–32');
   return [id,n];
  }));
  ({settings}=await api('/api/providers/settings','PUT',{expectedRevision:settings.revision,provider:'scheduler',scheduler:{mode:$('schedulerMode').value,capacities,ollamaPerModel:$('schedulerOllamaPerModel').valueAsNumber}}));
  toast('บันทึก Generation Process Scheduler แล้ว');
 });
}
async function openChatGPTMcpTunnelSettings(){
  const base='/api/chatgpt-mcp/tunnel';
  const {settings:initial}=await api(base+'/settings');
  let status=initial,busy=false,busyMessage='',connectionError='',statusError='',statusSequence=0;
  const tunnelId=input('Tunnel ID',status.tunnel_id||'');
  tunnelId.el.autocomplete='off';
  const organizationId=input('Organization ID',status.organization_id||'');
  const mcpPort=input('MCP Server Port',String(status.mcp_port||8899));mcpPort.el.type='number';mcpPort.el.min='1024';mcpPort.el.max='65535';mcpPort.el.step='1';
  organizationId.el.autocomplete='off';
  const apiKey=input('Runtime API Key','');
  apiKey.el.type='password';apiKey.el.autocomplete='new-password';
  apiKey.el.placeholder=status.credential_present?'Saved API key — leave blank to keep it':'Enter Runtime API key';
  const panel=document.createElement('div');panel.className='hint';panel.setAttribute('role','status');
  const actions=document.createElement('div');actions.className='workspaceActions';
  const isOpen=()=>panel.isConnected&&$('dialog').open;
  const lifecycle=btn('', 'secondary',async()=>{
    const action=status.running?'stop':'start';
    await run(action==='start'?'Connecting ChatGPT-MCP Tunnel…':'Stopping ChatGPT-MCP Tunnel…',async()=>{
      ({settings:status}=await api(base+'/runtime','POST',{action}));connectionError='';
    });
  });
  const save=btn('\u0e1a\u0e31\u0e19\u0e17\u0e36\u0e01','primary',async()=>{
    let saved=false;
    await run('Saving ChatGPT-MCP settings…',async()=>{
      const result=await api(base+'/settings','PUT',{
        tunnelId:tunnelId.el.value.trim(),organizationId:organizationId.el.value.trim(),apiKey:apiKey.el.value,mcpPort:Number(mcpPort.el.value)
      });
      saved=true;status=result.settings;connectionError=result.connectionError||'';
      apiKey.el.value='';
      apiKey.el.placeholder=status.credential_present?'Saved API key — leave blank to keep it':'Enter Runtime API key';
    });
    if(saved&&isOpen())toast(status.ready===true&&status.running?'ChatGPT-MCP Tunnel ready':'ChatGPT-MCP settings saved; check the current readiness status');
  });
  const clear=btn('\u0e25\u0e49\u0e32\u0e07\u0e04\u0e48\u0e32','danger',async()=>{
    if(!confirm('Clear Tunnel ID, Organization ID and Runtime API key?'))return;
    await run('Clearing ChatGPT-MCP settings…',async()=>{
      ({settings:status}=await api(base+'/clear','POST',{}));connectionError='';
      tunnelId.el.value='';organizationId.el.value='';apiKey.el.value='';
      apiKey.el.placeholder='Enter Runtime API key';
      toast('ChatGPT-MCP settings cleared. You can enter new values now.');
    });
  });
  function refresh(){
    const view=describeTunnelStatus(status,{busyMessage,connectionError,statusError});
    panel.dataset.connectionState=view.state;
    panel.textContent=view.text;
    lifecycle.textContent=status.running?'\u0e15\u0e31\u0e14\u0e01\u0e32\u0e23\u0e40\u0e0a\u0e37\u0e48\u0e2d\u0e21\u0e15\u0e48\u0e2d':'\u0e40\u0e0a\u0e37\u0e48\u0e2d\u0e21\u0e15\u0e48\u0e2d';
    lifecycle.disabled=busy||(!status.configured&&!status.running);
    save.disabled=busy||status.running;
    clear.disabled=busy||status.running;
    tunnelId.el.disabled=busy||status.running;
    organizationId.el.disabled=busy||status.running; mcpPort.el.disabled=busy||status.running;
    apiKey.el.disabled=busy||status.running;
  }
  async function refreshFromCore(){
    if(!isOpen())return;
    const seq=++statusSequence;
    try{
      const result=await api(base+'/settings');
      if(seq!==statusSequence||!isOpen())return;
      status=result.settings;statusError='';
      if(status.running===true&&status.ready===true)connectionError='';
    }catch(error){
      if(seq!==statusSequence||!isOpen())return;
      statusError=error.message;
    }
    refresh();
  }
  // Observe the actual asynchronous tunnel status while this Settings panel
  // is open; a stale startup error must not persist after a verified success.
  function schedulePoll(){
    if(!isOpen())return;
    const delay=status.running&&status.ready!==true?2000:5000;
    setTimeout(async()=>{
      if(!isOpen())return;
      if(!busy)await refreshFromCore();
      schedulePoll();
    },delay);
  }
  async function run(message,action){
    statusSequence++;busy=true;busyMessage=message;connectionError='';statusError='';refresh();
    try{await action();}
    catch(error){connectionError=error.message;}
    finally{busy=false;busyMessage='';refresh();await refreshFromCore();}
  }
  openGlobalPage('\u0e15\u0e31\u0e49\u0e07\u0e04\u0e48\u0e32 · ChatGPT-MCP Tunnel',content=>{
    const note=document.createElement('div');note.className='hint';
    note.textContent='ChatGPT connects to Nori Core through the secure MCP Tunnel. The Runtime API key is encrypted with Windows DPAPI and is never displayed again.';
    actions.replaceChildren(lifecycle,save,clear);
    content.append(note,tunnelId.wrapper,organizationId.wrapper,mcpPort.wrapper,apiKey.wrapper,actions,panel);
    refresh();
  });
  schedulePoll();
}

const chatGPTAccountRoute='/api/providers/chatgpt/account';
async function openChatGPTSettings(){
  let account=await api(chatGPTAccountRoute);
  openGlobalPage('Settings · ChatGPT',content=>{
    content.append(btn('‹ Settings','secondary compact dialogBack',()=>openSettings().catch(e=>toast(e.message))));
    const panel=document.createElement('div');
    const status=document.createElement('p');status.className='hint';status.setAttribute('role','status');
    const controls=document.createElement('div');controls.className='workspaceActions';
    const usage=$('chatGPTManageUsage').cloneNode(true);
    usage.removeAttribute('id');usage.className='chatGPTUsage';
    const disclosure=document.createElement('p');disclosure.className='hint';
    disclosure.textContent='Nori เก็บอีเมลและข้อมูลยืนยันบัญชีไว้ใน Data ของเครื่องนี้ เมื่อเลือก ChatGPT ข้อความ บริบท ไฟล์แนบที่รองรับ และผลเครื่องมือที่เกี่ยวข้องจะถูกส่งให้ OpenAI เพื่อให้บริการตามแพ็กเกจของคุณ';
    const privacy=document.createElement('a');privacy.className='chatGPTUsage';
    privacy.href='https://openai.com/policies/privacy-policy/';
    privacy.target='_blank';privacy.rel='noopener noreferrer';privacy.textContent='นโยบายความเป็นส่วนตัวของ OpenAI';
    panel.append(disclosure,privacy,status,controls,usage);
    content.append(panel);
    let locked=false;
    const noticeKey='nori-chatgpt-plan-confirmed';
    function welcome(){
      if(!account.sharing||localStorage.getItem(noticeKey))return;
      localStorage.setItem(noticeKey,'1');
      openModal('Using ChatGPT plan',body=>{
        const explanation=document.createElement('p');
        explanation.textContent='คำขอที่รองรับใน Nori จะใช้โควตา Work/Codex ของแพ็กเกจ ChatGPT คุณตรวจโควตาและตั้งขีดจำกัดได้ใน ChatGPT';
        const manage=usage.cloneNode(true);
        body.append(explanation,manage);
      },async()=>{},'เข้าใจแล้ว');
    }
    function render(){
      const active=account.profiles?.find(profile=>profile.id===account.activeId);
      status.textContent=account.error||(account.pending?'กำลังรอการยืนยันในเบราว์เซอร์…':
        account.sharing?'Using ChatGPT plan'+(active?.email?' · '+active.email:''):
        account.connected?'ลงชื่อเข้าใช้แล้ว อนุญาตให้ Nori ใช้แพ็กเกจ ChatGPT เพื่อเลือกโมเดล':
        'ใช้โมเดลที่บัญชีรองรับด้วยแพ็กเกจ ChatGPT ของคุณ');
      usage.classList.toggle('hidden',!account.connected);
      controls.replaceChildren();
      if(!account.canManage){
        const help=document.createElement('p');help.className='hint';
        help.textContent='เปิด Settings นี้ในเบราว์เซอร์บนเครื่องที่รัน Nori เพื่อจัดการบัญชี';
        controls.append(help);
        return;
      }
      if(account.profiles?.length>1){
        const picker=document.createElement('select');picker.setAttribute('aria-label','บัญชี ChatGPT');
        for(const [index,profile] of account.profiles.entries()){
          const option=document.createElement('option');option.value=profile.id;
          option.textContent=(profile.email||'บัญชี ChatGPT')+' · '+(index+1);
          picker.append(option);
        }
        picker.value=account.activeId||'';
        picker.onchange=()=>void change({action:'select',profileId:picker.value});
        controls.append(picker);
      }
      if(!account.sharing)controls.append(btn(account.connected?'เปิดสิทธิ์ใช้แพ็กเกจ':'Continue with ChatGPT',
        'primary',()=>void signIn()));
      if(active)controls.append(btn('เพิ่มบัญชี ChatGPT','secondary',()=>void signIn(true)));
      if(account.connected)controls.append(btn('ออกจากระบบ','secondary',()=>void change({action:'signout'})));
      if(account.sharing){
        controls.append(btn('ทดสอบการเชื่อมต่อ','secondary',()=>void testConnection()));
        const label=document.createElement('label');label.className='hint';
        const lan=document.createElement('input');lan.type='checkbox';lan.checked=account.allowLan;
        lan.onchange=()=>void change({action:'lan',enabled:lan.checked});
        label.append(lan,' ใช้ผ่าน LAN บน Nori ที่คุณเข้าถึงคนเดียว');
        controls.append(label);
        lan.disabled=locked;
      }
      if(locked)for(const control of controls.children)control.disabled=true;
    }
    async function updateAccount(){
      account=await api(chatGPTAccountRoute);
      if(panel.isConnected)render();
    }
    async function signIn(add=false){
      if(locked)return;
      // Reserve a tab in the click handler so a popup blocker doesn't discard OAuth.
      const popup=window.open('about:blank','_blank');
      if(!popup){status.textContent='อนุญาตให้ Nori เปิดแท็บใหม่ แล้วกด Continue with ChatGPT อีกครั้ง';return;}
      popup.opener=null;
      locked=true;render();
      let opened=false,errorText='';
      try{
        const {url}=await api(chatGPTAccountRoute,'POST',{action:'signin',add});
        popup.location.replace(url);
        opened=true;
        do{
          await updateAccount();
          if(account.pending)await new Promise(resolve=>setTimeout(resolve,1000));
        }while(account.pending);
        await refreshModels({refresh:true});
        if(panel.isConnected&&$('dialog').open)welcome();
      }catch(error){
        if(!opened)popup.close();
        errorText=error.message;
      }finally{
        locked=false;
        if(panel.isConnected){render();if(errorText)status.textContent=errorText;}
      }
    }
    async function change(body){
      if(locked)return;
      locked=true;render();
      let errorText='';
      try{
        account=await api(chatGPTAccountRoute,'POST',body);
        await refreshModels({refresh:true});
      }catch(error){errorText=error.message;}
      finally{locked=false;render();if(errorText)status.textContent=errorText;}
    }
    async function testConnection(){
      if(locked)return;
      locked=true;render();
      status.textContent='กำลังตรวจรายชื่อโมเดล…';
      let message='';
      try{
        const result=await api('/api/providers/chatgpt/test','POST');
        message=result.online?'เชื่อมต่อได้ · '+modelCountText(result):result.error||result.reason;
        await updateAccount();
        await refreshModels({refresh:true});
      }catch(error){message=error.message;}
      finally{locked=false;render();status.textContent=message;}
    }
    render();
    if(account.sharing&&!localStorage.getItem(noticeKey))queueMicrotask(()=>{
      if(panel.isConnected&&$('dialog').open)welcome();
    });
  });
}

async function openProviderSettings(provider){
  if(['llamacpp','typhoon'].includes(provider))return openLiveVoiceSettings('sts');
  if(provider==='chatgpt')return openChatGPTSettings();
  let {settings}=await api('/api/providers/settings');
  const cloud=provider!=='ollama';
  openGlobalPage('Settings · '+providerName(provider),content=>{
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
      const search=input('ค้นหาเครื่องมือ');search.el.placeholder='เช่น PID, พอร์ต, local_process_lookup หรือ git_status';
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
        else if(t?.name==='local_process_lookup')args.el.value=JSON.stringify({port:8787},null,2);
        else args.el.value='{}';
      };
      selector.onchange=update; search.el.oninput=refresh;
      toolLabel.append(selector);
      const review=btn(canExecute?(permission==='allow'?'เรียก Tool (Allow All)':'ตรวจสอบก่อนเรียก Tool'):'เปิด Plugin ก่อนใช้งาน','primary',async()=>{
        const t=all.find(x=>x.name===selector.value);if(!t)return toast('กรุณาเลือกเครื่องมือ');
        let argumentsObject;
        try{argumentsObject=JSON.parse(args.el.value);}catch{return toast('Arguments ไม่ใช่ JSON ที่ถูกต้อง');}
        try{
          const a=(await api('/api/groups/'+gid+'/plugins/LocalComputer/prepare','POST',{sessionId:state.groupId===gid?state.sessionId:undefined,toolName:t.name,arguments:argumentsObject})).approval;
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
async function openSearxngSettings(){
  const base='/api/plugins/SearXNG';
  const {settings,runtime,defaultEngines}=await api(base+'/settings');
  let read;
  openGlobalPage('SearXNG · ตั้งค่าการค้นหา',content=>{
    const status=document.createElement('div');status.className='hint';
    status.setAttribute('role','status');
    const note=document.createElement('div');note.className='hint';
    note.textContent='ค่าค้นหาใช้ร่วมกันใน Nori เครื่องนี้ ส่วนสิทธิ์เรียกค้นเลือกได้ในแต่ละ Workspace';
    const modeLabel=document.createElement('label');modeLabel.textContent='เชื่อมต่อ';
    const mode=document.createElement('select');mode.id='searxngMode';
    mode.style.width='100%';mode.style.maxWidth='none';
    for(const [value,name] of [['managed','SearXNG ของ Nori'],['custom','SearXNG ของตัวเอง']]){
      const option=document.createElement('option');option.value=value;option.textContent=name;mode.append(option);
    }
    mode.value=settings.mode;modeLabel.append(mode);
    const url=input('URL ของ SearXNG',settings.url);url.el.id='searxngURL';
    url.el.placeholder='http://127.0.0.1:8080 หรือ https://search.example.com';
    const engines=input('แหล่งค้นหา คั่นด้วยจุลภาค',settings.engines.join(', '));engines.el.id='searxngEngines';
    read=()=>({mode:mode.value,url:url.el.value,
      engines:engines.el.value.split(',').map(engine=>engine.trim()).filter(Boolean)});
    let health=runtime,busy=false;
    const restore=btn('ใช้แหล่งค้นหาเริ่มต้น','secondary',()=>{engines.el.value=defaultEngines.join(', ');status.textContent='เลือกแหล่งค้นหาเริ่มต้นแล้ว · ทดสอบหรือบันทึกเพื่อใช้งาน';});
    const actions=document.createElement('div');actions.className='workspaceActions';
    const lifecycle=btn('','secondary',async()=>{
      const stopping=health.state==='running';
      await run(async()=>{
        ({runtime:health}=await api(base+'/runtime','POST',{action:stopping?'stop':'start'}));
        status.textContent=stopping?'หยุด SearXNG ของ Nori แล้ว':'SearXNG ของ Nori ทำงานที่ '+health.url;
      },stopping?'กำลังหยุด SearXNG…':'กำลังเริ่ม SearXNG…');
    });
    const test=btn('ทดสอบการค้นหา','secondary',async()=>{
      await run(async()=>{
        const {count,sources,unavailable,coverage}=await api(base+'/test','POST',read());
        try{({runtime:health}=await api(base+'/settings'));}catch{}
        status.textContent='ผลค้น '+count+' รายการ'+(coverage==='no-results'?' · ยังไม่พบผลลัพธ์ (ไม่ใช่หลักฐานว่าเว็บเข้าไม่ได้)':coverage==='wikipedia-only'?' · รอบนี้ได้เฉพาะ Wikipedia':'')+(sources.length?' · ได้ผลจาก '+sources.join(', '):'')+
          (unavailable.length?' · แหล่งที่ยังไม่ตอบ: '+unavailable.map(engine=>engine.name).join(', '):'');
      },'กำลังทดสอบ SearXNG…');
    });
    const refresh=()=>{
      url.el.disabled=busy||mode.value!=='custom';
      const managed=mode.value==='managed';
      lifecycle.hidden=!managed;
      lifecycle.disabled=busy||['starting','stopping'].includes(health.state);
      lifecycle.textContent=health.state==='running'?'หยุด SearXNG ของ Nori':'เริ่ม SearXNG ของ Nori';
      mode.disabled=engines.el.disabled=test.disabled=restore.disabled=busy;
      if(content.contains(mode))$('dialogSave').disabled=busy;
    };
    const showMode=()=>{
      status.textContent=mode.value==='custom'?'ใช้ API JSON ของเซิร์ฟเวอร์ที่คุณตั้งไว้':
        health.state==='running'?'SearXNG ของ Nori ทำงานที่ '+health.url:
        health.reason||'Nori จะเริ่ม SearXNG ที่มากับโปรแกรมเมื่อเริ่มค้นหรือกดเริ่ม';
      refresh();
    };
    async function run(action,message){
      busy=true;status.textContent=message;refresh();
      try{await action();}catch(error){status.textContent=error.message;}
      finally{busy=false;refresh();}
    }
    mode.onchange=showMode;
    actions.append(lifecycle,test,restore);content.append(note,modeLabel,url.wrapper,engines.wrapper,actions,status);
    showMode();
  },async()=>{
    await api(base+'/settings','PUT',{...read(),expectedRevision:settings.revision});
    toast('บันทึกการตั้งค่า SearXNG แล้ว');
  });
}

async function openPluginSettings(groupId=null){
  try {
    const template=groupId===null,gid=groupId??state.groupId;
    const accessUrl=template?'/api/plugins/default-access':'/api/groups/'+gid+'/plugin-access';
    const [result,settings]=await Promise.all([api('/api/plugins'),api(accessUrl)]);

    const plugins=result.plugins||[];
    const modePlugins=result.modePlugins;
    let access=template?settings.defaults:settings.access;
    const activeGroup=state.groups.find(g=>g.id===gid);
    const renderPage=template?openGlobalPage:(...args)=>openGroupPage(gid,...args);
    renderPage(template?'Plugin Default · ค่าเริ่มต้นสำหรับ SessionGroup ใหม่':'SessionGroup Plugins & Permissions',c=>{
      if(!template)c.append(btn('‹ SessionGroup Settings','secondary compact dialogBack',()=>openGroupSettings(gid).catch(e=>toast(e.message))));
      const note=document.createElement('div');note.className='hint';
      note.textContent=template?'ค่าเริ่มต้นสำหรับ SessionGroup ที่สร้างใหม่เท่านั้น · ไม่เปลี่ยนสิทธิ์ของ Group ที่มีอยู่แล้ว · เลือก SessionGroup Settings เพื่อแก้ค่าจริงของ Group นั้น':
        'ขอบเขตสิทธิ์: '+(activeGroup?.name||gid)+' · Root และ Subagent ทุกตัวใช้ค่า Plugin และสิทธิ์ร่วมกันใน Group นี้ · SessionGroup อื่นไม่รับสิทธิ์นี้';
      c.append(note);

      const controls=new Map();
      let saving=false;
      const syncControls=()=>{for(const update of controls.values())update();};
      const saveSetting=async(pluginId,setting,values,successText)=>{
        if(saving)return;
        saving=true;
        syncControls();
        try{
          if(template){
            const changes=setting==='mode'?(values.mode==='off'?{enabled:false}:{enabled:true,permission:values.mode,acknowledgedRisk:values.acknowledgedRisk}):values;
            access=(await api('/api/plugins/default-access/'+encodeURIComponent(pluginId),'PUT',{...changes,expectedRevision:access.revision})).defaults;
          }else access=(await api('/api/groups/'+gid+'/plugins/'+encodeURIComponent(pluginId)+'/'+setting,'PUT',{
            ...values,expectedRevision:access.revision
          })).access;
          toast(successText);
        }catch(e){
          try{const fresh=await api(accessUrl);access=template?fresh.defaults:fresh.access;}catch{}
          toast(e.message);
        }finally{
          saving=false;
          syncControls();
        }
      };
      if(access){
        const section=document.createElement('div');
        section.id=template?'pluginDefaultsPermissionPanel':'groupPluginPermissionPanel';section.className='pluginItem';
        const heading=document.createElement('strong');
        heading.textContent=template?'Plugin defaults · Group ใหม่':'SessionGroup · สถานะและสิทธิ์ Plugin';
        const explanation=document.createElement('p');explanation.className='hint';
        explanation.textContent='เลือกโหมดเพื่อบันทึกสถานะเปิดใช้งานและสิทธิ์ในครั้งเดียว · Ask Before Use ขออนุญาตเมื่อเครื่องมือต้องยืนยัน · Allow All ใช้เครื่องมือในขอบสิทธิ์ของ Plugin ได้โดยไม่ถามซ้ำ';
        section.append(heading,explanation);
        const modeLabels={off:'ปิดใช้งาน',ask:'เปิดใช้งาน · Ask Before Use',allow:'เปิดใช้งาน · Allow All'};
        const description={
          LocalComputer:'เครื่องมืออาจเข้าถึงข้อมูลและเปลี่ยนระบบ Windows ได้จริง รวม Shell, Process และ Git',
          CreativeApps:'เครื่องมืออาจเชื่อมต่อโปรแกรม ตั้งค่า และเปลี่ยนแปลงโปรเจกต์สร้างสรรค์',
          SearXNG:'คำค้นจะถูกส่งให้ SearXNG และแหล่งค้นหาที่เลือกไว้',
          WebAccess:'คำค้นหาและคำขอจะถูกส่งออกไปยังบริการภายนอก เครื่องมืออาจคลิก กรอกฟอร์ม หรือดาวน์โหลดได้',
          OngoingUnderstanding:'Nori สามารถบันทึกความจำของ SessionGroup นี้ได้',
          EpiWeave:'Nori สามารถใช้คลังความรู้ส่วนกลางที่เปิดให้ SessionGroup อื่นเข้าถึงได้'
        };
        const activeMode=id=>access.enabled?.[id]===true?(access.permissions?.[id]==='allow'?'allow':'ask'):'off';
        for(const pluginId of modePlugins){
          if(!plugins.some(plugin=>plugin.id===pluginId))continue;
          const label=document.createElement('label');
          label.textContent=pluginId;
          const select=document.createElement('select');
          select.id=(template?'defaultPermission-':'groupPermission-')+pluginId;
          if(template)select.dataset.defaultPermission=pluginId;else select.dataset.groupPermission=pluginId;
          select.style.width='100%';select.style.maxWidth='none';
          for(const [mode,text] of Object.entries(modeLabels)){
            const option=document.createElement('option');option.value=mode;option.textContent=text;select.append(option);
          }
          label.append(select);section.append(label);
          controls.set(select,()=>{
            select.value=activeMode(pluginId);
            select.disabled=saving;
          });
          select.onchange=async()=>{
            const mode=select.value,previous=activeMode(pluginId);
            if(mode===previous)return;
            const acknowledge=mode==='allow';
            if((acknowledge||(previous==='off'&&mode==='ask'))&&!window.confirm(
              modeLabels[mode]+' '+pluginId+' สำหรับ '+(template?'SessionGroup ที่จะสร้างใหม่':activeGroup?.name||gid)+'? '+description[pluginId]+
              (acknowledge?' · Nori ใช้เครื่องมือในขอบสิทธิ์นี้ได้โดยไม่ถามซ้ำ':'')
            )){
              select.value=previous;return;
            }
            await saveSetting(pluginId,'mode',{mode,acknowledgedRisk:acknowledge},'บันทึก '+pluginId+' · '+modeLabels[mode]+' แล้ว');
          };
        }
        c.append(section);
      }
      if(!plugins.length){const none=document.createElement('div');none.textContent='ยังไม่มี Plugin';c.append(none);}
      for(const p of plugins.filter(p=>!p.coreOwned)){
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

        if(!modePlugins.includes(p.id)){
          const status=document.createElement('small');
          const enabled=()=>access?.enabled?.[p.id]===true;
          const toggle=btn('','secondary',async()=>{
            if(!template&&!gid)return toast('เลือก SessionGroup ก่อน');
            const next=!enabled();
            await saveSetting(p.id,'enable',{enabled:next},'บันทึก '+p.name+' แล้ว');
          });
          controls.set(toggle,()=>{
            status.textContent=(template?'New Group default: ':'SessionGroup: ')+(enabled()?'Enabled':'Disabled');
            toggle.textContent=template?(enabled()?'Disable for new Groups':'Enable for new Groups'):(enabled()?'Disable for this Group':'Enable for this Group');
            toggle.disabled=(!template&&!gid)||saving;
          });
          box.append(status,toggle);
        }
        if(p.id==='CreativeApps'){
          const tip=document.createElement('div');tip.className='hint';
          tip.textContent='สั่งในแชทได้ เช่น “เช็ก MCP ของ Blender”, “เชื่อม Godot กับโปรเจกต์นี้” หรือ “ถอด MonoGame MCP และเก็บค่าเดิม” เมื่อเชื่อมต่อแล้ว เครื่องมือใหม่จะพร้อมให้ค้นในแชท';
          const metadataButton=btn('ดู Creative Apps Tools','secondary',async()=>{
            if(!gid)return toast('กรุณาเลือก SessionGroup');
            try{
              const response=await api('/api/groups/'+gid+'/plugins/CreativeApps/tools');
              openModal('Creative Apps · Tools',content=>{
                const search=input('ค้นหาด้วยชื่อโปรแกรมหรือชื่อเครื่องมือ');
                search.el.placeholder='เช่น monogame หรือ vgate_provider_tools';
                const head=document.createElement('div');head.className='hint';
                const pre=document.createElement('pre');
                const refresh=()=>{
                  const query=search.el.value.trim().toLowerCase();
                  const matching=response.tools.filter(tool=>(tool.name+' '+tool.description).toLowerCase().includes(query));
                  head.textContent='พบ '+matching.length+' จาก '+response.tools.length+' เครื่องมือ';
                  pre.textContent=JSON.stringify(matching.map(({name,description,inputSchema})=>({name,description,inputSchema})),null,2);
                };
                search.el.oninput=refresh;
                refresh();
                content.append(search.wrapper,head,pre);
              });
            }catch(e){toast(e.message)}
          });
          box.append(tip,metadataButton);
        }
        if(p.id==='EpiWeave'){
          const hint=document.createElement('div');hint.className='hint';
          hint.textContent='Global Knowledge Graph · คลังความรู้ชุดเดียวทุก SessionGroup · ข้อมูลอยู่ใน Data/Global/EpiWeave · การลบ Session/Group ไม่ลบคลังนี้ · Reset-Data.cmd เป็นคำสั่งผู้ใช้เท่านั้น';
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
          box.append(hint,inspect);
          // Knowledge management is performed by Nori in chat; metadata remains inspectable.
        }
        if(p.id==='OngoingUnderstanding'){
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
          box.append(inspect);
        }
        if(p.id==='SearXNG'){
          box.append(btn('ตั้งค่าการค้นหา SearXNG','secondary',()=>openSearxngSettings().catch(e=>toast(e.message))));
        }
        if(p.id==='WebAccess'){
          const hint=document.createElement('div');hint.className='hint';
          hint.textContent='Web Search / Reader / Browser / Downloads · อ่านเว็บสาธารณะได้หลังเปิด Plugin · การคลิก/กรอก/ดาวน์โหลดใช้สิทธิ์ Ask/Allow · ไม่เปิดเว็บภายในเครื่อง';
          const providerInfo=document.createElement('div');providerInfo.className='hint';
          providerInfo.textContent='กำลังตรวจ Search Providers...';
          if(gid)api('/api/groups/'+gid+'/plugins/WebAccess/providers').then(r=>{
            providerInfo.textContent='Search: '+r.providers.map(x=>x.name+' ('+({starts_on_search:'Starts on search',running_unverified:'Running · search not tested',configured_unverified:'Configured · not tested',not_configured:'Not configured',unavailable:'Runtime unavailable',starting:'Starting',stopping:'Stopping'}[x.state]||x.state||'Unknown')+(x.default?' · default':'')+')').join(' · ')+' · Wikipedia ค้นเฉพาะสารานุกรม ไม่ใช่เว็บทั้งหมด';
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
          const tip=document.createElement('div');tip.className='hint';
          tip.textContent='สั่งในแชทได้ เช่น “ใครใช้พอร์ต 8787”, “ดูโปรเซส PID 1234” หรือ “หา blender.exe”';
          const open=btn('ดู Metadata / เครื่องมือ','secondary',()=>{if(gid)openLocalComputerTools(gid);});
          open.disabled=!gid;
          box.append(tip,open);
        }
        c.append(box);
      }
      syncControls();
    });
  }catch(e){toast(e.message);}
}
// Plugin Default lives in Settings only.
let catalogRequest=0;
async function refreshModels({refresh=false}={}){
  const request=++catalogRequest;
  $('connectionText').textContent='กำลังตรวจการเชื่อมต่อ…';
  ui.select.disabled=true;
  try{
    const [result,nativeCatalog]=await Promise.all([api('/api/models'+(refresh?'?refresh=1':'')),api('/api/live-voice/native-models').catch(()=>null)]);
    if(request!==catalogRequest)return;
    state.models=result.models||[];state.nativeVoiceCatalog=nativeCatalog;
    state.unavailableModelIds=new Set((result.unavailableModels||[]).map(model=>model.id));
    state.providers=result.providers||[];
    state.online=!!result.online;

    setComposerModel(state.preferredModel,state.modelBackendProvider||'ollama');
  }catch(e){
    if(request!==catalogRequest)return;
    state.online=false;state.models=[];
    setComposerModel(state.preferredModel,state.modelBackendProvider||'ollama');
    $('connectionText').textContent=e.message;
  }
  enableControls();
}
$('refreshModels').onclick=()=>refreshModels({refresh:true});
async function saveExternalIntelligenceProvider(value){
  if(!state.groupId)return;
  const gid=state.groupId;
  if(scopedGroup(gid)&&state.sessionId){await api('/api/groups/'+gid+'/sessions/'+state.sessionId,'PATCH',{externalIntelligenceProvider:value});return;}
  const {workspace}=await api('/api/groups/'+gid+'/workspace');
  await api('/api/groups/'+gid+'/workspace','PUT',{expectedRevision:workspace.revision,externalIntelligenceProvider:value});
}
// Chat mode is a first-class choice. In LiveTalk, the native conversation
// provider is required by Core, while the Normal external controller can be
// restored when returning to text. The session PATCH precedes microphone readiness.
$('chatMode').addEventListener('change',async()=>{
  const gid=state.groupId,sid=state.sessionId,key=gid+':'+sid,mode=$('chatMode').value;
  if(!state.viewReady||providerChangePending)return;
  const prior=liveAgentPrevious?.key===key?liveAgentPrevious:{key,external:state.externalIntelligenceProvider,model:state.preferredModel,backend:state.modelBackendProvider};
  const native=mode==='agent'||mode==='live_sts',external=mode==='mcp';
  const current=()=>gid===state.groupId&&sid===state.sessionId;
  let model=prior.model,backend=prior.backend;
  if(native){const choices=composerModels();const chosen=choices.find(m=>m.id===state.preferredModel)||choices.find(m=>m.id===liveVoiceClient.defaultNativeModel())||choices[0];model=chosen?.id||'';backend=chosen?.provider||'llamacpp';}
  if(native||mode==='live'){liveAgentPrevious=prior;}else liveAgentPrevious=null;
  providerChangePending=true;enableControls();
  try{
    if(gid&&sid){const patch={externalIntelligenceProvider:external?'chatgpt-mcp':'none',...(model?{model}:{})};const result=await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',patch);if(!current())return;state.externalIntelligenceProvider=result.session.externalIntelligenceProvider;selectedEffort=result.session.reasoningEffort||'default';}
    else if(gid){await saveExternalIntelligenceProvider(external?'chatgpt-mcp':'none');state.externalIntelligenceProvider=external?'chatgpt-mcp':'none';}
    if(!current())return;
    setComposerModel(model,backend);if(native&&!model)ui.select.value='';
  }catch(e){if(current()){liveAgentPrevious=null;state.externalIntelligenceProvider=prior.external;$('chatMode').value=prior.external==='chatgpt-mcp'?'mcp':'normal';setComposerModel(prior.model,prior.backend);toast(e.message);}}
  finally{providerChangePending=false;if(current()){liveVoiceClient.render();enableControls();renderContextUsage(null);}}
});
$('modelProvider').onchange=async()=>{
  if(providerChangePending||state.modelPolicy?.inherited||isExternalControlMode())return;
  const selected=$('modelProvider').value,previous=state.preferredModel;
  setComposerModel(selected===state.modelBackendProvider?previous:'',selected);
  enableControls();renderContextUsage(null);
};
async function saveComposerSetting(patch){
  if(!state.groupId||!state.sessionId)return false;
  const gid=state.groupId,sid=state.sessionId;
  const result=await api('/api/groups/'+gid+'/sessions/'+sid,'PATCH',patch);
  if(gid!==state.groupId||sid!==state.sessionId)return false;
  selectedEffort=result.session.reasoningEffort||'default';
  if(result.reasoningEffortReset)toast(effortResetNotice);
  return true;
}
ui.select.onchange=async()=>{
  const model=ui.select.value;
  if(!model)return;
  state.preferredModel=model;
  const request=++effortRequest;
  effortLoading=true;
  enableControls();
  try{
    const saved=await saveComposerSetting({model});
    if(request===effortRequest)await refreshEfforts({resetOnSwitch:!saved});
    if(saved)await refreshContextUsage(state.groupId,state.sessionId);
  }catch(e){toast(e.message);await showSession();}
};
$('agentTools').onchange=async()=>{
  state.preferredUseTools=$('agentTools').checked;
  if(!state.groupId||!state.sessionId)return;
  try{await api('/api/groups/'+state.groupId+'/sessions/'+state.sessionId,'PATCH',{useTools:$('agentTools').checked});}
  catch(e){toast(e.message);}
};
$('thinkMode').onchange=async()=>{
  const thinkMode=$('thinkMode').value;
  state.preferredThinkMode=thinkMode;
  try{
    const saved=await saveComposerSetting({thinkMode});
    if(!saved&&thinkMode==='off'&&selectedEffort!=='default'){selectedEffort='default';toast(effortResetNotice);}
    await refreshEfforts();
  }catch(e){toast(e.message);await showSession();}
};
effortBox.onchange=async()=>{
  selectedEffort=effortBox.value;
  try{await saveComposerSetting({reasoningEffort:selectedEffort});}
  catch(e){toast(e.message);await showSession();}
};
ui.input.oninput=enableControls;
ui.input.onkeydown=e=>{
  if(skillPicker.handleKey(e))return;
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();sendMessage();}
};
async function pauseChat(){
  if(!state.chatStopUrl||state.pausePending)return;
  const attemptId=state.chatAttemptId;
  state.pausePending=true;enableControls();
  try{
    const url=state.chatStopUrl.slice(0,-5)+'/input';
    const result=await api(url,'POST',{inputId:newChatRequestId(),content:'pause',attemptId});
    if(result.message)renderChatInput(result.message);
    if(result.assistant)insertLiveMessage(result.assistant);
    if(result.pauseAccepted===true){if(state.chatAttemptId===attemptId)state.pauseRequested=true;toast('Safe pause requested; waiting for a safe point.');}
    else if(result.pauseAccepted===false)toast('Safe pause was not accepted; the active turn may already have finished.');
    else toast('Pause request sent.');
  }catch(error){toast(error.message);}
  finally{state.pausePending=false;enableControls();}
}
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
ui.pause.onclick=pauseChat;
ui.send.onclick=()=>state.busy&&!hasChatInput()?stopChat():sendMessage();
function showAgentEvent(message){activity.notice(message);}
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
  activity.prompts.append(card);activity.openPane();activity.controls();return card;
}

const runningChatKey='nori.runningChat';
function rememberChat(gid,requestId){
  try{sessionStorage.setItem(runningChatKey,JSON.stringify({gid,requestId}));}catch{}
}
function forgetChat(gid,requestId){
  try{const saved=JSON.parse(sessionStorage.getItem(runningChatKey));if(!gid||(saved?.gid===gid&&saved.requestId===requestId))sessionStorage.removeItem(runningChatKey);}catch{}
}
function chatRequestUrl(gid,requestId){return '/api/groups/'+gid+'/chat/requests/'+requestId;}
function newChatRequestId(){
  // getRandomValues is also available on an authenticated LAN HTTP origin.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&0x0f)|0x40;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function waitForChatTicket(url,ticket,initialResult=null,run=attachedChatRun){
  let result=initialResult;
  const attached=()=>!run?.detached&&attachedChatRun===run;
  while(!ticket||['running','stopping'].includes(ticket.status)){
    if(!attached())return null;
    if(ticket)await new Promise(resolve=>setTimeout(resolve,1100));
    if(!attached())return null;
    result=await api(url);if(!attached())return null;ticket=result.ticket;
    if(result.liveUsage&&state.sessionId===ticket.sessionId&&url===chatRequestUrl(state.groupId,ticket.requestId)){contextRequestId++;renderContextUsage(result.liveUsage);}
    state.chatAttemptId=ticket.attemptId;
    state.chatStopUrl=ticket.status==='running'?url+'/stop':null;
    renderGenerationQueue(result.generationScheduling);enableControls();
    if(state.sessionId===ticket.sessionId&&url===chatRequestUrl(state.groupId,ticket.requestId)){
      await Promise.allSettled([refreshConversationTail(ticket),activity.sync(),syncApproval(ticket)]);
    }
  }
  if(!attached())return null;
  if(result?.workCheckpoint)showAgentEvent('Execution Checkpoint saved');
  forgetChat(run?.gid,ticket.requestId);
  return ticket;
}
async function restoreChat(selected){
  if(state.busy)return;
  let saved=selected;
  if(!saved)try{saved=JSON.parse(sessionStorage.getItem(runningChatKey));}catch{}
  if(!saved||!state.groups.some(group=>group.id===saved.gid)||typeof saved.requestId!=='string')return;
  if(saved.gid!==state.groupId)return;
  const url=chatRequestUrl(saved.gid,saved.requestId);
  const run={gid:saved.gid,sid:state.sessionId,requestId:saved.requestId,detached:false,controller:null};
  attachedChatRun=run;const attached=()=>attachedChatRun===run&&!run.detached;
  state.busy=true;enableControls();
  try{
    const initialResult=await api(url),ticket=initialResult.ticket;
    if(!attached())return;
    if(ticket.sessionId!==state.sessionId)return;
    rememberChat(saved.gid,saved.requestId);
    state.groupId=saved.gid;state.sessionId=ticket.sessionId;
    state.chatAttemptId=ticket.attemptId;
    state.chatStopUrl=ticket.status==='running'?url+'/stop':null;
    renderGenerationQueue(initialResult.generationScheduling);
    renderSidebar();updateHeader();await showSession();
    if(!attached())return;
    const final=await waitForChatTicket(url,ticket,initialResult,run);
    if(!final||!attached())return;
    state.sessionId=final.sessionId;
    await refreshGroups({selectFirst:false});if(!attached())return;await showSession();
    if(attached()&&final.status==='interrupted')toast('รอบเดิมหยุดลง กรุณาตรวจสถานะงานก่อนทำต่อ');
  }catch(e){
    if(attached()){if(e.status===404)forgetChat(saved.gid,saved.requestId);else toast(e.message);}
  }finally{
    if(attached()){attachedChatRun=null;state.busy=false;state.chatStopUrl=null;state.chatAttemptId=null;renderGenerationQueue(null);enableControls();}
  }
}
function insertLiveMessage(message){
  const active=state.activeBubble?.parentElement;
  const before=active?.parentElement===ui.messages?active:null;
  renderStoredMessage(message,before);
  scrollBottom();
}
async function refreshConversationTail(ticket){
  const gid=state.groupId,sid=ticket.sessionId,view=transcriptView;
  const base='/api/groups/'+gid+'/sessions/'+sid+'/messages';
  const previous=ui.messages.querySelectorAll('[data-message-id]');
  const last=previous[previous.length-1]?.dataset.messageId;
  const batch=await api(base+'?limit=80'+(last?'&after='+encodeURIComponent(last):''));
  if(view!==transcriptView||gid!==state.groupId||sid!==state.sessionId)return;
  for(const message of batch.messages){
    if(state.activeBubble&&message.id===ticket.assistantId)continue;
    insertLiveMessage(message);
  }
}
async function syncApproval(ticket){
  const gid=state.groupId,sid=ticket.sessionId;
  const {pending}=await api('/api/groups/'+gid+'/sessions/'+sid+'/chat/pending');
  if(state.groupId!==gid||state.sessionId!==sid)return;
  activity.prompts.querySelectorAll('.agentApproval').forEach(card=>{
    if(card.id!=='approval-'+pending?.ticketId)card.remove();
  });
  if(pending)showApproval(gid,sid,pending);
}
function renderChatInput(message){insertLiveMessage(message);}
let externalDraft=null,externalInboxRefresh=false;
async function refreshExternalInbox(){
  if(externalInboxRefresh||!isExternalControlMode()||!state.viewReady||!state.groupId||!state.sessionId)return;
  const gid=state.groupId,sid=state.sessionId,view=transcriptView;
  const current=()=>state.groupId===gid&&state.sessionId===sid&&view===transcriptView&&isExternalControlMode();
  externalInboxRefresh=true;
  try{
    const inbox=await api('/api/groups/'+gid+'/sessions/'+sid+'/external-inbox?limit=1');
    if(!current())return;
    const connection=state.providers.find(item=>item.id==='chatgpt-mcp');
    const status=inbox.pendingCount?' · รอ External Intelligence ตอบ '+inbox.pendingCount+' ข้อความ ('+inbox.queuedCount+' ยังไม่รับ)':' · ไม่มีข้อความรอตอบ';
    $('connectionText').textContent=(connection?.online?'ChatGPT-MCP external control channel':'ChatGPT-MCP · ไม่ได้เชื่อมต่อ')+status;
    await refreshConversationTail({sessionId:sid});
  }catch(error){if(current())$('connectionText').textContent='External inbox · '+error.message;}
  finally{externalInboxRefresh=false;}
}
async function sendExternalInput(){
  if(!state.viewReady||!state.groupId||!state.sessionId||state.steeringPending)return;
  const gid=state.groupId,sid=state.sessionId,draft=ui.input.value,content=draft.trim(),picked=fileDraft.snapshot();
  if(!content&&!picked.length)return;
  state.steeringPending=true;enableControls();
  try{
    const staged=await fileDraft.upload(gid,sid,picked),attachmentIds=staged.map(item=>item.id);
    const key=JSON.stringify([gid,sid,content,attachmentIds]);
    const inputId=externalDraft?.key===key?externalDraft.inputId:newChatRequestId();
    externalDraft={key,inputId};
    const result=await api('/api/groups/'+gid+'/sessions/'+sid+'/external-inbox','POST',{inputId,content,attachmentIds});
    if(state.groupId!==gid||state.sessionId!==sid)return;
    insertLiveMessage(result.message);
    fileDraft.consume(picked);if(ui.input.value===draft)ui.input.value='';
    persistComposerDraft();externalDraft=null;
    await refreshExternalInbox();
  }catch(error){toast(error.message);}
  finally{state.steeringPending=false;enableControls();ui.input.focus({preventScroll:true});}
}
setInterval(()=>{if(!document.hidden)void refreshExternalInbox();},1400);
async function sendChatInput(voice=null){
  if(!state.chatStopUrl||state.steeringPending)return;
  const draft=ui.input.value,content=voice?.text??draft.trim(),picked=voice?[]:fileDraft.snapshot();
  if(!content&&!picked.length)return;
  const url=state.chatStopUrl.replace(/\/stop$/,'/input');
  const gid=state.groupId,sid=state.sessionId;
  state.steeringPending=true;enableControls();
  try{
    const staged=await fileDraft.upload(gid,sid,picked);
    if(state.chatStopUrl?.replace(/\/stop$/,'/input')!==url)throw new Error('รอบนี้จบแล้ว กดส่งเพื่อเริ่มข้อความใหม่');
    const attachmentIds=staged.map(item=>item.id);
    const existing=state.steeringDraft,key=attachmentIds.join(',');
    const inputId=voice?.id??(existing?.url===url&&existing.content===content&&existing.key===key?existing.inputId:newChatRequestId());
    state.steeringDraft={inputId,url,content,key};
    const result=await api(url,'POST',{inputId,content,attemptId:state.chatAttemptId,attachmentIds,deliveryMode:'interrupt',
      ...(attachmentIds.length?{attachmentSessionId:sid}:{})});
    if(state.busy){
      renderChatInput(result.message);
      if(result.assistant&&!result.replayed){
        insertLiveMessage(result.assistant);
      }
    }
    if(!voice&&ui.input.value===draft)ui.input.value='';
    persistComposerDraft();
    fileDraft.consume(picked);
    state.steeringDraft=null;
  }catch(error){
    if(error.status===409){state.chatStopUrl=null;state.steeringDraft=null;}
    toast(error.message);
  }finally{
    state.steeringPending=false;enableControls();ui.input.focus({preventScroll:true});
  }
}
function renderAssistantAnswer(bubble,assistant,gid,sid){
  if(!assistant)return;
  const existing=assistant.id?ui.messages.querySelector('[data-message-id="'+CSS.escape(assistant.id)+'"]'):null;
  if(existing&&existing!==bubble.parentElement){
    bubble.parentElement?.remove();
    bubble=existing.querySelector('.bubble')||bubble;
    bubble.replaceChildren();
    existing.querySelectorAll('.activityLink').forEach((link,index)=>{
      if(index===0&&Number.isSafeInteger(assistant.activityId))
        link.replaceWith(btn(link.textContent,link.className,()=>activity.reveal(assistant.activityId).catch(error=>toast(error.message))));
      else link.remove();
    });
  }
  if(typeof assistant.content==='string')renderCodeBlocks(bubble,assistant.content);
  renderMessageAttachments(bubble,assistant.attachments,gid,sid);
  if(bubble.parentElement){
    bubble.parentElement.hidden=false;
    if(assistant.id)bubble.parentElement.dataset.messageId=assistant.id;
     renderMessageTiming(bubble.parentElement,assistant);attachSpeechButton(bubble.parentElement,assistant.id,gid,sid);
  }
  if(state.groupId===gid&&state.sessionId===sid){
    renderModelTimeline(assistant,bubble.parentElement);
    activityThinking.replaceChildren();activity.controls();
  }
  renderWorkProgress($('activityNotices'),assistant.workProgress);
  scrollBottom();
}
async function sendMessage(voice=null){
  let liveTurnTimer=null;
  const liveTurnStartedAt=performance.now();
  if(providerChangePending)return;
  if(isExternalControlMode())return sendExternalInput();
  if(state.stopPending||!state.viewReady)return;
  if(state.busy)return sendChatInput(voice);
  const draft=ui.input.value,content=voice?.text??draft.trim(),model=voice?.model||ui.select.value,thinkMode=$('thinkMode').value,useTools=$('agentTools').checked;
  const picked=voice?[]:fileDraft.snapshot();
  if((!content&&!picked.length)||(!state.sessionId&&!state.groupId&&!state.models.some(choice=>choice.id===model)))return;
  let gid=state.groupId,sid=state.sessionId;
  state.busy=true;enableControls();
  if(!sid){
    try{
      const {group,session}=await api('/api/chat/session','POST',{groupId:gid,model:model||undefined,...(!model?{controlText:content}:{})});
      gid=state.groupId=group.id;sid=state.sessionId=session.id;
      fileDraft.setScope(gid,sid,{carry:true});
      const sessions=state.sessionLists.get(gid)||[];
      if(!state.groups.some(item=>item.id===gid))state.groups.push(group);
      if(!sessions.some(item=>item.id===sid))state.sessionLists.set(gid,[session,...sessions]);
      renderSidebar();updateHeader();
    }catch(e){
      try{await refreshGroups({selectFirst:false});await showSession();}catch{}
      state.busy=false;enableControls();toast(e.message);
      ui.input.focus({preventScroll:true});
      return;
    }
  }
  if(state.externalIntelligenceProvider==='chatgpt-mcp'){
    try{await saveExternalIntelligenceProvider('chatgpt-mcp');}
    catch(error){state.busy=false;enableControls();toast(error.message);return;}
  }
  let attachments;
  try{attachments=await fileDraft.upload(gid,sid,picked);}
  catch(error){
    state.busy=false;enableControls();toast(error.message);ui.input.focus({preventScroll:true});return;
  }
  const view=showTranscriptFor(gid,sid);
  view.ready=true;
  ui.empty.style.display='none';
  const sent=createMessage('user',content,'','',null,attachments);
  const bubble=createMessage('assistant','',''+model);
  liveTurnTimer=setInterval(()=>renderLiveTurnDuration(bubble.parentElement,liveTurnStartedAt),250);
  renderLiveTurnDuration(bubble.parentElement,liveTurnStartedAt);
  bubble.parentElement.hidden=true;
  activityThinking.replaceChildren();
  state.activeBubble=bubble;
  if(!voice&&ui.input.value===draft)ui.input.value='';
  persistComposerDraft();
  const chatUrl='/api/groups/'+gid+'/sessions/'+sid+'/chat',requestId=voice?.id??newChatRequestId();
  const ticketUrl=chatRequestUrl(gid,requestId);
  const attachmentIds=attachments.map(item=>item.id);
  rememberChat(gid,requestId);
  let inputConsumed=false;
  const acceptInput=()=>{if(!inputConsumed){inputConsumed=true;fileDraft.consume(picked);}};
  const run={gid,sid,requestId,detached:false,controller:new AbortController(),onAdmitted:acceptInput};
  attachedChatRun=run;const attached=()=>attachedChatRun===run&&!run.detached;
  state.chatAttemptId=null;
  state.chatStopUrl=ticketUrl+'/stop';
  enableControls();scrollBottom();
  try {
    const response=await fetch(chatUrl,{method:'POST',signal:run.controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,content,model:model||undefined,thinkMode,reasoningEffort:selectedEffort,useTools,attachmentIds})});
    if(!attached())return;
    if(!response.ok){
      const error=await response.json();
      if(error.ticket?.userMessageId&&error.ticket?.assistantId){
        fileDraft.consume(picked);
        forgetChat(gid,requestId);
        sid=state.sessionId=error.ticket.sessionId;
        return;
      }
      if(!voice&&!ui.input.value)ui.input.value=draft;
      persistComposerDraft();
      if(response.status<500)forgetChat(gid,requestId);
      throw new Error(error.error||'Chat failed');
    }
    acceptInput();
    if(response.headers.get('Content-Type')?.includes('application/json')){
      const final=await waitForChatTicket(ticketUrl,(await response.json()).ticket,null,run);
      if(!final||!attached())return;
      sid=state.sessionId=final.sessionId;
      renderAssistantAnswer(bubble,final.assistant,gid,sid);
      return;
    }
    if(!response.body)throw new Error('Streaming is unavailable');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='',finished=false,lastError='';
    const handle=(block)=>{
      if(!attached())return;
      let type='',data='';
      for(const line of block.split(/\r?\n/)){
        if(line.startsWith('event:'))type=line.slice(6).trim();
        if(line.startsWith('data:'))data+=line.slice(5).trim();
      }
      if(!type)return;
      let item={};try{item=JSON.parse(data);}catch{return;}
      if(type==='start'){
        state.chatAttemptId=item.attemptId;
        if(item.userMessageId)sent.parentElement.dataset.messageId=item.userMessageId;
        const capability=item.toolCallingCapability||'unknown';
        const capabilityText=capability==='supported'?'รองรับ':capability==='unsupported'?'ไม่รองรับ':'ยังไม่ทราบ';
        const toolMode=item.useTools===false?'การใช้ Tool ถูกปิดสำหรับรอบนี้':'อนุญาตให้รอบนี้ใช้ Tool ตามสิทธิ์ของ SessionGroup';
        const reason=item.toolCallingReason?' · '+item.toolCallingReason:'';
        showAgentEvent('Model Tool Calling: '+capabilityText+' · '+toolMode+' · สถานะ Broker, การเปิด Plugin และ Permission ตรวจแยกจากความสามารถของโมเดล'+reason);
        renderContextUsage(null);enableControls();
      }
      if(type==='activity'&&state.groupId===gid&&state.sessionId===sid)activity.ingest([item]);
      if(type==='response_milestone')insertLiveMessage(item.message);
      if(type==='model_round_timing'&&bubble.parentElement){
        const root=bubble.parentElement;
        let timings=[];try{timings=JSON.parse(root.dataset.modelRoundTimings||'[]');}catch{}
        const index=timings.findIndex(entry=>entry.round===item.round);
        if(index>=0)timings[index]=item;else timings.push(item);
        root.dataset.modelRoundTimings=JSON.stringify(timings);
        const usageForRound=JSON.parse(root.dataset.modelRoundUsage||'[]').find(x=>x.round===item.round)||{};
        renderTimelinePhase({...usageForRound,...item,phase:'main',id:item.round,status:'completed'},root);
      }
      if(type==='model_round_usage'&&bubble.parentElement){
        const root=bubble.parentElement;
        let usage=[];try{usage=JSON.parse(root.dataset.modelRoundUsage||'[]');}catch{}
        const index=usage.findIndex(entry=>entry.round===item.round);
        if(index>=0)usage[index]=item;else usage.push(item);
        root.dataset.modelRoundUsage=JSON.stringify(usage);
        const timingForRound=JSON.parse(root.dataset.modelRoundTimings||'[]').find(x=>x.round===item.round);
        renderTimelinePhase({...item,...timingForRound,phase:'main',id:item.round,status:timingForRound?'completed':'running'},root);
      }
      if(type==='model_auxiliary_generation'&&bubble.parentElement){
        const root=bubble.parentElement;
        let auxiliary=[];try{auxiliary=JSON.parse(root.dataset.modelAuxiliaryGenerations||'[]');}catch{}
        const index=auxiliary.findIndex(entry=>entry.id===item.id);
        if(index>=0)auxiliary[index]=item;else auxiliary.push(item);
        root.dataset.modelAuxiliaryGenerations=JSON.stringify(auxiliary);
        renderTimelinePhase(item,root);
      }
      if(type==='generation_scheduling')renderGenerationQueue(item);
      if(type==='context_usage_live'&&state.groupId===gid&&state.sessionId===sid){contextRequestId++;renderContextUsage(item);}
      if(type==='understanding_analysis'&&state.groupId===gid){
        understandingFetch++;understandingState={...(understandingState||{}),...item};renderUnderstandingSidebar();
        activity.showAnalysis(item.current);
      }
      if(type==='understanding_effects'&&state.groupId===gid){understandingState={...(understandingState||{}),...item};renderUnderstandingSidebar();}
      if(type==='understanding_update'&&item.state==='saved')void refreshUnderstandingSidebar();
      if(type==='understanding_warning')showAgentEvent(item.message||'บันทึก Understanding ยังไม่สมบูรณ์');
      if(type==='chat_input')renderChatInput(item.message);
      if(type==='reasoning_effort_reset')toast(effortResetNotice);
      if(type==='attachment'){
        const files=item.attachment?[item.attachment]:item.attachments;
        const pending=bubble.parentElement;
        if(pending&&!pending.hidden)renderMessageAttachments(bubble,files,gid,sid,{append:true});
      }
      if(type==='draft_reset'){
        if(Number.isSafeInteger(item.sequence))markTimelineThinking(state.chatAttemptId,item.sequence,'discarded');
        bubble.textContent='';
        if(bubble.parentElement)bubble.parentElement.hidden=true;
        activityThinking.replaceChildren();activity.controls();
      }
      if(type==='provider_retry'&&item.provider==='ollama')showAgentEvent('Ollama กำลังลองสร้างคำสั่งเครื่องมือใหม่');
      if(type==='provider_retry'&&item.reason==='empty_reply')showAgentEvent('Nori กำลังลองสร้างคำตอบรอบถัดไปใหม่');
      if(type==='context_pressure')showAgentEvent(item.message||'Context pressure');
      if(type==='checking_evidence')showAgentEvent('กำลังตรวจหลักฐานของคำสั่งก่อนหน้า');
      if(type==='task_evidence_confirmed')showAgentEvent('ตรวจผลคำสั่งเดิมแล้ว · ทำงานส่วนที่เหลือต่อ');
      if(type==='work_progress')renderWorkProgress($('activityNotices'),item);
      if(type==='goal_continuity')renderGoalContinuity(gid,sid,item.goal);
      if(type==='workflow_planned')showAgentEvent('แบ่งงานเป็น '+item.stageCount+' ช่วง');
      if(type==='workflow_checkpoint')showAgentEvent('บันทึกความคืบหน้าช่วง '+item.stage+' จาก '+item.stageCount);
      if(type==='round_continued'&&Number.isInteger(item.contextHandoffCount))$('contextHandoffCount').textContent='Context handoffs: '+item.contextHandoffCount;
      if(type==='context_compacted'){
        $('contextHandoffCount').textContent='Context handoffs: '+(item.contextHandoffCount??0);
        showAgentEvent('จัดบริบทใหม่ใน Session เดิม');
      }
      if(type==='session_continued'){
        sid=state.sessionId=item.sessionId;
        view.sessionId=sid;
        activity.setScope(gid,sid);
        fileDraft.setScope(gid,sid,{carry:true});
        const sessions=state.sessionLists.get(gid)||[];
        if(!sessions.some(session=>session.id===sid))
          state.sessionLists.set(gid,[{id:sid,title:item.title},...sessions]);
        renderSidebar();updateHeader();
        $('contextHandoffCount').textContent='Context handoffs: '+(item.contextHandoffCount??0);
        void api('/api/groups/'+gid+'/sessions/'+sid).then(details=>{
          if(state.groupId!==gid||state.sessionId!==sid)return;
          $('activityNotices').querySelectorAll(':scope > .workProgress').forEach(panel=>panel.remove());
          renderGoalContinuity(gid,sid,details.goalContinuity||null);
      for(const work of details.workItems||[])renderWorkProgress($('activityNotices'),work);
        }).catch(error=>toast(error.message));
      }
      if(type==='token'){
        if(bubble.parentElement)bubble.parentElement.hidden=false;
        bubble.textContent+=item.text||'';scrollBottom();
      }
      if(type==='thinking'&&item.text)appendTimelineThinking(item.text,{attemptId:state.chatAttemptId,provider:item.provider,model:item.model,round:item.round,sequence:item.sequence,status:'partial',before:bubble.parentElement});
      if(type==='agent_step'){if(item.step==='save_working_plan'&&$('dialogContent').dataset.workingPlanScope===state.groupId+':'+state.sessionId)void openWorkingPlan(state.groupId,state.sessionId).catch(e=>toast(e.message));showAgentEvent('ค้นหาความสามารถ: '+(item.step||'')+(item.query?' · '+item.query:''));}
      if(type==='tool_result'){
        const blocker=item.blocker;
        if(blocker){
          const pathHint=blocker.scopeSupported?' · พิมพ์ “อนุญาตพาธ” ตามด้วยพาธโฟลเดอร์ที่ต้องการให้อ่าน':'';
          showAgentEvent(item.toolName+' · '+blocker.message+pathHint);
        }
      }
      if(type==='approval_required'){showApproval(gid,sid,item);}
      if(type==='approval_resolved'){const card=document.getElementById('approval-'+item.ticketId);if(card)card.remove();activity.controls();}
      if(type==='suspension_state')showAgentEvent('สถานะพักงาน: '+(item.state||'unknown'));
      if(type==='suspension_checkpoint'){showAgentEvent(item.persisted===true?'Execution Checkpoint saved':'Paused safely; execution checkpoint not created yet.');}
      if(type==='work_checkpoint_error')toast('บันทึกงานลง OngoingUnderstanding ไม่สำเร็จ');
      if(type==='error'){lastError=item.error||'เกิดข้อผิดพลาดจากผู้ให้บริการโมเดล';}
      if(type==='done'||type==='paused'||type==='failed'){
        if(liveTurnTimer){clearInterval(liveTurnTimer);liveTurnTimer=null;}
        renderAssistantAnswer(bubble,item.assistant,gid,sid);
        finished=true;forgetChat(gid,requestId);
      }
    };
    while(true){
      const result=await reader.read();
      if(!attached())return;
      if(result.done)break;
      buffer+=decoder.decode(result.value,{stream:true});
      let idx;while((idx=buffer.indexOf('\n\n'))>=0){handle(buffer.slice(0,idx));buffer=buffer.slice(idx+2);}
    }
    buffer+=decoder.decode();if(buffer.trim())handle(buffer);
    if(!finished)throw new Error(lastError||'Stream closed before completion');
  }catch(e){
    if(!attached())return;
    try{
      await showSession();
      if(!attached())return;
      const final=await waitForChatTicket(ticketUrl,null,null,run);
      if(!final||!attached())return;
      sid=state.sessionId=final.sessionId;
      if(final.userMessageId)fileDraft.consume(picked);
      renderAssistantAnswer(bubble,final.assistant,gid,sid);
      if(final.status==='failed'||final.status==='interrupted')toast(e.message);
    }catch{
      if(!attached())return;
      if(!voice&&!ui.input.value)ui.input.value=draft;
      persistComposerDraft();
      toast(e.message);if(!bubble.textContent)bubble.textContent='[ไม่สามารถตอบได้: '+e.message+']';
    }
  }finally{
    if(liveTurnTimer)clearInterval(liveTurnTimer);
    if(!attached())return;
    state.chatStopUrl=null;state.chatAttemptId=null;state.activeBubble=null;state.steeringDraft=null;renderGenerationQueue(null);state.pausePending=false;state.pauseRequested=false;enableControls();
    try{await refreshGroups({selectFirst:false});if(attached())await showSession();}catch(e){if(attached())toast(e.message);}
    if(!attached())return;
    attachedChatRun=null;state.busy=false;enableControls();ui.input.focus({preventScroll:true});void refreshUnderstandingSidebar();
    // The Core may still be creating the successor after the completed Chat
    // stream closes. Poll only this opted-in Session, with a hard 100s bound.
    if(state.groupId===gid&&state.sessionId===sid)
      followAutomaticRollover(gid,sid).catch(e=>toast(e.message));
  }
}
async function followAutomaticRollover(gid,sid){
 const base='/api/groups/'+gid+'/sessions/'+sid+'/auto-rollover';
 let info=await api(base);
 if(info.mode==='execution_round')return;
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
let scopedStatusRefresh=false;
setInterval(async()=>{
  if(document.hidden||scopedStatusRefresh||!state.groups.some(g=>g.sessionExecution==='scoped'))return;
  scopedStatusRefresh=true;
  const snapshot=state.groups;
  try{
    const {groups}=await api('/api/groups');
    const rows=await Promise.all(groups.map(g=>api('/api/groups/'+g.id+'/sessions').then(v=>[g.id,v.sessions])));
    if(state.groups!==snapshot)return;
    const oldGoal=(state.sessionLists.get(state.groupId)||[]).find(s=>s.id===state.sessionId)?.goalContinuity;
    state.groups=groups;state.sessionLists=new Map(rows);renderSidebar();void syncGroupNotifications();void syncRoleStatus();
    const selected=(state.sessionLists.get(state.groupId)||[]).find(s=>s.id===state.sessionId);
    if(selected)renderGoalContinuity(state.groupId,state.sessionId,selected.goalContinuity||null);
    const finishedGoal=selected?.goalContinuity&&['result_reported','needs_strategy','stopped'].includes(selected.goalContinuity.state)&&oldGoal?.updatedAt!==selected.goalContinuity.updatedAt;
    if(scopedGroup(state.groupId)&&state.viewReady&&!state.busy&&selected&&(['running','pending_approval'].includes(selected.status)||finishedGoal))await showSession();
  }catch{/* The next read can recover status without changing Core. */}
  finally{scopedStatusRefresh=false;}
},1800);
(async()=>{try{void api('/api/voice-input/settings').then(r=>voiceComposer.setSettings(r.settings)).catch(()=>{});void api('/api/live-voice/settings').then(r=>liveVoiceClient.setSettings(r.settings)).catch(()=>{});void api('/api/read-aloud/settings').then(r=>readAloudClient.setSettings(r.settings)).catch(()=>{});await refreshGroups();await refreshModels();await showSession();await restoreChat();}catch(e){toast(e.message);$('connectionText').textContent=e.message;}})();

// NoteScript opens within Nori; the sidebar and current chat stay available.
$('noteScriptMode').onclick=event=>{event.preventDefault();openSurface('page','NoteScript',content=>{
 const tabs=document.createElement('div');tabs.className='noteScriptTabs';tabs.setAttribute('role','tablist');
 const play=btn('Play','secondary compact',()=>show('play')),files=btn('ProjectFile','secondary compact',()=>show('files'));play.id='noteScriptPlayTab';files.id='noteScriptProjectFileTab';for(const button of [play,files])button.setAttribute('role','tab');tabs.append(play,files);
 const frame=document.createElement('iframe');frame.id='noteScriptFrame';frame.title='NoteScript Play';frame.src='/notescript/';
 const panel=document.createElement('section');panel.id='noteScriptProjectFiles';panel.className='noteScriptProjectFiles';panel.hidden=true;panel.setAttribute('role','tabpanel');
 const title=document.createElement('h3');title.textContent='ProjectFile';const hint=document.createElement('p');hint.className='hint';hint.textContent='โน้ต .md ใน Data/NoteScript/projects · ใช้เก็บต้นฉบับที่ Nori แต่งเมื่อไม่ได้ระบุตำแหน่งอื่น และเลือกเล่นได้จาก Play';
 const list=document.createElement('div');list.id='noteScriptProjectList';list.className='noteScriptProjectList';const status=document.createElement('p');status.id='noteScriptProjectStatus';status.className='hint';status.setAttribute('role','status');const preview=document.createElement('pre');preview.id='noteScriptProjectPreview';preview.className='noteScriptProjectPreview';preview.textContent='Select a project file to read.';let current=null,sequence=0;
 const refresh=btn('Refresh','secondary compact',()=>loadList()),remove=btn('Delete file','secondary compact',async()=>{const record=current;if(!record||!window.confirm('Delete '+record.name+' from ProjectFile? This cannot be undone.'))return;remove.disabled=true;try{await api('/notescript/v1/project-file/delete','POST',{name:record.name,sha256:record.sha256,confirm:true});current=null;preview.textContent='Project file deleted.';await loadList();frame.src='/notescript/';status.textContent='Deleted '+record.name;}catch(e){status.textContent=e.message;remove.disabled=false;}});
 refresh.id='noteScriptProjectRefresh';remove.id='noteScriptProjectDelete';remove.disabled=true;const actions=document.createElement('div');actions.className='workspaceActions';actions.append(refresh,remove);panel.append(title,hint,actions,status,list,preview);content.append(tabs,frame,panel);
 async function loadList(){const id=++sequence;try{const data=await api('/notescript/v1/projects');if(id!==sequence||!panel.isConnected)return;list.replaceChildren();for(const name of data.projects||[]){const b=btn(name,'secondary compact',()=>read(name));b.dataset.projectFile=name;list.append(b);}status.textContent=(data.projects||[]).length+' project file(s)';if(current&&!(data.projects||[]).includes(current.name)){current=null;remove.disabled=true;preview.textContent='Select a project file to read.';}}catch(e){if(panel.isConnected)status.textContent=e.message;}}
 async function read(name){const id=++sequence;current=null;remove.disabled=true;try{const d=await api('/notescript/v1/project-file?project='+encodeURIComponent(name));if(id!==sequence||!panel.isConnected)return;current=d;preview.textContent=d.markdown;remove.disabled=false;status.textContent=d.name+' · '+d.bytes+' bytes · Read-only';}catch(e){status.textContent=e.message;}}
 function show(tab){const playing=tab==='play';frame.hidden=!playing;panel.hidden=playing;play.setAttribute('aria-selected',String(playing));files.setAttribute('aria-selected',String(!playing));if(!playing)void loadList();}
 show('play');
});};
// NoteScript availability is metadata only; do not start its worker from the chat.
fetch("/notescript/status").then(r=>r.ok?r.json():null).then(s=>{const link=document.getElementById("noteScriptMode");if(link&&s?.available)link.hidden=false;}).catch(()=>{});
