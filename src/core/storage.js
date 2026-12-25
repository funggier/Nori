import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createProfileMemory} from './profile-memory.js';
import {searchChatHistory} from './understanding/history.js';
import {groupToolPluginIds} from './plugins.js';
import {providerForModel} from './model-providers.js';
import {defaultReasoningEffort,supportedReasoningEfforts,validateReasoningEffort} from './reasoning-effort.js';
import {tailMessages,pageMessages as readMessagePage,messageById as readMessageById,contextWindow as readContextWindow,reverseMessages,messagesAfter} from './message-pages.js';

const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27,40}$/i.test(id);
const now = () => new Date().toISOString();
const clean = (value, max = 400) => String(value ?? '').trim().slice(0, max);
const readJson = (file, fallback = null) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
const writeJson = (file, data, options='utf8') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', options); fs.renameSync(tmp, file); }
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
};
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
// Explicit local operator opt-in. Per-Group choices (including opt-outs) win.
// A trusted Agent can use host/editor/web tools without per-call UI approval;
// this does NOT grant Windows privileges or make external content an instruction.
const trustedAgent=process.env.NORI_TRUSTED_AGENT==='1';
const trustedTools=trustedAgent?{LocalComputer:true,CreativeApps:true,WebAccess:true}:{};
const trustedPermissions=trustedAgent?{LocalComputer:'allow',CreativeApps:'allow',WebAccess:'allow'}:{};
const defaultPluginEnabled=Object.freeze({OngoingUnderstanding:true,EpiWeave:true,...trustedTools});
const defaultPluginPermissions=Object.freeze({OngoingUnderstanding:'allow',EpiWeave:'allow',...trustedPermissions});
export const workspacePolicyFields=Object.freeze(['model','thinkMode','reasoningEffort','useTools','externalIntelligenceProvider','contextWindow','agentRoundLimit','agentToolCallLimit','agentRules']);
const groupPolicyDefaults=()=>({revision:0,model:'',useTools:true,externalIntelligenceProvider:'none',thinkMode:'auto',
  reasoningEffort:defaultReasoningEffort,
  contextWindow:null,agentRoundLimit:null,agentToolCallLimit:null,agentRules:'',
  autoRollover:{enabled:true,revision:0,thresholdPercent:85,model:''},
  updatedAt:now()});
const ensurePolicy = p => ({...groupPolicyDefaults(),...p,
  reasoningEffort:(p?.thinkMode!=='off'&&supportedReasoningEfforts([p?.reasoningEffort])[0])||defaultReasoningEffort,
  autoRollover:{...groupPolicyDefaults().autoRollover,...p?.autoRollover}});
const rolloverSettings = s => ({enabled:!Number.isInteger(s.autoRollover?.revision)||s.autoRollover.revision===0
  ? true:s.autoRollover?.enabled===true,
  revision:Number.isInteger(s.autoRollover?.revision)?s.autoRollover.revision:0,
  thresholdPercent:85,model:typeof s.autoRollover?.model==='string'?s.autoRollover.model:''});

