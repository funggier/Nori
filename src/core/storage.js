import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createProfileMemory} from './profile-memory.js';
import {createExternalInbox} from './external-inbox.js';
import {storedToolOutcome} from './tool-outcome.js';
import {searchChatHistory} from './understanding/history.js';
import {groupToolPluginIds} from './plugins.js';
import {cortexAccess,assertCortexConfiguration} from './nori-cortex.js';
import {providerForModel} from './model-providers.js';
import {createRoleJournal,normalizeRoleConfiguration,resolveRoleContextWindows,resolveRoleToolAccess,resolveRoleAgentLimits,resolveRoleRenewalPercents} from './role-journal.js';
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
const defaultPluginEnabled=Object.freeze({OngoingUnderstanding:true,EpiWeave:true,ProviderImages:true,...trustedTools});
const defaultPluginPermissions=Object.freeze({OngoingUnderstanding:'allow',EpiWeave:'allow',ProviderImages:'ask',...trustedPermissions});
export const workspacePolicyFields=Object.freeze(['model','thinkMode','reasoningEffort','useTools','externalIntelligenceProvider','contextWindow','agentRoundLimit','agentToolCallLimit','agentRules','executionMode','roleConfiguration']);
const groupPolicyDefaults=()=>({revision:0,model:'',useTools:true,externalIntelligenceProvider:'none',thinkMode:'auto',
  reasoningEffort:defaultReasoningEffort,
  contextWindow:null,agentRoundLimit:null,agentToolCallLimit:null,agentRules:'',executionMode:'single',roleConfiguration:{mode:'unified'},
  autoRollover:{enabled:true,revision:0,thresholdPercent:85,model:''},
  updatedAt:now()});
const ensurePolicy = p => ({...groupPolicyDefaults(),...p,roleConfiguration:normalizeRoleConfiguration(p?.roleConfiguration),
  reasoningEffort:(p?.thinkMode!=='off'&&supportedReasoningEfforts([p?.reasoningEffort])[0])||defaultReasoningEffort,
  autoRollover:{...groupPolicyDefaults().autoRollover,...p?.autoRollover}});
const rolloverSettings = s => ({enabled:!Number.isInteger(s.autoRollover?.revision)||s.autoRollover.revision===0
  ? true:s.autoRollover?.enabled===true,
  revision:Number.isInteger(s.autoRollover?.revision)?s.autoRollover.revision:0,
  thresholdPercent:Number.isInteger(s.autoRollover?.thresholdPercent)&&s.autoRollover.thresholdPercent>=30&&s.autoRollover.thresholdPercent<=85?s.autoRollover.thresholdPercent:85,model:typeof s.autoRollover?.model==='string'?s.autoRollover.model:''});

