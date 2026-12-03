import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createProfileMemory} from './profile-memory.js';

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
      const s = { id, groupId: gid, title: clean(title, 160) || 'New Session', provider: 'ollama', model: clean(model, 200), thinkMode: 'auto', useTools: true, contextWindow: null, lastUsage: null, createdAt: now(), updatedAt: now(), status: 'idle' };
      writeJson(path.join(dir, 'session.json'), s);
      fs.writeFileSync(path.join(dir, 'messages.jsonl'), '');
      writeJson(path.join(dir, 'checkpoint.json'), { status: 'idle', updatedAt: now() });
      touchGroup(gid); return s;
    },
    getSession(gid, sid) { return readJson(path.join(sessionPath(gid, sid), 'session.json')); },
    // An explicit, user-approved handoff creates a clean Session. It does NOT
    // duplicate conversation, checkpoint, approvals or prior Tool execution.
    createHandoffSession(gid,sourceId,{title,summary='',taskId=null,taskRevision=null}={}) {
      const source=this.getSession(gid,sourceId);
      if(typeof summary!=='string'||summary.length>4000)throw httpError('Handoff summary must be text (up to 4000 characters)');
      const newSession=this.createSession(gid,title||('ต่อจาก '+source.title),source.model);
      const file=path.join(sessionPath(gid,newSession.id),'session.json');
      newSession.thinkMode=source.thinkMode||'auto';
      newSession.useTools=source.useTools!==false;
      newSession.contextWindow=source.contextWindow||null;
      newSession.handoff={sourceSessionId:sourceId,sourceTitle:source.title,
        summary:summary.trim(),taskId,taskRevision,createdAt:now(),confirmedBy:'operator'};
      // Invalidate the source revision so two rapid confirmed requests cannot
      // produce two successor Sessions using the same stale confirmation.
      const sourceFile=path.join(sessionPath(gid,sourceId),'session.json');
      source.lastHandoffAt=now();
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
      }
      if ('useTools' in changes) {
        if (typeof changes.useTools !== 'boolean') throw httpError('useTools must be boolean');
        s.useTools = changes.useTools;
      }
      if ('thinkMode' in changes) {
        if (!['auto', 'on', 'off'].includes(changes.thinkMode)) throw httpError('Invalid thinking mode');
        s.thinkMode = changes.thinkMode;
      }
      if ('title' in changes) s.title = clean(changes.title, 160) || s.title;
      if ('status' in changes) s.status = clean(changes.status, 32);
      s.updatedAt = now(); writeJson(f, s); touchGroup(gid); return s;
    },
    messages(gid, sid, limit = 200) {
      const f = path.join(sessionPath(gid, sid), 'messages.jsonl');
      const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean);
      return lines.slice(-Math.min(Math.max(limit, 1), 500)).map(line => JSON.parse(line));
    },
    messageById(gid, sid, messageId) {
      if(typeof messageId!=='string'||!/^[0-9a-f-]{36}$/i.test(messageId))
        throw Object.assign(new Error('Invalid message ID'),{status:400});
      const f=path.join(sessionPath(gid,sid),'messages.jsonl');
      const source=fs.readFileSync(f,'utf8');
      // Search from newest backwards. Preserve provenance even after >500 turns.
      let end=source.length;
      while(end>0){
        if(source.charCodeAt(end-1)===10)end--;
        const start=source.lastIndexOf('\n',end-1)+1;
        if(start>=end)break;
        const line=source.slice(start,end);
        if(line.includes(messageId)){
          const item=JSON.parse(line);
          if(item.id===messageId)return item;
        }
        end=start;
      }
      return null;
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