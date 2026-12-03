import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createProfileMemory} from './profile-memory.js';
import {tailMessages,pageMessages as readMessagePage,messageById as readMessageById,contextWindow as readContextWindow,reverseMessages} from './message-pages.js';

const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27,40}$/i.test(id);
const now = () => new Date().toISOString();
const clean = (value, max = 400) => String(value ?? '').trim().slice(0, max);
const readJson = (file, fallback = null) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8'); fs.renameSync(tmp, file); }
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
};
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const rolloverSettings = s => ({enabled:s.autoRollover?.enabled===true,
  revision:Number.isInteger(s.autoRollover?.revision)?s.autoRollover.revision:0,
  thresholdPercent:85,model:typeof s.autoRollover?.model==='string'?s.autoRollover.model:''});

export function createStore(baseDir) {
  const data = path.resolve(baseDir);
  const groupsDir = path.join(data, 'SessionGroups');
  const globalDir = path.join(data, 'Global');
  fs.mkdirSync(groupsDir, { recursive: true });
  fs.mkdirSync(globalDir, { recursive: true });
  const globalPath = path.join(globalDir, 'memory.json');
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
      writeJson(path.join(dir, 'plugins.json'), { revision: 0, enabled: {}, permissions: {}, updatedAt: now() });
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
    listSessions(gid) {
      const dir = path.join(groupPath(gid), 'Sessions');
      return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory())
        .map(x => readJson(path.join(dir, x.name, 'session.json'))).filter(Boolean)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    createSession(gid, title = 'New Session', model = '') {
      const id = crypto.randomUUID(), dir = path.join(groupPath(gid), 'Sessions', id);
      fs.mkdirSync(dir, { recursive: true });
      const s = { id, groupId: gid, title: clean(title, 160) || 'New Session', provider: 'ollama', model: clean(model, 200), thinkMode: 'auto', useTools: true, contextWindow: null, lastUsage: null, autoRollover:{enabled:false,revision:0,thresholdPercent:85,model:''}, createdAt: now(), updatedAt: now(), status: 'idle' };
      writeJson(path.join(dir, 'session.json'), s);
      fs.writeFileSync(path.join(dir, 'messages.jsonl'), '');
      writeJson(path.join(dir, 'checkpoint.json'), { status: 'idle', updatedAt: now() });
      touchGroup(gid); return s;
    },
    getSession(gid, sid) { return readJson(path.join(sessionPath(gid, sid), 'session.json')); },
    // An explicit, user-approved handoff creates a clean Session. It does NOT
    // duplicate conversation, checkpoint, approvals or prior Tool execution.
    createHandoffSession(gid,sourceId,{title,summary='',taskId=null,taskRevision=null,provenance=null,automatic=false}={}) {
      const source=this.getSession(gid,sourceId);
      if(typeof summary!=='string'||summary.length>4000)throw httpError('Handoff summary must be text (up to 4000 characters)');
      if(automatic&&(source.autoRollover?.enabled!==true||source.useTools!==false||taskId))
        throw httpError('Automatic rollover is not authorized or is linked to a Task',409);
      const newSession=this.createSession(gid,title||('ต่อจาก '+source.title),source.model);
      const file=path.join(sessionPath(gid,newSession.id),'session.json');
      newSession.thinkMode=source.thinkMode||'auto';
      newSession.useTools=source.useTools!==false;
      newSession.contextWindow=source.contextWindow||null;
      if(automatic)newSession.autoRollover={...rolloverSettings(source),revision:0};
      newSession.handoff={sourceSessionId:sourceId,sourceTitle:source.title,
        summary:summary.trim(),taskId,taskRevision,createdAt:now(),confirmedBy:automatic?'operator_prior_opt_in':'operator',
        ...(provenance?{provenance}:{})};
      // Invalidate the source revision so two rapid confirmed requests cannot
      // produce two successor Sessions using the same stale confirmation.
      const sourceFile=path.join(sessionPath(gid,sourceId),'session.json');
      source.lastHandoffAt=now();
      if(automatic){
        const previous=rolloverSettings(source);
        source.autoRollover={...previous,enabled:false,revision:previous.revision+1};
      }
      source.updatedAt=new Date(Math.max(Date.now(),Date.parse(source.updatedAt)+1)).toISOString();
      writeJson(sourceFile,source);
      newSession.updatedAt=new Date(Math.max(Date.now(),Date.parse(source.updatedAt)+1)).toISOString();
      writeJson(file,newSession);
      return newSession;
    },
    recordContextUsage(gid,sid,usage) {
      if(!usage||!Number.isInteger(usage.promptTokens)||usage.promptTokens<0||
        !Number.isInteger(usage.completionTokens)||usage.completionTokens<0)
        throw httpError('Invalid Ollama context usage');
      const file=path.join(sessionPath(gid,sid),'session.json'),s=readJson(file);
      s.lastUsage={promptTokens:usage.promptTokens,completionTokens:usage.completionTokens,
        model:clean(usage.model,200),at:now(),source:'ollama_native'};
      s.updatedAt=now();writeJson(file,s);
      return s.lastUsage;
    },
    deleteSession(gid,sid) {
      const directory=sessionPath(gid,sid);
      const session=readJson(path.join(directory,'session.json'));
      fs.rmSync(directory,{recursive:true,force:false,maxRetries:2,retryDelay:100});
      touchGroup(gid);
      return {deleted:true,groupId:gid,sessionId:sid,sessionTitle:session.title};
    },
    updateSession(gid, sid, changes) {
      const f = path.join(sessionPath(gid, sid), 'session.json');
      const s = readJson(f);
      if ('model' in changes) s.model = clean(changes.model, 200);
      if ('contextWindow' in changes) {
        const value=changes.contextWindow;
        if(value!==null && (!Number.isInteger(value)||value<1024||value>262144))
          throw httpError('contextWindow must be null or 1024–262144 tokens');
        s.contextWindow=value;
        if(value===null&&s.autoRollover?.enabled){
          const previous=rolloverSettings(s);
          s.autoRollover={...previous,enabled:false,revision:previous.revision+1};
        }
      }
      if ('useTools' in changes) {
        if (typeof changes.useTools !== 'boolean') throw httpError('useTools must be boolean');
        s.useTools = changes.useTools;
        if(changes.useTools===true&&s.autoRollover?.enabled){
          const previous=rolloverSettings(s);
          s.autoRollover={...previous,enabled:false,revision:previous.revision+1};
        }
      }
      if ('thinkMode' in changes) {
        if (!['auto', 'on', 'off'].includes(changes.thinkMode)) throw httpError('Invalid thinking mode');
        s.thinkMode = changes.thinkMode;
      }
      if ('title' in changes) s.title = clean(changes.title, 160) || s.title;
      if ('status' in changes) s.status = clean(changes.status, 32);
      s.updatedAt = now(); writeJson(f, s); touchGroup(gid); return s;
    },
    autoRolloverSettings(gid,sid){return rolloverSettings(this.getSession(gid,sid));},
    setAutoRolloverSettings(gid,sid,{expectedRevision,enabled,model,acknowledgedUnattended}={}){
      if(typeof enabled!=='boolean')throw httpError('enabled must be boolean');
      if(model!==undefined&&(typeof model!=='string'||model.length>200))
        throw httpError('Invalid rollover model');
      const file=path.join(sessionPath(gid,sid),'session.json'),s=readJson(file);
      const previous=rolloverSettings(s);
      if(expectedRevision!==previous.revision)throw httpError('Auto Rollover settings revision conflict',409);
      if(s.status!=='idle')throw httpError('Finish the current Chat before changing Auto Rollover',409);
      if(enabled){
        if(acknowledgedUnattended!==true)throw httpError('Explicit opt-in acknowledgment required',403);
        if(s.useTools!==false||!Number.isInteger(s.contextWindow)||s.contextWindow<1024)
          throw httpError('Auto Rollover requires Tools OFF and a configured Context Window',409);
        if(s.handoff?.taskId||this.sessionHasAgentActivity(gid,sid))
          throw httpError('Auto Rollover cannot be enabled for a Session with Tasks or Tool history',409);
      }
      s.autoRollover={enabled,revision:previous.revision+1,thresholdPercent:85,
        model:model===undefined?previous.model:model.trim()};
      s.updatedAt=now();writeJson(file,s);touchGroup(gid);
      return rolloverSettings(s);
    },
    sessionHasAgentActivity(gid,sid){
      const dir=sessionPath(gid,sid),journal=path.join(dir,'agent-events.jsonl');
      if(fs.existsSync(journal)&&fs.statSync(journal).size>0)return true;
      for(const m of reverseMessages(path.join(dir,'messages.jsonl')))
        if(Array.isArray(m.agentTrace)&&m.agentTrace.length>0)return true;
      return false;
    },
    getCheckpoint(gid,sid){
      return readJson(path.join(sessionPath(gid,sid),'checkpoint.json'),null);
    },
    getAutoRolloverStatus(gid,sid){
      const session=this.getSession(gid,sid);
      const successor=this.listSessions(gid).find(x=>
        x.handoff?.sourceSessionId===sid&&
        x.handoff?.provenance?.kind==='model_generated_opt_in_auto');
      const record=readJson(path.join(sessionPath(gid,sid),'auto-rollover-status.json'),
        {state:'idle',updatedAt:null});
      if(successor)return {...record,state:'completed',successorSessionId:successor.id};
      if(['pending','running'].includes(record.state)&&record.processId!==process.pid)
        return {...record,state:'interrupted',error:'Previous Nori process ended; no automatic retry'};
      return record;
    },
    writeAutoRolloverStatus(gid,sid,status){
      if(!['pending','running','completed','skipped','failed','interrupted'].includes(status?.state))
        throw httpError('Invalid Auto Rollover status');
      const record={...status,processId:process.pid,updatedAt:now()};
      writeJson(path.join(sessionPath(gid,sid),'auto-rollover-status.json'),record);
      return record;
    },
    messages(gid, sid, limit = 200) {
      return tailMessages(path.join(sessionPath(gid,sid),'messages.jsonl'),
       Math.min(Math.max(Number.isInteger(limit)?limit:200,1),500));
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
        status:String(entry.status||'').slice(0,80),actionId:String(entry.actionId||'').slice(0,100)};
      fs.appendFileSync(path.join(dir,'agent-events.jsonl'),JSON.stringify(safe)+'\n','utf8');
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
      return { ...record, enabled: record.enabled || {}, permissions: record.permissions || {} };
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
      if (!['LocalComputer','OngoingUnderstanding','CreativeApps','WebAccess','EpiWeave'].includes(pluginId)) throw httpError('Unknown Plugin permission scope', 404);
      if (!['ask', 'allow'].includes(permission)) throw httpError('Permission must be ask or allow');
      if (permission === 'allow' && acknowledgedRisk !== true) throw httpError('Allow All requires risk acknowledgement', 403);
      const file = path.join(groupPath(gid), 'plugins.json');
      const current = this.getPluginAccess(gid);
      if (current.revision !== expectedRevision) throw httpError('Plugin access revision conflict', 409);
      const next = { ...current, revision: current.revision + 1, permissions: { ...current.permissions, [pluginId]: permission }, updatedAt: now() };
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