export function createStore(baseDir,{coreManagedMemory=false,coreManagedContinuation=coreManagedMemory,onAssistantCommitted}={}) {
  const assistantCommitted=(gid,sid,message)=>{if(message.role==='assistant'&&['complete','milestone'].includes(message.status))try{onAssistantCommitted?.({gid,sid,...message});}catch{/* Speech playback is an optional side effect, not Chat persistence authority. */}};
  const data = path.resolve(baseDir);
  const groupsDir = path.join(data, 'SessionGroups');
  const globalDir = path.join(data, 'Global');
  fs.mkdirSync(groupsDir, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  const globalPath = path.join(globalDir, 'memory.json');
  const providerSettingsPath = path.join(globalDir, 'model-providers.json');
  const pluginDefaultsPath=path.join(globalDir,'plugin-defaults.json');
  const roleDefaultsPath=path.join(globalDir,'role-defaults.json'),roleJournals=new Map();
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
  const ownsContinuation=gid=>coreManagedContinuation||readJson(path.join(groupPath(gid),'group.json'))?.sessionExecution==='scoped';
  const policyFor=gid=>{
    const root=groupPath(gid),file=path.join(root,'workspace.json');
    if(fs.existsSync(file)){const policy=ensurePolicy(readJson(file));return ownsContinuation(gid)?{...policy,autoRollover:{...policy.autoRollover,enabled:true}}:policy;}
    // Non-destructive migration: capture the latest legacy Session settings
    // before old Sessions can be deleted. New Group policy is then durable.
    const directory=path.join(root,'Sessions');
    const sessions=fs.existsSync(directory)?
      fs.readdirSync(directory,{withFileTypes:true}).filter(e=>e.isDirectory())
        .map(e=>readJson(path.join(directory,e.name,'session.json'))).filter(Boolean)
        .sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))):[];
    const latest=sessions[0];
    let policy=ensurePolicy(latest?{
      model:clean(latest.model||'',200),useTools:latest.useTools!==false,
      thinkMode:['auto','on','off'].includes(latest.thinkMode)?latest.thinkMode:'auto',
      reasoningEffort:latest.reasoningEffort,
      contextWindow:latest.contextWindow||null,
      autoRollover:{...rolloverSettings(latest)}}:{});
    if(ownsContinuation(gid))policy={...policy,autoRollover:{...policy.autoRollover,enabled:true}};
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
      }else if(key==='executionMode'){
        if(!['single','parallel'].includes(value))throw httpError('Invalid Group execution mode');
        patch.executionMode=value;
      }else if(key==='roleConfiguration'){
        patch.roleConfiguration=normalizeRoleConfiguration(value,before.roleConfiguration);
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
  // Root identity is a Group-owned relation. Legacy Groups are not silently
  // migrated while the old Group-wide lifecycle is still the execution owner.
  const roleFor=(group,sid)=>group.rootSessionState==='ready'&&validId(group.rootSessionId)
    ?sid===group.rootSessionId?{sessionRole:'root',parentSessionId:null}:{sessionRole:'child',parentSessionId:group.rootSessionId}:{};
  // Runtime choices are independently owned only after explicit activation.
  // Group plugin access, rules and rollover policy remain Group-owned.
  const sessionPolicyFields=['model','thinkMode','reasoningEffort','useTools','externalIntelligenceProvider','contextWindow'];
  const scoped=group=>group.sessionExecution==='scoped';
  const snapshotPolicy=(policy,model,revision=0)=>({
    revision, ...Object.fromEntries(sessionPolicyFields.map(key=>[key,key==='model'?model:policy[key]]))
  });
  const ownPolicy=(group,session,defaults)=>{
    if(!scoped(group))return {...defaults,model:defaults.model||session.model};
    const own=session.sessionPolicy;
    if(!own||!Number.isSafeInteger(own.revision)||sessionPolicyFields.some(key=>!Object.hasOwn(own,key)))
      throw httpError('Scoped Session policy is missing or invalid',409);
    return {...defaults,...own};
  };
  const rootPolicy=(group,defaults)=>{
    const root=readJson(path.join(groupPath(group.id),'Sessions',group.rootSessionId,'session.json'));
    if(!root)throw httpError('Scoped root Session is missing',409);
    return ownPolicy(group,root,defaults);
  };
  const singleNativeModel=(defaults,root)=>root.externalIntelligenceProvider==='chatgpt-mcp'?(defaults.model||root.model):defaults.roleConfiguration.mode!=='unified'?defaults.roleConfiguration.understanding:root.model;
  const effectiveChildPolicy=(defaults,p,root,session)=>{
    if(!root)return p;
    if(defaults.executionMode!=='parallel'){const model=singleNativeModel(defaults,root);return {...p,model,
      externalIntelligenceProvider:'none',reasoningEffort:p.thinkMode==='off'?defaultReasoningEffort:p.model===model?p.reasoningEffort:session?.inheritedReasoningEffort?.model===model?session.inheritedReasoningEffort.value:defaults.model===model?defaults.reasoningEffort:defaults.roleConfiguration.mode!=='unified'?defaults.roleConfiguration.reasoningEfforts?.understanding||defaultReasoningEffort:root.reasoningEffort||defaultReasoningEffort};}
    return {...p,model:p.model||defaults.model||root.model,externalIntelligenceProvider:'none'};
  };
  const projectSession=(group,session,defaults)=>{
    const own=ownPolicy(group,session,defaults),child=scoped(group)&&session.id!==group.rootSessionId;
    const root=child?rootPolicy(group,defaults):null,managed=child&&group.roleWorkingSessionId===session.id&&session.coreRole==='working';
    const roleEffort=defaults.roleConfiguration.reasoningEfforts?.[defaults.roleConfiguration.mode==='split_all'?'working':'understanding']||defaultReasoningEffort;
    const roleContext=managed?resolveRoleContextWindows(defaults.roleConfiguration,{conversation:root.contextWindow,working:own.contextWindow}).working:null;
    const roleTools=managed?resolveRoleToolAccess(defaults.roleConfiguration,{conversation:root.useTools,working:own.useTools}).working:null;
    const roleLimits=managed?resolveRoleAgentLimits(defaults.roleConfiguration,defaults).working:null;
    const roleRenewal=managed?resolveRoleRenewalPercents(defaults.roleConfiguration,rolloverSettings(defaults).thresholdPercent).working:null;
    const p=managed&&defaults.roleConfiguration.mode!=='unified'
      ?{...own,model:defaults.roleConfiguration.mode==='split_all'?defaults.roleConfiguration.working:defaults.roleConfiguration.understanding,externalIntelligenceProvider:'none',reasoningEffort:roleEffort,thinkMode:roleEffort===defaultReasoningEffort?own.thinkMode:'auto',contextWindow:roleContext,useTools:roleTools,...roleLimits,autoRollover:{...own.autoRollover,thresholdPercent:roleRenewal}}
      :effectiveChildPolicy(defaults,own,root,session);
    const inherited=child&&!managed&&defaults.executionMode!=='parallel';
    const modelPolicy=child?{inherited,executionMode:defaults.executionMode,externalAllowed:false,mainExternal:root.externalIntelligenceProvider==='chatgpt-mcp',...(managed?{coreRole:'working'}:{})}:null;
    return {...session,model:p.model,provider:providerForModel(p.model),useTools:p.useTools,
      externalIntelligenceProvider:p.externalIntelligenceProvider||'none',thinkMode:p.thinkMode,
      reasoningEffort:p.reasoningEffort,contextWindow:p.contextWindow,autoRollover:p.autoRollover,
      ...(managed?{agentRoundLimit:p.agentRoundLimit,agentToolCallLimit:p.agentToolCallLimit}:{}),
      ...(modelPolicy?{modelPolicy}:{}),...(!child&&scoped(group)?{roleRoutingMode:defaults.roleConfiguration.mode}:{}),...roleFor(group,session.id)};
  };
  const materializeSession=(gid,id,dir,title,model,{handoff,after,status='idle',rootAllocation=null,externalIntelligenceProvider,coreRole}={})=>{
    const policy=policyFor(gid),group=readJson(path.join(groupPath(gid),'group.json'));
    const root=scoped(group)&&id!==group.rootSessionId?rootPolicy(group,policy):null;
    const selected=scoped(group)?clean(model,200)||policy.model||root?.model||'':policy.model||clean(model,200);
    if(root&&externalIntelligenceProvider==='chatgpt-mcp')throw httpError('ChatGPT-MCP is a Main/root external controller, not a Subagent provider',409);
    const channel=root?'none':externalIntelligenceProvider??policy.externalIntelligenceProvider;
    fs.mkdirSync(dir,{recursive:true});
    const s={id,groupId:gid,title:clean(title,160)||'New Session',provider:providerForModel(selected),model:selected,
      thinkMode:policy.thinkMode,useTools:policy.useTools,reasoningEffort:policy.reasoningEffort,contextWindow:policy.contextWindow,
      lastUsage:null,autoRollover:policy.autoRollover,createdAt:now(),
      updatedAt:after?new Date(Math.max(Date.now(),Date.parse(after)+1)).toISOString():now(),
      status,contextHandoffCount:Number.isSafeInteger(handoff?.contextHandoffCount)?handoff.contextHandoffCount:0,
      contextHandoffKeys:Array.isArray(handoff?.contextHandoffKeys)?handoff.contextHandoffKeys:[],
      ...(scoped(group)?{sessionPolicy:snapshotPolicy({...policy,externalIntelligenceProvider:channel,reasoningEffort:selected!==policy.model?defaultReasoningEffort:policy.reasoningEffort},selected)}:{}),
      ...(handoff?{handoff}:{}),...(rootAllocation?{rootAllocation}:{}),...(coreRole?{coreRole}:{})};
    fs.writeFileSync(path.join(dir,'messages.jsonl'),'');
    writeJson(path.join(dir,'checkpoint.json'),{status,updatedAt:now()});
    writeJson(path.join(dir,'session.json'),s);
    return s;
  };
  const externalInbox=createExternalInbox({sessionPath,getSession:(gid,sid)=>api.getSession(gid,sid),touchGroup});
  const api = {
    baseDir: data,...externalInbox,
    getRoleDefaults(){const saved=readJson(roleDefaultsPath,{revision:0,roleConfiguration:{mode:'unified'}});return {...saved,roleConfiguration:normalizeRoleConfiguration(saved.roleConfiguration)};},
    updateRoleDefaults({expectedRevision,roleConfiguration}={}){
      const before=this.getRoleDefaults();
      if(expectedRevision!==before.revision)throw httpError('Role defaults revision conflict',409);
      const next={revision:before.revision+1,roleConfiguration:normalizeRoleConfiguration(roleConfiguration,before.roleConfiguration),updatedAt:now()};
      writeJson(roleDefaultsPath,next);return next;
    },
    roleJournal(gid){const directory=groupPath(gid);if(!roleJournals.has(gid))roleJournals.set(gid,createRoleJournal(path.join(directory,'RoleExecution')));return roleJournals.get(gid);},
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
      const defaults=this.getPluginDefaults();
      const id = crypto.randomUUID(), dir = path.join(groupsDir, id);
      fs.mkdirSync(path.join(dir, 'Sessions'), { recursive: true });
      const g = { id, name, goal: clean(goal, 4000), createdAt: now(), updatedAt: now() };
      writeJson(path.join(dir, 'group.json'), g);
      writeJson(path.join(dir, 'understanding.json'), { revision: 0, summary: '', decisions: [], facts: [], nextSteps: [], updatedAt: now(), source: 'local' });
      writeJson(path.join(dir, 'plugins.json'), {revision:0,templateRevision:defaults.revision,enabled:{...defaults.enabled},permissions:{...defaults.permissions},updatedAt:now()});
      writeJson(path.join(dir, 'workspace.json'), {...groupPolicyDefaults(),roleConfiguration:this.getRoleDefaults().roleConfiguration});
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
      fs.rmSync(directory,{recursive:true,force:false,maxRetries:2,retryDelay:100});roleJournals.delete(gid);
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
    getWorkspace(gid){const policy=policyFor(gid);return scoped(this.getGroup(gid))?{...policy,externalIntelligenceProvider:'none'}:policy;},
    updateWorkspace(gid,{expectedRevision,...changes}={}){
      const before=policyFor(gid);
      if(expectedRevision!==before.revision)throw httpError('SessionGroup policy revision conflict',409);
      const patch=checkPolicyChanges(before,changes);
      const group=this.getGroup(gid);
      if(scoped(group)){
        if(patch.externalIntelligenceProvider==='chatgpt-mcp')throw httpError('ChatGPT-MCP is a Main/root external controller, not a Subagent default',409);
        const root=rootPolicy(group,before);
        if(root.externalIntelligenceProvider==='chatgpt-mcp'&&before.executionMode==='single'&&Object.hasOwn(patch,'model')&&patch.model!==before.model&&this.listSessions(gid).some(s=>s.sessionRole==='child'&&['running','pending_approval'].includes(s.status)))
          throw httpError('Wait for active Child Sessions before changing the shared native model',409);
        patch.externalIntelligenceProvider='none';
        if(patch.executionMode&&patch.executionMode!==before.executionMode&&this.listSessions(gid).some(s=>['running','pending_approval'].includes(s.status)))
          throw httpError('Change execution mode after current Sessions are idle',409);
      }
      if('autoRollover' in changes)throw httpError('Use autoRolloverEnabled for Group policy');
      if('autoRolloverEnabled' in changes){
        if(ownsContinuation(gid))throw httpError('Automatic Context continuation is managed by Nori Core and cannot be toggled',403);
        if(typeof changes.autoRolloverEnabled!=='boolean')
          throw httpError('Group Auto Rollover enabled must be boolean');
        patch.autoRollover={...before.autoRollover,
          enabled:changes.autoRolloverEnabled,
          revision:before.autoRollover.revision+1};
      }
      if('contextRenewalPercent' in changes){const percent=changes.contextRenewalPercent;if(!Number.isInteger(percent)||percent<30||percent>85)throw httpError('Context renewal percentage must be an integer 30-85');patch.autoRollover={...(patch.autoRollover??before.autoRollover),thresholdPercent:percent};if(ownsContinuation(gid))patch.autoRollover.enabled=true;patch.autoRollover.revision=before.autoRollover.revision+1;}const next={...before,...patch,revision:before.revision+1,updatedAt:now()};
      writeJson(path.join(groupPath(gid),'workspace.json'),next);touchGroup(gid);
      if(scoped(group)&&next.roleConfiguration.mode==='split_all'&&rootPolicy(group,next).externalIntelligenceProvider!=='chatgpt-mcp')this.ensureWorkingRoleSession(gid);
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
      const dir = path.join(groupPath(gid), 'Sessions'),policy=policyFor(gid),group=this.getGroup(gid);
      return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory())
        .map(x => readJson(path.join(dir, x.name, 'session.json'))).filter(Boolean)
        .map(s=>projectSession(group,s,policy))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    createSession(gid, title = 'New Session', model = '', {handoff,after,status='idle',externalIntelligenceProvider}={}) {
      const id=crypto.randomUUID(),root=groupPath(gid);
      const s=materializeSession(gid,id,path.join(root,'Sessions',id),title,model,{handoff,after,status,externalIntelligenceProvider});
      touchGroup(gid);
      return projectSession(readJson(path.join(root,'group.json')),s,policyFor(gid));
    },
    ensureWorkingRoleSession(gid){
      const root=groupPath(gid),file=path.join(root,'group.json'),group=readJson(file),policy=policyFor(gid);
      if(!scoped(group)||policy.roleConfiguration.mode==='unified')throw httpError('Working role requires a scoped split SessionGroup',409);
      if(!group.roleWorkingSessionId){group.roleWorkingSessionId=crypto.randomUUID();group.roleWorkingSessionState='pending';writeJson(file,group);}
      const id=group.roleWorkingSessionId;
      if(!validId(id))throw httpError('Invalid Working Core role identity',409);
      const destination=path.join(root,'Sessions',id),existing=readJson(path.join(destination,'session.json'));
      if(existing){
        if(existing.id!==id||existing.groupId!==gid||existing.coreRole!=='working')throw httpError('Working Core role identity mismatch',409);
      } else {
        if(group.roleWorkingSessionState==='ready')throw httpError('Working Core role Session record is missing',409);
        const stage=path.join(root,'.working-role-'+id+'-'+crypto.randomUUID());
        try{materializeSession(gid,id,stage,'Working',policy.roleConfiguration.mode==='split_all'?policy.roleConfiguration.working:policy.roleConfiguration.understanding,{coreRole:'working'});fs.renameSync(stage,destination);}
        finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
      }
      group.roleWorkingSessionState='ready';group.updatedAt=now();writeJson(file,group);
      return this.getSession(gid,id);
    },
    // Reserve a stable ID before creating an empty dedicated root. Never
    // guess an existing primary from its title, modification time or position.
    // The caller must explicitly invoke this migration only when Group idle.
    ensureRootSession(gid){
      const root=groupPath(gid),file=path.join(root,'group.json');
      const group=readJson(file);
      if(group.rootSessionState!=='ready'&&this.listSessions(gid).some(s=>['running','pending_approval'].includes(s.status)))
        throw httpError('Root allocation requires an idle SessionGroup',409);
      if(group.rootSessionId===undefined){
        group.rootSessionId=crypto.randomUUID();
        group.rootSessionState='pending';
        group.updatedAt=now();writeJson(file,group);
      }
      const id=group.rootSessionId;
      if(typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||
        !['pending','ready'].includes(group.rootSessionState))throw httpError('Invalid root allocation identity',409);
      const destination=path.join(root,'Sessions',id);
      if(group.rootSessionState==='ready'){
        const existing=readJson(path.join(destination,'session.json'));
        if(existing?.id!==id||existing.groupId!==gid)throw httpError('Root Session record is missing or mismatched',409);
        return this.getSession(gid,id);
      }
      if(fs.existsSync(destination)){
        const existing=readJson(path.join(destination,'session.json'));
        if(existing?.id!==id||existing.groupId!==gid||existing.rootAllocation!==id)
          throw httpError('Pending root allocation identity mismatch; existing Session retained',409);
      }else{
        // Stage outside the visible Sessions directory. Publication by same-
        // volume rename makes partial creation recoverable without overwrites.
        const stage=path.join(root,'.root-session-'+id+'-'+crypto.randomUUID());
        try{
          materializeSession(gid,id,stage,'Main','',{rootAllocation:id});
          fs.renameSync(stage,destination);
        }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
      }
      group.rootSessionState='ready';group.updatedAt=now();writeJson(file,group);
      return this.getSession(gid,id);
    },
    // Prepare every record first. The Group commit marker is written LAST;
    // a crash before it leaves legacy semantics intact and retry re-snapshots
    // the current effective policy. Never activate a Group with live work.
    activateSessionExecution(gid){
      const group=this.getGroup(gid);
      if(scoped(group))return group;
      if(group.rootSessionState!=='ready')throw httpError('Allocate the root Session first',409);
      this.ensureRootSession(gid);
      const sessions=this.listSessions(gid);
      if(sessions.some(s=>['running','pending_approval'].includes(s.status)))
        throw httpError('Scoped execution activation requires an idle SessionGroup',409);
      const defaults=policyFor(gid);
      for(const session of sessions){
        const file=path.join(sessionPath(gid,session.id),'session.json'),raw=readJson(file);
        writeJson(file,{...raw,sessionPolicy:snapshotPolicy(defaults,session.model)});
      }
      const next={...group,sessionExecution:'scoped',updatedAt:now()};
      writeJson(path.join(groupPath(gid),'group.json'),next);
      if(defaults.roleConfiguration.mode==='split_all'&&rootPolicy(next,defaults).externalIntelligenceProvider!=='chatgpt-mcp')this.ensureWorkingRoleSession(gid);
      return this.getGroup(gid);
    },
    // Operational continuation metadata is separate from chat history and
    // synthesized Understanding. The Session owns its lifetime and relocation.
    readGoalContinuity(gid,sid){return readJson(path.join(sessionPath(gid,sid),'goal-continuity.json'));},
    writeGoalContinuity(gid,sid,record){writeJson(path.join(sessionPath(gid,sid),'goal-continuity.json'),record);return record;},
    getSession(gid, sid) {
      const s=readJson(path.join(sessionPath(gid,sid),'session.json'));
      return projectSession(this.getGroup(gid),s,policyFor(gid));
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
      if(this.getGroup(gid).rootSessionId===sid)throw httpError('Root Session is removed only by deleting its SessionGroup',409);
      const directory=sessionPath(gid,sid);
      policyFor(gid); // Migrate legacy Group policy before deleting the last Session.
      const session=readJson(path.join(directory,'session.json'));
      if(session.coreRole==='working')throw httpError('Working Core role is removed only by deleting its SessionGroup',409);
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
      const group=this.getGroup(gid);
      if(scoped(group)){
        const defaults=policyFor(gid),before=ownPolicy(group,s,defaults);
        const requested=Object.fromEntries(sessionPolicyFields.filter(k=>Object.hasOwn(changes,k)).map(k=>[k,changes[k]]));
        if(sid!==group.rootSessionId){
          const root=rootPolicy(group,defaults);
          if(requested.externalIntelligenceProvider==='chatgpt-mcp')throw httpError('ChatGPT-MCP is a Main/root external controller, not a Subagent provider',409);
          if(s.coreRole==='working'&&group.roleWorkingSessionId===sid){
            if(Object.hasOwn(requested,'model')&&requested.model!==(defaults.roleConfiguration.mode==='split_conversation'?defaults.roleConfiguration.understanding:defaults.roleConfiguration.working))throw httpError('Set the Working model in Role Configuration',409);
            if(Object.hasOwn(requested,'reasoningEffort'))delete requested.reasoningEffort;
            const effective=projectSession(group,s,defaults);
            for(const key of ['contextWindow','useTools'])if(Object.hasOwn(requested,key)){if(requested[key]!==effective[key])throw httpError('Set the Working '+key+' in Role Configuration',409);delete requested[key];}
            delete requested.model;delete requested.externalIntelligenceProvider;
          }else if(defaults.executionMode!=='parallel'){
            const inherited=singleNativeModel(defaults,root);
            if(Object.hasOwn(requested,'model')&&requested.model!==inherited)throw httpError('Single Child inherits the shared native model',409);
            // Matching effective selection must not overwrite dormant Parallel model.
            delete requested.model;delete requested.externalIntelligenceProvider;
            if(Object.hasOwn(requested,'reasoningEffort')&&before.model!==inherited){
              s.inheritedReasoningEffort={model:inherited,value:validateReasoningEffort(requested.reasoningEffort,{think:(requested.thinkMode??before.thinkMode)!=='off'})};delete requested.reasoningEffort;
            }
          }
          if(before.externalIntelligenceProvider!=='none')requested.externalIntelligenceProvider='none';
        }else if((Object.hasOwn(requested,'model')&&requested.model!==before.model||Object.hasOwn(requested,'externalIntelligenceProvider')&&requested.externalIntelligenceProvider!==before.externalIntelligenceProvider)&&
          ((defaults.executionMode!=='parallel'&&defaults.roleConfiguration.mode==='unified')||Object.hasOwn(requested,'externalIntelligenceProvider')||before.externalIntelligenceProvider==='chatgpt-mcp')&&
          this.listSessions(gid).some(child=>child.id!==sid&&['running','pending_approval'].includes(child.status)))
          throw httpError('Wait for active Child Sessions before changing the inherited root model or channel',409);
        const patch=checkPolicyChanges(before,requested);
        if(Object.keys(patch).some(k=>before[k]!==patch[k])){
          const next={...before,...patch};
          s.sessionPolicy=snapshotPolicy(next,next.model,s.sessionPolicy.revision+1);
          for(const k of sessionPolicyFields)s[k]=next[k];
          s.provider=providerForModel(next.model);
        }
        if('title' in changes)s.title=clean(changes.title,160)||s.title;
        if('status' in changes)s.status=clean(changes.status,32);
        s.updatedAt=now();writeJson(f,s);touchGroup(gid);return this.getSession(gid,sid);
      }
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
      const session=this.getSession(gid,sid),policy=policyFor(gid),settings=rolloverSettings(policy);
      if(session.coreRole==='working'&&policy.roleConfiguration.mode!=='unified'&&this.getGroup(gid).roleWorkingSessionId===sid)return {...settings,thresholdPercent:resolveRoleRenewalPercents(policy.roleConfiguration,settings.thresholdPercent).working};
      return settings;
    },
    setAutoRolloverSettings(gid,sid,{expectedRevision,enabled,model,acknowledgedUnattended}={}){
      if(ownsContinuation(gid))throw httpError('Automatic Context continuation is managed by Nori Core and cannot be toggled',403);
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
      const next={...policy,autoRollover:{enabled,revision:previous.revision+1,thresholdPercent:previous.thresholdPercent,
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
        const {event,createdAt,toolName,status,actionId,attemptId,messageId,round,sequence,exitCode,source,intelligence,externalRequestId,summary,provider,model,operation,sourceSessionId,targetSessionId,childRequestId,assistantId}=item;
        const row={id:start,cursor:end,event,createdAt,toolName,status,actionId,attemptId,messageId,round,exitCode,...(Number.isSafeInteger(sequence)?{sequence}:{}),
          ...(source?{source}:{}),...(intelligence?{intelligence}:{}),
          ...(externalRequestId?{externalRequestId}:{}),...(summary?{summary}:{}),...(provider?{provider}:{}),...(model?{model}:{}),
          ...(event==='subagent_control'&&sourceSessionId===sid&&validId(targetSessionId)&&
            ['create','start','steer','pause','stop','wait','child_terminal'].includes(operation)?{
              operation,sourceSessionId,targetSessionId,...(validId(childRequestId)?{childRequestId}:{}),...(validId(assistantId)?{assistantId}:{})
            }:{})};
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
          touchGroup(gid);assistantCommitted(gid,sid,completed);
          return completed;
        }
      }
      return this.addMessage(gid,sid,'assistant',text,extras);
    },
    addMessage(gid, sid, role, content, extras = {}) {
      const dir = sessionPath(gid, sid);
      const m = { id: crypto.randomUUID(), role, content: String(content), createdAt: now(), ...extras };
      fs.appendFileSync(path.join(dir, 'messages.jsonl'), JSON.stringify(m) + '\n', 'utf8');
      touchGroup(gid);assistantCommitted(gid,sid,m);return m;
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
        ...(['ollama','openrouter','opencode','chatgpt','llamacpp'].includes(entry.provider)?{provider:entry.provider}:{}),
        ...(typeof entry.model==='string'&&entry.model.trim()?{model:clean(entry.model,200)}:{}),
        ...(entry.intelligence==='ChatGPT'?{intelligence:'ChatGPT'}:{}),
        ...(validId(entry.externalRequestId)?{externalRequestId:entry.externalRequestId}:{}),
        ...(entry.event==='subagent_control'&&entry.sourceSessionId===sid&&validId(entry.targetSessionId)&&
          ['create','start','steer','pause','stop','wait','child_terminal'].includes(entry.operation)?{
            operation:entry.operation,sourceSessionId:sid,targetSessionId:entry.targetSessionId,
            ...(validId(entry.childRequestId)?{childRequestId:entry.childRequestId}:{}),
            ...(validId(entry.assistantId)?{assistantId:entry.assistantId}:{})
          }:{}),
        ...(typeof entry.summary==='string'&&entry.summary.trim()?{summary:clean(entry.summary,1200)}:{}),
        ...(Number.isSafeInteger(entry.round)?{round:entry.round}:{}),
        ...(entry.event==='model_thinking'&&Number.isSafeInteger(entry.sequence)?{sequence:entry.sequence}:{}),
        ...(Number.isSafeInteger(entry.exitCode)?{exitCode:entry.exitCode}:{}),
        ...(storedToolOutcome(entry.outcome)?{outcome:storedToolOutcome(entry.outcome)}:{})};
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
    searchProfileMemory(gid,options){this.getGroup(gid);return profiles.search(gid,options)},
    updateGroupMemory(gid,payload){return profiles.group.update(gid,payload)},
    addGroupMemoryEvidence(gid,payload){return profiles.group.addEvidence(gid,payload)},
    reviewGroupMemoryEvidence(gid,payload){return profiles.group.reviewEvidence(gid,payload)},
    applyAutoGroupMemory(gid,revision,items){return profiles.group.applyAuto(gid,revision,items)},
    promoteGroupMemoryEvidence(gid,payload){return profiles.group.promoteEvidence(gid,payload)},
    groupMemoryHistory(gid){return profiles.group.history(gid)},
    groupMemoryRevision(gid,revision){return profiles.group.revision(gid,revision)},
    verifyGroupMemory(gid){return profiles.group.verify(gid)},
    // A template is copied once on Group creation; it never authorizes a
    // current Group tool call. Runtime brokers still read getPluginAccess.
    getPluginDefaults(){
      const record=readJson(pluginDefaultsPath,null);
      if(!record)return cortexAccess({revision:0,enabled:{...defaultPluginEnabled},permissions:{...defaultPluginPermissions},updatedAt:null},coreManagedMemory);
      if(!Number.isSafeInteger(record.revision)||record.revision<1||!record.enabled||typeof record.enabled!=='object'||Array.isArray(record.enabled)||!record.permissions||typeof record.permissions!=='object'||Array.isArray(record.permissions)||
        Object.entries(record.enabled).some(([id,value])=>!/^[a-zA-Z0-9_-]{1,96}$/.test(id)||typeof value!=='boolean')||
        Object.entries(record.permissions).some(([id,value])=>!groupToolPluginIds.includes(id)||!['ask','allow'].includes(value)))
        throw httpError('Plugin defaults template cannot be verified',503);
      return cortexAccess({...record,enabled:{ProviderImages:true,...record.enabled},permissions:{ProviderImages:'ask',...record.permissions}},coreManagedMemory);
    },
    updatePluginDefaults(pluginId,{enabled,permission,expectedRevision,acknowledgedRisk=false}={}){
      assertCortexConfiguration(pluginId,coreManagedMemory);
      if(typeof pluginId!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(pluginId))throw httpError('Invalid plugin ID');
      if(enabled===undefined&&permission===undefined)throw httpError('No Plugin default change was supplied');
      if(enabled!==undefined&&typeof enabled!=='boolean')throw httpError('enabled must be boolean');
      if(permission!==undefined){
        if(!groupToolPluginIds.includes(pluginId))throw httpError('Unknown Plugin permission scope',404);
        if(!['ask','allow'].includes(permission))throw httpError('Permission must be ask or allow');
        if(permission==='allow'&&acknowledgedRisk!==true)throw httpError('Allow All requires risk acknowledgement',403);
      }
      const current=this.getPluginDefaults();
      if(current.revision!==expectedRevision)throw httpError('Plugin defaults revision conflict',409);
      const next={...current,revision:current.revision+1,
        enabled:enabled===undefined?current.enabled:{...current.enabled,[pluginId]:enabled},
        permissions:permission===undefined?current.permissions:{...current.permissions,[pluginId]:permission},updatedAt:now()};
      writeJson(pluginDefaultsPath,next);return next;
    },
    getPluginAccess(gid) {
      const record=readJson(path.join(groupPath(gid), 'plugins.json'), { revision: 0, enabled: {}, permissions: {}, updatedAt: null });
      if(Number.isSafeInteger(record.templateRevision)&&record.templateRevision>=0)
        return cortexAccess({...record,enabled:{ProviderImages:true,...(record.enabled||{})},permissions:{ProviderImages:'ask',...(record.permissions||{})}},coreManagedMemory);
      // Legacy Group behavior is preserved, never re-read the editable template.
      return cortexAccess({ ...record, enabled: {...defaultPluginEnabled,...(record.enabled||{})}, permissions: {...defaultPluginPermissions,...(record.permissions||{})} },coreManagedMemory);
    },
    setPluginAccess(gid, pluginId, enabled, expectedRevision) {
      assertCortexConfiguration(pluginId,coreManagedMemory);
      if (typeof pluginId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(pluginId)) throw httpError('Invalid plugin ID');
      if (typeof enabled !== 'boolean') throw httpError('enabled must be boolean');
      const file = path.join(groupPath(gid), 'plugins.json');
      const current = this.getPluginAccess(gid);
      if (current.revision !== expectedRevision) throw httpError('Plugin access revision conflict', 409);
      const next = { ...current, revision: current.revision + 1, enabled: { ...current.enabled, [pluginId]: enabled }, updatedAt: now() };
      writeJson(file, next); touchGroup(gid); return next;
    },
    setPluginPermission(gid, pluginId, permission, expectedRevision, acknowledgedRisk = false) {
      assertCortexConfiguration(pluginId,coreManagedMemory);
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
      assertCortexConfiguration(pluginId,coreManagedMemory);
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