export function createStore(baseDir) {
  const data = path.resolve(baseDir);
  const groupsDir = path.join(data, 'SessionGroups');
  const globalDir = path.join(data, 'Global');
  fs.mkdirSync(groupsDir, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  const globalPath = path.join(globalDir, 'memory.json');
  const providerSettingsPath = path.join(globalDir, 'model-providers.json');
  const searxngSettingsPath=path.join(data,'Plugins','SearXNG','settings.json');
  if (!fs.existsSync(globalPath)) writeJson(globalPath, { revision: 0, preferences: '', notes: '', updatedAt: now() });
  const groupPath = id => {
    if (!validId(id)) throw httpError('Invalid group ID');
    const p = path.join(groupsDir, id);
    if (!fs.existsSync(path.join(p, 'group.json'))) throw httpError('SessionGroup not found', 404);
    return p;
  };
  const profiles=createProfileMemory({baseDir:data,groupPath});
  const sessionPath = (gid, sid) => {
    if (!validId(sid)) throw httpError('Invalid session ID');
    const p = path.join(groupPath(gid), 'Sessions', sid);
    if (!fs.existsSync(path.join(p, 'session.json'))) throw httpError('Session not found', 404);
    return p;
  };
  const policyFor=gid=>{
    const root=groupPath(gid),file=path.join(root,'workspace.json');
    if(fs.existsSync(file))return ensurePolicy(readJson(file));
    // Non-destructive migration: capture the latest legacy Session settings
    // before old Sessions can be deleted. New Group policy is then durable.
    const directory=path.join(root,'Sessions');
    const sessions=fs.existsSync(directory)?
      fs.readdirSync(directory,{withFileTypes:true}).filter(e=>e.isDirectory())
        .map(e=>readJson(path.join(directory,e.name,'session.json'))).filter(Boolean)
        .sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))):[];
    const latest=sessions[0];
    const policy=ensurePolicy(latest?{
      model:clean(latest.model||'',200),useTools:latest.useTools!==false,
      thinkMode:['auto','on','off'].includes(latest.thinkMode)?latest.thinkMode:'auto',
      reasoningEffort:latest.reasoningEffort,
      contextWindow:latest.contextWindow||null,
      autoRollover:{...rolloverSettings(latest)}}:{});
    writeJson(file,policy);
    return policy;
  };
  const checkPolicyChanges=(before,changes)=>{
    const patch={};
    for(const key of workspacePolicyFields){
      if(!(key in changes))continue;
      const value=changes[key];
      if(key==='model'){
        if(typeof value!=='string'||value.length>200)throw httpError('Invalid Group model');
        patch.model=value.trim();
      }else if(key==='thinkMode'){
        if(!['auto','on','off'].includes(value))throw httpError('Invalid Group thinking mode');
        patch.thinkMode=value;
      }else if(key==='reasoningEffort'){
        patch.reasoningEffort=validateReasoningEffort(value,{think:(patch.thinkMode??before.thinkMode)!=='off'});
      }else if(key==='useTools'){
        if(typeof value!=='boolean')throw httpError('Group useTools must be boolean');
        patch.useTools=value;
      }else if(key==='externalIntelligenceProvider'){
        if(!['none','chatgpt-mcp'].includes(value))throw httpError('Invalid External Intelligence provider');
        patch.externalIntelligenceProvider=value;
      }else if(key==='contextWindow'){
        if(value!==null&&(!Number.isInteger(value)||value<1024||value>262144))
          throw httpError('Group contextWindow must be null or 1024-262144');
        patch.contextWindow=value;
      }else if(key==='agentRoundLimit'||key==='agentToolCallLimit'){
        if(value!==null&&(!Number.isSafeInteger(value)||value<1))
          throw httpError('Group '+key+' must be null or a positive safe integer');
        patch[key]=value;
      }else if(key==='agentRules'){
        if(typeof value!=='string'||value.length>4000)throw httpError('Group rules must be 0-4000 characters');
        patch.agentRules=value.trim();
      }
    }
    if(!Object.hasOwn(patch,'reasoningEffort')&&(patch.thinkMode==='off'||
      (Object.hasOwn(patch,'model')&&patch.model!==before.model)))
      patch.reasoningEffort=defaultReasoningEffort;
    return patch;
  };
  const touchGroup = gid => {
    const f = path.join(groupPath(gid), 'group.json');
    const g = readJson(f); g.updatedAt = now(); writeJson(f, g);
  };
  // A newly constructed store has no live process to own prior in-flight
  // operations. Mark them interrupted; never re-run side effects on startup.
  for(const group of fs.readdirSync(groupsDir,{withFileTypes:true}).filter(e=>e.isDirectory())){
    const sessions=path.join(groupsDir,group.name,'Sessions');
    if(!fs.existsSync(sessions))continue;
    for(const item of fs.readdirSync(sessions,{withFileTypes:true}).filter(e=>e.isDirectory())){
      const file=path.join(sessions,item.name,'session.json');
      if(!fs.existsSync(file))continue;
      const session=readJson(file);
      if(['running','pending_approval'].includes(session?.status)){
        session.status='interrupted';session.updatedAt=now();writeJson(file,session);
        writeJson(path.join(sessions,item.name,'checkpoint.json'),{status:'interrupted',reason:'Nori Core restarted; in-flight work requires inspection, not automatic replay',updatedAt:now()});
      }
    }
  }
  const api = {
    baseDir: data,
    readSearxngSettings(){return readJson(searxngSettingsPath,{revision:0});},
    writeSearxngSettings(settings){writeJson(searxngSettingsPath,settings,{encoding:'utf8',mode:0o600,flag:'wx'});},
    readModelProviderSettings(){return readJson(providerSettingsPath,{revision:0});},
    writeModelProviderSettings(settings){
      writeJson(providerSettingsPath,settings,{encoding:'utf8',mode:0o600,flag:'wx'});
    },
    listGroups() {
      return fs.readdirSync(groupsDir, { withFileTypes: true }).filter(x => x.isDirectory())
        .map(x => readJson(path.join(groupsDir, x.name, 'group.json'))).filter(Boolean)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    createGroup(name, goal = '') {
      name = clean(name, 100); if (!name) throw httpError('Group name is required');
      const id = crypto.randomUUID(), dir = path.join(groupsDir, id);
      fs.mkdirSync(path.join(dir, 'Sessions'), { recursive: true });
      const g = { id, name, goal: clean(goal, 4000), createdAt: now(), updatedAt: now() };
      writeJson(path.join(dir, 'group.json'), g);
      writeJson(path.join(dir, 'understanding.json'), { revision: 0, summary: '', decisions: [], facts: [], nextSteps: [], updatedAt: now(), source: 'local' });
      writeJson(path.join(dir, 'plugins.json'), { revision: 0, enabled: {...defaultPluginEnabled}, permissions: {...defaultPluginPermissions}, updatedAt: now() });
      writeJson(path.join(dir, 'workspace.json'), groupPolicyDefaults());
      writeJson(path.join(dir, 'continuity.json'), {revision:0,summary:'',recent:[],updatedAt:now()});
      return g;
    },
    getGroup(id) { return readJson(path.join(groupPath(id), 'group.json')); },
    deleteGroup(gid) {
      const directory=groupPath(gid);
      const group=readJson(path.join(directory,'group.json'));
      const sessionCount=fs.existsSync(path.join(directory,'Sessions'))
        ? fs.readdirSync(path.join(directory,'Sessions'),{withFileTypes:true}).filter(e=>e.isDirectory()).length : 0;
      // The Core must close this group's SQLite connection and check that
      // no in-flight work exists before calling this synchronous deletion.
      fs.rmSync(directory,{recursive:true,force:false,maxRetries:2,retryDelay:100});
      return {deleted:true,groupId:gid,groupName:group.name,sessionCount};
    },
    updateGroup(id, data) {
      const file = path.join(groupPath(id), 'group.json');
      const g = readJson(file);
      if ('name' in data) { g.name = clean(data.name, 100); if (!g.name) throw httpError('Group name is required'); }
      if ('goal' in data) g.goal = clean(data.goal, 4000);
      g.updatedAt = now(); writeJson(file, g); return g;
    },
    getGroupContinuity(gid){
      return readJson(path.join(groupPath(gid),'continuity.json'),{
        revision:0,summary:'',nextSteps:[],recent:[],updatedAt:null});
    },
    recordGroupTurn(gid,{sessionId,userSessionId,userMessage,assistantMessage,toolActivity=false,taskId=null}={}){
      const session=this.getSession(gid,sessionId);
      if(!userMessage||userMessage.role!=='user'||!assistantMessage||
        assistantMessage.role!=='assistant'||assistantMessage.status!=='complete')
        throw httpError('Cannot checkpoint incomplete Group Chat');
      const old=this.getGroupContinuity(gid);
      if(old.recent.some(t=>t.assistantId===assistantMessage.id))return old;
      // Preserve user-reported goals and AI answers as *unverified history*.
      // This file is outside Sessions and survives deletion of EVERY Session.
      const entry={sessionId:session.id,sessionTitle:session.title,userId:userMessage.id,
        ...(userSessionId&&userSessionId!==sessionId?{userSessionId}:{}),
        assistantId:assistantMessage.id,userExcerpt:clean(userMessage.content,1600),
        assistantExcerpt:clean(assistantMessage.content,1500),
        toolActivity:!!toolActivity,taskId:taskId||null,
        at:assistantMessage.createdAt,verified:false};
      const next={...old,revision:old.revision+1,recent:[...(old.recent||[]),entry].slice(-12),
        updatedAt:now()};
      writeJson(path.join(groupPath(gid),'continuity.json'),next);
      touchGroup(gid);
      return next;
    },
    updateGroupContinuity(gid,{expectedRevision,summary,nextSteps,model,sourceMessageIds}={}){
      const old=this.getGroupContinuity(gid);
      if(expectedRevision!==old.revision)throw httpError('Group continuity revision conflict',409);
      if(typeof summary!=='string'||summary.length>6000||
        !Array.isArray(nextSteps)||nextSteps.length>12||
        nextSteps.some(x=>typeof x!=='string'||x.length>300))
        throw httpError('Invalid Group continuity summary');
      const next={...old,revision:old.revision+1,summary:summary.trim(),
        nextSteps:nextSteps.map(x=>x.trim()).filter(Boolean),
        summaryProvenance:{kind:'ai_generated_unverified',model:clean(model,200),
          sourceMessageIds:Array.isArray(sourceMessageIds)&&sourceMessageIds.length<=24&&
            sourceMessageIds.every(validId)?[...sourceMessageIds]:
            (old.recent||[]).slice(-12).map(x=>x.assistantId)},
        updatedAt:now()};
      writeJson(path.join(groupPath(gid),'continuity.json'),next);touchGroup(gid);
      return next;
    },
    getWorkspace(gid){return policyFor(gid);},
    updateWorkspace(gid,{expectedRevision,...changes}={}){
      const before=policyFor(gid);
      if(expectedRevision!==before.revision)throw httpError('SessionGroup policy revision conflict',409);
      const patch=checkPolicyChanges(before,changes);
      if('autoRollover' in changes)throw httpError('Use autoRolloverEnabled for Group policy');
      if('autoRolloverEnabled' in changes){
        if(typeof changes.autoRolloverEnabled!=='boolean')
          throw httpError('Group Auto Rollover enabled must be boolean');
        patch.autoRollover={...before.autoRollover,
          enabled:changes.autoRolloverEnabled,
          revision:before.autoRollover.revision+1};
      }
      const next={...before,...patch,revision:before.revision+1,updatedAt:now()};
      writeJson(path.join(groupPath(gid),'workspace.json'),next);touchGroup(gid);
      return next;
    },
    // Core may synchronize UI controls in any Session, but they are Group rules.
    applyWorkspace(gid,changes={}){
      const before=policyFor(gid);
      const patch=checkPolicyChanges(before,changes),keys=Object.keys(patch);
      if(!keys.length||keys.every(k=>before[k]===patch[k]))return before;
      const next={...before,...patch,revision:before.revision+1,updatedAt:now()};
      writeJson(path.join(groupPath(gid),'workspace.json'),next);touchGroup(gid);
      return next;
    },
    listSessions(gid) {
      const dir = path.join(groupPath(gid), 'Sessions'),policy=policyFor(gid);
      return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory())
        .map(x => readJson(path.join(dir, x.name, 'session.json'))).filter(Boolean)
        .map(s=>({...s,model:policy.model||s.model,provider:providerForModel(policy.model||s.model),
          useTools:policy.useTools,externalIntelligenceProvider:policy.externalIntelligenceProvider||'none',thinkMode:policy.thinkMode,reasoningEffort:policy.reasoningEffort,
          contextWindow:policy.contextWindow,autoRollover:policy.autoRollover}))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    createSession(gid, title = 'New Session', model = '', {handoff,after,status='idle'}={}) {
      const policy=policyFor(gid);
      const id = crypto.randomUUID(), dir = path.join(groupPath(gid), 'Sessions', id);
      fs.mkdirSync(dir, { recursive: true });
      const selected=policy.model||clean(model,200);
      const s = { id, groupId: gid, title: clean(title, 160) || 'New Session', provider:providerForModel(selected), model:selected, thinkMode: policy.thinkMode, useTools: policy.useTools,
        reasoningEffort:policy.reasoningEffort,contextWindow:policy.contextWindow,lastUsage:null,autoRollover:policy.autoRollover,
        createdAt:now(),updatedAt:after?new Date(Math.max(Date.now(),Date.parse(after)+1)).toISOString():now(),
        status,contextHandoffCount:Number.isSafeInteger(handoff?.contextHandoffCount)?handoff.contextHandoffCount:0,
        contextHandoffKeys:Array.isArray(handoff?.contextHandoffKeys)?handoff.contextHandoffKeys:[],...(handoff?{handoff}:{}) };
      fs.writeFileSync(path.join(dir, 'messages.jsonl'), '');
      writeJson(path.join(dir, 'checkpoint.json'), { status, updatedAt: now() });
      // Publish the metadata, including a handoff if present, as a single-file commit.
      writeJson(path.join(dir, 'session.json'), s);
      touchGroup(gid); return s;
    },
    getSession(gid, sid) {
      const s=readJson(path.join(sessionPath(gid,sid),'session.json')),p=policyFor(gid);
      return {...s,model:p.model||s.model,provider:providerForModel(p.model||s.model),useTools:p.useTools,externalIntelligenceProvider:p.externalIntelligenceProvider||'none',thinkMode:p.thinkMode,
        reasoningEffort:p.reasoningEffort,contextWindow:p.contextWindow,autoRollover:p.autoRollover};
    },
    // An explicit, user-approved handoff creates a clean Session. It does NOT
    // duplicate conversation, checkpoint, approvals or prior Tool execution.
    createHandoffSession(gid,sourceId,{title,summary='',taskId=null,taskRevision=null,provenance=null,automatic=false}={}) {
      const source=this.getSession(gid,sourceId);
      if(typeof summary!=='string'||summary.length>4000)throw httpError('Handoff summary must be text (up to 4000 characters)');
      const liveTask=provenance?.kind==='live_task_continuation',liveCore=provenance?.kind==='live_core_continuation';
      const liveContinuation=liveTask||liveCore;
      if(automatic&&(!rolloverSettings(source).enabled||
        (taskId&&!liveTask)||(!taskId&&liveTask)||
        (liveContinuation&&source.status!=='running')))
        throw httpError('Automatic rollover is not authorized for this Session',409);
      const handoffKey='session:'+crypto.randomUUID();
      const keys=Array.isArray(source.contextHandoffKeys)?source.contextHandoffKeys:[];
      source.contextHandoffKeys=[...keys,handoffKey].slice(-1000);
      source.contextHandoffCount=(Number.isSafeInteger(source.contextHandoffCount)?source.contextHandoffCount:0)+1;
      const handoff={sourceSessionId:sourceId,sourceTitle:source.title,
        summary:summary.trim(),taskId,taskRevision,createdAt:now(),confirmedBy:automatic?'automatic_safety_policy':'operator',
        contextHandoffCount:source.contextHandoffCount,contextHandoffKeys:source.contextHandoffKeys,
        ...(provenance?{provenance}:{})};
      // Invalidate the source revision so two rapid confirmed requests cannot
      // produce two successor Sessions using the same stale confirmation.
      const sourceFile=path.join(sessionPath(gid,sourceId),'session.json');
      source.lastHandoffAt=now();
      // Group policy is unaffected by rollover; only this old Session's
      // one-time source handoff marker prevents duplicate processing.
      source.updatedAt=new Date(Math.max(Date.now(),Date.parse(source.updatedAt)+1)).toISOString();
      writeJson(sourceFile,source);
      try{return this.createSession(gid,title||('ต่อจาก '+source.title),source.model,{handoff,after:source.updatedAt,status:liveContinuation?'running':'idle'});}
      catch(error){
        source.contextHandoffCount=Math.max(0,source.contextHandoffCount-1);
        source.contextHandoffKeys=keys;
        source.updatedAt=now();writeJson(sourceFile,source);throw error;
      }
    },
    rollbackHandoff(gid,sourceId,successorId){
      const successor=this.getSession(gid,successorId);
      if(successor.handoff?.sourceSessionId!==sourceId)throw httpError('Session handoff does not match its source',409);
      const sourceFile=path.join(sessionPath(gid,sourceId),'session.json');
      if(fs.existsSync(sourceFile)){
        const source=readJson(sourceFile),key=successor.handoff.contextHandoffKeys?.at(-1);
        if(key&&Array.isArray(source.contextHandoffKeys)&&source.contextHandoffKeys.includes(key)){
          source.contextHandoffKeys=source.contextHandoffKeys.filter(item=>item!==key);
          source.contextHandoffCount=Math.max(0,(source.contextHandoffCount||0)-1);
          source.updatedAt=now();writeJson(sourceFile,source);touchGroup(gid);
        }
      }
      return this.deleteSession(gid,successorId);
    },
    recordContextHandoff(gid,sid,key){
      if(typeof key!=='string'||!key.trim()||key.length>240)throw httpError('Invalid Context handoff key');
      const file=path.join(sessionPath(gid,sid),'session.json'),session=readJson(file);
      const keys=Array.isArray(session.contextHandoffKeys)?session.contextHandoffKeys:[];
      if(keys.includes(key))return {count:Number.isSafeInteger(session.contextHandoffCount)?session.contextHandoffCount:keys.length,duplicate:true};
      session.contextHandoffKeys=[...keys,key].slice(-1000);
      session.contextHandoffCount=(Number.isSafeInteger(session.contextHandoffCount)?session.contextHandoffCount:0)+1;
      session.updatedAt=now();writeJson(file,session);touchGroup(gid);
      return {count:session.contextHandoffCount,duplicate:false};
    },
    recordLiveContext(gid,sid,usage){
      const file=path.join(sessionPath(gid,sid),'session.json'),s=readJson(file);
      if(!usage||typeof usage!=='object'||Array.isArray(usage)||typeof usage.model!=='string'||!usage.model.trim())
        throw httpError('Invalid live Context snapshot');
      s.lastContext={...usage,recordedAt:now()};
      writeJson(file,s);
      return s.lastContext;
    },
    recordContextUsage(gid,sid,usage) {
      if(!usage||!Number.isInteger(usage.promptTokens)||usage.promptTokens<0||
        !Number.isInteger(usage.completionTokens)||usage.completionTokens<0)
        throw httpError('Invalid model context usage');
      const file=path.join(sessionPath(gid,sid),'session.json'),s=readJson(file);
      s.lastUsage={promptTokens:usage.promptTokens,completionTokens:usage.completionTokens,
        model:clean(usage.model,200),at:now(),source:providerForModel(usage.model)+'_native',
        ...(validId(usage.messageId)?{messageId:usage.messageId}:{})};
      s.updatedAt=now();writeJson(file,s);
      return s.lastUsage;
    },
    deleteSession(gid,sid) {
      const directory=sessionPath(gid,sid);
      policyFor(gid); // Migrate legacy Group policy before deleting the last Session.
      const session=readJson(path.join(directory,'session.json'));
      fs.rmSync(directory,{recursive:true,force:false,maxRetries:2,retryDelay:100});
      touchGroup(gid);
      return {deleted:true,groupId:gid,sessionId:sid,sessionTitle:session.title};
    },
    bindAutomaticTask(gid,sid,taskId){
      if(!validId(taskId))throw httpError('Invalid Task ID');
      const file=path.join(sessionPath(gid,sid),'session.json'),session=readJson(file);
      session.automaticTaskId=taskId;session.updatedAt=now();
      writeJson(file,session);
    },
    updateSession(gid, sid, changes) {
      const f = path.join(sessionPath(gid, sid), 'session.json');
      const s = readJson(f);
      if ('model' in changes) {
        s.model=clean(changes.model,200);
        s.provider=providerForModel(s.model);
      }
      if ('contextWindow' in changes) {
        const value=changes.contextWindow;
        if(value!==null && (!Number.isInteger(value)||value<1024||value>262144))
          throw httpError('contextWindow must be null or 1024–262144 tokens');
        s.contextWindow=value;

      }
      if ('useTools' in changes) {
        if (typeof changes.useTools !== 'boolean') throw httpError('useTools must be boolean');
        s.useTools = changes.useTools;

      }
      if ('thinkMode' in changes) {
        if (!['auto', 'on', 'off'].includes(changes.thinkMode)) throw httpError('Invalid thinking mode');
        s.thinkMode = changes.thinkMode;
      }
      s.reasoningEffort=this.applyWorkspace(gid,changes).reasoningEffort;
      if ('title' in changes) s.title = clean(changes.title, 160) || s.title;
      if ('status' in changes) s.status = clean(changes.status, 32);
      s.updatedAt = now();writeJson(f,s);touchGroup(gid);return this.getSession(gid,sid);
    },
    autoRolloverSettings(gid,sid){
      this.getSession(gid,sid);
      return rolloverSettings(policyFor(gid));
    },
    setAutoRolloverSettings(gid,sid,{expectedRevision,enabled,model,acknowledgedUnattended}={}){
      if(typeof enabled!=='boolean')throw httpError('enabled must be boolean');
      if(model!==undefined&&(typeof model!=='string'||model.length>200))
        throw httpError('Invalid rollover model');
      const s=this.getSession(gid,sid),policy=policyFor(gid);
      const previous=rolloverSettings(policy);
      if(expectedRevision!==previous.revision)throw httpError('Group Auto Rollover settings revision conflict',409);
      if(s.status!=='idle')throw httpError('Finish the current Chat before changing Auto Rollover',409);
      if(enabled){
        // The user may re-enable this policy even if this Session currently
        // cannot roll over. Runtime eligibility enforces Task/Tool safety.
        // v0.23 defaults to automatic, so a new approval modal is unnecessary.
      }
      const next={...policy,autoRollover:{enabled,revision:previous.revision+1,thresholdPercent:85,
        model:model===undefined?previous.model:model.trim()},revision:policy.revision+1,updatedAt:now()};
      writeJson(path.join(groupPath(gid),'workspace.json'),next);touchGroup(gid);
      return rolloverSettings(next);
    },
    sessionHasAgentActivity(gid,sid){
      const dir=sessionPath(gid,sid),journal=path.join(dir,'agent-events.jsonl');
      if(fs.existsSync(journal)&&fs.statSync(journal).size>0)return true;
      for(const m of reverseMessages(path.join(dir,'messages.jsonl')))
        if(Array.isArray(m.agentTrace)&&m.agentTrace.length>0)return true;
      return false;
    },
    taskOwnsSessionTools(gid,sid,taskId,actions){
      const dir=sessionPath(gid,sid),journal=path.join(dir,'agent-events.jsonl'),transcript=path.join(dir,'messages.jsonl');
      const successfulReceipts=new Set(actions.filter(action=>action.status==='succeeded')
        .map(action=>action.externalActionId).filter(validId));
      const covered=event=>!['success','unchanged'].includes(event.status)||
        successfulReceipts.has(event.actionId)||(event.readOnly===true&&event.journaled!==true);
      const maxBytes=2*1024*1024;
      try{
        if(fs.existsSync(journal)){
          if(fs.statSync(journal).size>maxBytes)return false;
          for(const line of fs.readFileSync(journal,'utf8').split(/\r?\n/)){
            if(!line)continue;
            const event=JSON.parse(line);
            if(!['tool_result','tool_proposed'].includes(event.event))continue;
            if(!event.taskId&&(event.event==='tool_proposed'||event.readOnly===true))continue;
            if(event.taskId!==taskId||!covered(event))return false;
          }
        }
        if(fs.statSync(transcript).size>maxBytes)return false;
        for(const message of reverseMessages(transcript)){
          if(message.agentTrace?.length&&
            (message.taskId!==taskId||!message.agentTrace.every(covered)))return false;
        }
        return true;
      }catch{return false;}
    },
    getCheckpoint(gid,sid){
      return readJson(path.join(sessionPath(gid,sid),'checkpoint.json'),null);
    },
    getAutoRolloverStatus(gid,sid){
      const session=this.getSession(gid,sid);
      const successor=this.listSessions(gid).find(x=>
        x.handoff?.sourceSessionId===sid&&
        (['model_generated_opt_in_auto','model_generated_guarded_auto'].includes(x.handoff?.provenance?.kind)||
         (['live_task_continuation','live_core_continuation'].includes(x.handoff?.provenance?.kind)&&this.getCheckpoint(gid,sid)?.successorSessionId===x.id)));
      const record=readJson(path.join(sessionPath(gid,sid),'auto-rollover-status.json'),
        {state:'idle',updatedAt:null});
      if(successor)return {...record,state:'completed',successorSessionId:successor.id};
      if(['checking','pending','running'].includes(record.state)&&record.processId!==process.pid)
        return {...record,state:'interrupted',error:'Previous Nori process ended; no automatic retry'};
      return record;
    },
    writeAutoRolloverStatus(gid,sid,status){
      if(!['idle','checking','pending','running','completed','skipped','failed','interrupted'].includes(status?.state))
        throw httpError('Invalid Auto Rollover status');
      const record={...status,processId:process.pid,updatedAt:now()};
      writeJson(path.join(sessionPath(gid,sid),'auto-rollover-status.json'),record);
      return record;
    },
    messages(gid, sid, limit = 200) {
      return tailMessages(path.join(sessionPath(gid,sid),'messages.jsonl'),
       Math.min(Math.max(Number.isInteger(limit)?limit:200,1),500));
    },
    searchChatHistory(gid,options){
      return searchChatHistory({...options,sessions:this.listSessions(gid),
        readMessages:sid=>reverseMessages(path.join(sessionPath(gid,sid),'messages.jsonl'))});
    },
    attachmentReferenced(gid,id){
      for(const session of this.listSessions(gid)){
        const file=path.join(sessionPath(gid,session.id),'messages.jsonl');
        if(!fs.existsSync(file))continue;
        for(const message of reverseMessages(file))
          if(message.attachments?.some(item=>item.id===id))return true;
      }
      return false;
    },
    messagePage(gid,sid,options={}){
      return readMessagePage(path.join(sessionPath(gid,sid),'messages.jsonl'),options);
    },
    contextWindow(gid,sid,options={}){
      return readContextWindow(path.join(sessionPath(gid,sid),'messages.jsonl'),options);
    },
    messageById(gid,sid,id){
      return readMessageById(path.join(sessionPath(gid,sid),'messages.jsonl'),id);
    },
    messagesAfter(gid,sid,after,limit){
      return messagesAfter(path.join(sessionPath(gid,sid),'messages.jsonl'),after,limit);
    },
    activityPage(gid,sid,{before=null,after=null,limit=60}={}){
      const file=path.join(sessionPath(gid,sid),'agent-events.jsonl');
      if(!Number.isInteger(limit)||limit<1||limit>100||
        [before,after].some(value=>value!==null&&(!Number.isSafeInteger(value)||value<0))||
        (before!==null&&after!==null))throw httpError('Invalid activity page');
      if(!fs.existsSync(file))return {events:[],hasMore:false};
      const items=[];
      let count=0;
      for(const {item,start,end} of reverseMessages(file,{after:after??0,before,withOffsets:true})){
        const {event,createdAt,toolName,status,actionId,attemptId,messageId,round,exitCode,source,intelligence,externalRequestId,summary,provider,model}=item;
        const row={id:start,cursor:end,event,createdAt,toolName,status,actionId,attemptId,messageId,round,exitCode,
          ...(source?{source}:{}),...(intelligence?{intelligence}:{}),
          ...(externalRequestId?{externalRequestId}:{}),...(summary?{summary}:{}),...(provider?{provider}:{}),...(model?{model}:{})};
        count++;
        if(after===null){
          if(count>limit)break;
          items.push(row);
        }else items[(count-1)%limit]=row;
      }
      const events=after===null?items.reverse():
        Array.from({length:Math.min(count,limit)},(_,i)=>items[(count-i-1)%limit]);
      return {events,hasMore:count>limit};
    },
    completeAssistantMessage(gid,sid,content,extras={}){
      const dir=sessionPath(gid,sid),file=path.join(dir,'messages.jsonl'),text=String(content);
      const ticketId=extras.chatTicketId,attemptId=extras.chatAttemptId;
      if(validId(ticketId)&&validId(attemptId)&&fs.existsSync(file)){
        const lines=fs.readFileSync(file,'utf8').split(/\r?\n/);
        for(let index=lines.length-1;index>=0;index--){
          if(!lines[index])continue;
          let previous;
          try{previous=JSON.parse(lines[index]);}catch{continue;}
          if(previous.role!=='assistant'||previous.status!=='milestone'||
            previous.chatTicketId!==ticketId||previous.chatAttemptId!==attemptId||previous.content!==text)continue;
          const attachments=[...(Array.isArray(previous.attachments)?previous.attachments:[]),
            ...(Array.isArray(extras.attachments)?extras.attachments:[])];
          const uniqueAttachments=[...new Map(attachments.map(item=>[
            item?.id||JSON.stringify(item),item])).values()];
          const completed={...previous,...extras,id:previous.id,role:'assistant',content:text,
            createdAt:previous.createdAt,...(uniqueAttachments.length?{attachments:uniqueAttachments}:{})};
          lines[index]=JSON.stringify(completed);
          const temporary=file+'.'+crypto.randomUUID()+'.tmp';
          try{fs.writeFileSync(temporary,lines.join('\n'),'utf8');fs.renameSync(temporary,file);}
          finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
          touchGroup(gid);
          return completed;
        }
      }
      return this.addMessage(gid,sid,'assistant',text,extras);
    },
    addMessage(gid, sid, role, content, extras = {}) {
      const dir = sessionPath(gid, sid);
      const m = { id: crypto.randomUUID(), role, content: String(content), createdAt: now(), ...extras };
      fs.appendFileSync(path.join(dir, 'messages.jsonl'), JSON.stringify(m) + '\n', 'utf8');
      touchGroup(gid); return m;
    },
    appendAgentEvent(gid,sid,entry) {
      const dir=sessionPath(gid,sid);
      const safe={createdAt:now(),event:String(entry.event||'unknown').slice(0,80),
        toolName:String(entry.toolName||'').slice(0,150),
        status:String(entry.status||'').slice(0,80),actionId:String(entry.actionId||'').slice(0,100),
        ...(validId(entry.taskId)?{taskId:entry.taskId}:{}),...(entry.readOnly?{readOnly:true}:{}),
        ...(validId(entry.attemptId)?{attemptId:entry.attemptId}:{}),
        ...(validId(entry.messageId)?{messageId:entry.messageId}:{}),
        ...(entry.source==='chatgpt-mcp'?{source:'chatgpt-mcp'}:{}),
        ...(['ollama','openrouter','opencode','chatgpt'].includes(entry.provider)?{provider:entry.provider}:{}),
        ...(typeof entry.model==='string'&&entry.model.trim()?{model:clean(entry.model,200)}:{}),
        ...(entry.intelligence==='ChatGPT'?{intelligence:'ChatGPT'}:{}),
        ...(validId(entry.externalRequestId)?{externalRequestId:entry.externalRequestId}:{}),
        ...(typeof entry.summary==='string'&&entry.summary.trim()?{summary:clean(entry.summary,1200)}:{}),
        ...(Number.isSafeInteger(entry.round)?{round:entry.round}:{}),
        ...(Number.isSafeInteger(entry.exitCode)?{exitCode:entry.exitCode}:{})};
      const file=path.join(dir,'agent-events.jsonl');
      const fd=fs.openSync(file,'a+');
      try{
        let offset=fs.fstatSync(fd).size;
        if(offset){
          const last=Buffer.alloc(1);
          fs.readSync(fd,last,0,1,offset-1);
          if(last[0]!==10){fs.writeSync(fd,'\n');offset++;}
        }
        const line=JSON.stringify(safe)+'\n';
        fs.writeFileSync(fd,line);
        return {...safe,id:offset,cursor:offset+Buffer.byteLength(line)};
      }finally{fs.closeSync(fd);}
    },
    setCheckpoint(gid, sid, value) {
      const f = path.join(sessionPath(gid, sid), 'checkpoint.json');
      writeJson(f, { ...value, updatedAt: now() });
    },
    // Global Memory (legacy path preserved) and independent per-Group Memory
    // share bounded, checksum-protected revision history.
    getGlobal(){return profiles.global.read()},
    updateGlobal(payload){return profiles.global.update(payload)},
    globalMemoryHistory(){return profiles.global.history()},
    globalMemoryRevision(revision){return profiles.global.revision(revision)},
    verifyGlobalMemory(){return profiles.global.verify()},
    addGlobalMemoryEvidence(payload){return profiles.global.addEvidence(payload)},
    reviewGlobalMemoryEvidence(payload){return profiles.global.reviewEvidence(payload)},
    applyAutoGlobalMemory(revision,items){return profiles.global.applyAuto(revision,items)},
    getGroupMemory(gid){return profiles.group.read(gid)},
    updateGroupMemory(gid,payload){return profiles.group.update(gid,payload)},
    addGroupMemoryEvidence(gid,payload){return profiles.group.addEvidence(gid,payload)},
    reviewGroupMemoryEvidence(gid,payload){return profiles.group.reviewEvidence(gid,payload)},
    applyAutoGroupMemory(gid,revision,items){return profiles.group.applyAuto(gid,revision,items)},
    promoteGroupMemoryEvidence(gid,payload){return profiles.group.promoteEvidence(gid,payload)},
    groupMemoryHistory(gid){return profiles.group.history(gid)},
    groupMemoryRevision(gid,revision){return profiles.group.revision(gid,revision)},
    verifyGroupMemory(gid){return profiles.group.verify(gid)},
    getPluginAccess(gid) {
      const record=readJson(path.join(groupPath(gid), 'plugins.json'), { revision: 0, enabled: {}, permissions: {}, updatedAt: null });
      return { ...record, enabled: {...defaultPluginEnabled,...(record.enabled||{})}, permissions: {...defaultPluginPermissions,...(record.permissions||{})} };
    },
    setPluginAccess(gid, pluginId, enabled, expectedRevision) {
      if (typeof pluginId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(pluginId)) throw httpError('Invalid plugin ID');
      if (typeof enabled !== 'boolean') throw httpError('enabled must be boolean');
      const file = path.join(groupPath(gid), 'plugins.json');
      const current = this.getPluginAccess(gid);
      if (current.revision !== expectedRevision) throw httpError('Plugin access revision conflict', 409);
      const next = { ...current, revision: current.revision + 1, enabled: { ...current.enabled, [pluginId]: enabled }, updatedAt: now() };
      writeJson(file, next); touchGroup(gid); return next;
    },
    setPluginPermission(gid, pluginId, permission, expectedRevision, acknowledgedRisk = false) {
      if (!groupToolPluginIds.includes(pluginId)) throw httpError('Unknown Plugin permission scope', 404);
      if (!['ask', 'allow'].includes(permission)) throw httpError('Permission must be ask or allow');
      if (permission === 'allow' && acknowledgedRisk !== true) throw httpError('Allow All requires risk acknowledgement', 403);
      const file = path.join(groupPath(gid), 'plugins.json');
      const current = this.getPluginAccess(gid);
      if (current.revision !== expectedRevision) throw httpError('Plugin access revision conflict', 409);
      const next = { ...current, revision: current.revision + 1, permissions: { ...current.permissions, [pluginId]: permission }, updatedAt: now() };
      writeJson(file, next); touchGroup(gid); return next;
    },
    setPluginMode(gid, pluginId, mode, expectedRevision, acknowledgedRisk = false) {
      if (!groupToolPluginIds.includes(pluginId)) throw httpError('Unknown Plugin mode scope', 404);
      if (!['off', 'ask', 'allow'].includes(mode)) throw httpError('Mode must be off, ask or allow');
      if (mode === 'allow' && acknowledgedRisk !== true) throw httpError('Allow All requires risk acknowledgement', 403);
      const file = path.join(groupPath(gid), 'plugins.json');
      const current = this.getPluginAccess(gid);
      if (current.revision !== expectedRevision) throw httpError('Plugin access revision conflict', 409);
      const enabled = mode !== 'off';
      const next = {
        ...current,
        revision: current.revision + 1,
        enabled: { ...current.enabled, [pluginId]: enabled },
        permissions: enabled ? { ...current.permissions, [pluginId]: mode } : current.permissions,
        updatedAt: now()
      };
      writeJson(file, next); touchGroup(gid); return next;
    },
    getUnderstanding(gid) { return readJson(path.join(groupPath(gid), 'understanding.json')); },
    updateUnderstanding(gid, payload) {
      const f = path.join(groupPath(gid), 'understanding.json');
      const old = readJson(f);
      if (payload.expectedRevision !== old.revision) throw httpError('Understanding revision conflict', 409);
      const strings = x => Array.isArray(x) ? x.slice(0, 80).map(y => clean(y, 2000)).filter(Boolean) : [];
      const data = {
        revision: old.revision + 1, summary: clean(payload.summary, 16000),
        decisions: strings(payload.decisions), facts: strings(payload.facts),
        nextSteps: strings(payload.nextSteps), source: clean(payload.source || 'local', 80), updatedAt: now()
      };
      writeJson(f, data); touchGroup(gid); return data;
    }
  };
  return api;
}
