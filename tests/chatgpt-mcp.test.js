import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createChatGPTMcpProvider } from '../src/core/chatgpt-mcp/provider.js';
import { createStore } from '../src/core/storage.js';
import { createApp } from '../src/server.js';
import { listenFetchSafe } from './helpers/fetch-safe-port.mjs';

const groupId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const requestHeaders = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream'
};

function fixture({ enabled = true, permission = 'allow', externalIntelligenceProvider = 'chatgpt-mcp', brokerForOverride = null } = {}) {
  const events = [];
  const saves = [];
  const reviews = [];
  const prepared = [];
  const executed = [];
  const group = { id: groupId, name: 'P-Agent-Nori', goal: 'Develop Nori' };
  const session = { id: sessionId, title: 'ChatGPT bridge', status: 'idle' };
  const store = {
    getGroup: id => id === groupId ? group : null,
    getWorkspace: () => ({ externalIntelligenceProvider }),
    listGroups: () => [group],
    listSessions: id => id === groupId ? [session] : [],
    getSession: (gid, sid) => gid === groupId && sid === sessionId ? session : null,
    messages: () => [
      { id: 'm1', role: 'user', content: 'Inspect the Nori Core', createdAt: '2026-12-21T00:00:00.000Z' },
      { id: 'm2', role: 'assistant', content: 'I inspected the Core.', thinking: 'PRIVATE MODEL THINKING', reasoningDetails: [{ secret: true }], createdAt: '2026-12-21T00:01:00.000Z' }
    ],
    activityPage: () => ({ events: [] }),
    appendAgentEvent: (gid, sid, entry) => {
      assert.equal(gid, groupId);
      assert.equal(sid, sessionId);
      events.push(entry);
      return { ...entry, id: events.length };
    }
  };
  const memory = {
    enabled: () => true,
    permission: () => permission,
    read: async () => ({ exists: true, revision: 7, understanding: { goal: 'Develop Nori' } }),
    lifecycleView: async gid => ({ unresolved: [{ id: '44444444-4444-4444-8444-444444444444', status: 'uncertain' }], recent: [] }),
    readWork: async () => ({ exists: true, revision: 2, understanding: { current_state: 'checkpoint' } }),
    save: async (gid, payload) => {
      saves.push({ gid, payload });
      return { revision: 8, hash: 'verified' };
    }
  };
  const broker = {
    tools: async () => [{ name: 'read_file', description: 'Read a file', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }]
  };
  const provider = createChatGPTMcpProvider({
    store, memory, brokerFor: brokerForOverride||(()=>broker),
    prepareTool: async args => {
      prepared.push(args);
      return { ticketId: 'ticket-1', toolName: args.toolName, requiresConfirmation: false };
    },
    executeTool: async args => {
      executed.push(args);
      return { actionId: '33333333-3333-4333-8333-333333333333', toolName: 'read_file', success: true, result: { text: 'file content' } };
    },
    reviewEffect: async args => { reviews.push(args); return { id: args.effectId, status: args.status, resolution: args.note }; },
    appVersion: '0.44.2',
    enabled: () => enabled
  });
  const rpc = async (method, params = {}, id = 1) => provider.handleHttp({
    method: 'POST', headers: requestHeaders,
    body: { jsonrpc: '2.0', id, method, params }
  });
  return { provider, rpc, events, saves, reviews, prepared, executed };
}

test('ChatGPT-MCP initializes as a separate External Intelligence channel', async () => {
  const { rpc } = fixture();
  const response = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test', version: '1' } });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.protocolVersion, '2025-06-18');
  assert.equal(response.body.result.serverInfo.name, 'nori-chatgpt-mcp');
  assert.match(response.body.result.instructions, /do not call a Nori model/i);
});

test('ChatGPT-MCP exposes Core tools without model-provider registration', async () => {
  const { rpc } = fixture();
  const response = await rpc('tools/list');
  const names = response.body.result.tools.map(item => item.name);
  assert.ok(names.includes('nori_read_understanding'));
  assert.ok(names.includes('nori_read_lifecycle'));
  assert.ok(names.includes('nori_review_effect'));
  assert.ok(names.includes('nori_prepare_tool'));
  assert.ok(names.includes('nori_execute_tool'));
  assert.ok(names.includes('nori_save_understanding'));
});

test('ChatGPT-MCP tool access is denied unless ChatGPT-MCP is selected in the SessionGroup provider selector', async () => {
  const { rpc, prepared } = fixture({ externalIntelligenceProvider: 'none' });
  const response = await rpc('tools/call', {
    name: 'nori_list_sessions', arguments: { groupId }
  });
  assert.equal(response.body.result.isError, true);
  assert.match(response.body.result.content[0].text, /Select ChatGPT-MCP/);
  assert.equal(prepared.length, 0);
});

test('context read excludes private model thinking and records source attribution', async () => {
  const { rpc, events } = fixture();
  const response = await rpc('tools/call', {
    name: 'nori_read_context', arguments: { groupId, sessionId }
  });
  assert.equal(response.body.result.isError, undefined);
  const value = JSON.parse(response.body.result.content[0].text);
  assert.equal(value.messages.length, 2);
  assert.equal(value.messages[1].content, 'I inspected the Core.');
  assert.equal('thinking' in value.messages[1], false);
  assert.equal('reasoningDetails' in value.messages[1], false);
  assert.equal(events.at(-1).source, 'chatgpt-mcp');
  assert.equal(events.at(-1).intelligence, 'ChatGPT');
});

test('tool execution uses Nori Core prepare/execute callbacks and records ChatGPT-MCP activity', async () => {
  const { rpc, prepared, executed, events } = fixture();
  const prepare = await rpc('tools/call', {
    name: 'nori_prepare_tool',
    arguments: { groupId, sessionId, pluginId: 'LocalComputer', toolName: 'read_file', arguments: { path: 'T:\\sample.txt' } }
  });
  const approval = JSON.parse(prepare.body.result.content[0].text).approval;
  assert.equal(approval.ticketId, 'ticket-1');
  assert.equal('arguments' in approval, false, 'prepared approval must not echo raw arguments');
  assert.equal(prepared.length, 1);
  assert.equal(events.at(-1).source, 'chatgpt-mcp');
  assert.equal(events.at(-1).status, 'prepared');

  const execute = await rpc('tools/call', {
    name: 'nori_execute_tool',
    arguments: { groupId, sessionId, pluginId: 'LocalComputer', ticketId: 'ticket-1', confirmed: true }
  });
  const execution = JSON.parse(execute.body.result.content[0].text).execution;
  assert.equal(execution.success, true);
  assert.equal(executed.length, 1);
  assert.equal(executed[0].source, 'chatgpt-mcp');
  assert.equal(events.at(-1).source, 'chatgpt-mcp');
  assert.equal(events.at(-1).actionId, execution.actionId);
});

test('Lifecycle inspection is read-only, group-scoped and exposes unresolved Effect IDs', async () => {
  const { rpc } = fixture();
  const response = await rpc('tools/call', { name: 'nori_read_lifecycle', arguments: { groupId } });
  assert.equal(response.body.result.isError, undefined);
  const value = JSON.parse(response.body.result.content[0].text);
  assert.equal(value.group.id, groupId);
  assert.equal(value.lifecycle.unresolved[0].id, '44444444-4444-4444-8444-444444444444');
});

test('Effect review validates exact ID/status/note and delegates the transition to Core', async () => {
  const { rpc, reviews } = fixture();
  const args = { groupId, effectId: '44444444-4444-4444-8444-444444444444', status: 'verified_succeeded', note: 'Readback confirms the exact operation completed.', confirmed: false };
  const response = await rpc('tools/call', { name: 'nori_review_effect', arguments: args });
  assert.equal(response.body.result.isError, undefined);
  assert.equal(reviews.length, 1);
  assert.deepEqual(reviews[0], { groupId, effectId: args.effectId, status: args.status, note: args.note, confirmed: false });
  const invalid = await rpc('tools/call', { name: 'nori_review_effect', arguments: { ...args, effectId: 'not-an-effect' } });
  assert.equal(invalid.body.result.isError, true);
  assert.equal(reviews.length, 1);
});

test('Effect review requires explicit confirmation when Understanding permission is Ask', async () => {
  const { rpc, reviews } = fixture({ permission: 'ask' });
  const args = { groupId, effectId: '44444444-4444-4444-8444-444444444444', status: 'dismissed', note: 'User-authorized review of this exact effect.', confirmed: false };
  const denied = await rpc('tools/call', { name: 'nori_review_effect', arguments: args });
  assert.equal(denied.body.result.isError, true);
  assert.equal(reviews.length, 0);
  const accepted = await rpc('tools/call', { name: 'nori_review_effect', arguments: { ...args, confirmed: true } });
  assert.equal(accepted.body.result.isError, undefined);
  assert.equal(reviews.length, 1);
});

test('Understanding Ask permission requires explicit confirmation and revision-safe save', async () => {
  const { rpc, saves } = fixture({ permission: 'ask' });
  const args = {
    groupId, sessionId, expectedRevision: 7,
    understanding: { goal: 'Develop Nori', requirements: [], decisions: [], current_state: 'Ready', open_questions: [], next_steps: [], evidence: [] },
    changeReason: 'Record verified state'
  };
  const denied = await rpc('tools/call', {
    name: 'nori_save_understanding', arguments: { ...args, confirmed: false }
  });
  assert.equal(denied.body.result.isError, true);
  assert.equal(saves.length, 0);
  const accepted = await rpc('tools/call', {
    name: 'nori_save_understanding', arguments: { ...args, confirmed: true }
  });
  assert.equal(JSON.parse(accepted.body.result.content[0].text).revision, 8);
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].payload.sourceRefs, ['external-intelligence:chatgpt-mcp']);
});

test('progress text is retained as an attributed Session activity, not a chat message', async () => {
  const { rpc, events } = fixture();
  const response = await rpc('tools/call', {
    name: 'nori_record_progress',
    arguments: { groupId, sessionId, kind: 'checkpoint', text: 'Core route is implemented.' }
  });
  assert.equal(JSON.parse(response.body.result.content[0].text).recorded, true);
  assert.equal(events.at(-1).summary, 'Core route is implemented.');
  assert.equal(events.at(-1).source, 'chatgpt-mcp');
});

test('disabled bridge is not discoverable and notifications receive 202', async () => {
  const disabled = fixture({ enabled: false });
  const hidden = await disabled.rpc('initialize', { protocolVersion: '2025-03-26' });
  assert.equal(hidden.status, 404);

  const active = fixture();
  const notification = await active.provider.handleHttp({
    method: 'POST', headers: requestHeaders,
    body: { jsonrpc: '2.0', method: 'notifications/initialized' }
  });
  assert.equal(notification.status, 202);
  assert.equal(notification.body, null);
});

test('storage preserves ChatGPT-MCP source attribution and progress summaries in Session activity', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'nori-chatgpt-mcp-store-'));
  try {
    const store = createStore(folder);
    const group = store.createGroup('Bridge test');
    const session = store.createSession(group.id, 'External intelligence');
    store.appendAgentEvent(group.id, session.id, {
      event: 'external_intelligence', source: 'chatgpt-mcp', intelligence: 'ChatGPT',
      toolName: 'progress · checkpoint', status: 'checkpoint', summary: 'A verified milestone.'
    });
    const page = store.activityPage(group.id, session.id);
    assert.equal(page.events[0].source, 'chatgpt-mcp');
    assert.equal(page.events[0].intelligence, 'ChatGPT');
    assert.equal(page.events[0].summary, 'A verified milestone.');
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('HTTP endpoint mounts only when enabled and does not route through Nori model inference', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'nori-chatgpt-mcp-http-'));
  const backend = { base: 'mock://provider', async catalog() { return { online: true, models: [] }; }, definitionsForUi() { return []; }, close() {} };
  const app = createApp({ dataDir: path.join(folder, 'Data'), modelBackend: backend,
    enableAutomaticMemory: false, enableUnderstandingLifecycle: true, enableChatGPTMcp: true });
  try {
    const port = await listenFetchSafe(app.server, '127.0.0.1');
    const base='http://127.0.0.1:'+port;
    const catalog=await (await fetch(base+'/api/models')).json();
    assert.ok(catalog.providers.some(provider=>provider.id==='chatgpt-mcp'&&provider.available));
    assert.ok(!catalog.models.some(model=>model.provider==='chatgpt-mcp'), 'ChatGPT-MCP is a control channel, not a model adapter');
    const response = await fetch(base + '/mcp/chatgpt', {
      method: 'POST', headers: requestHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nori_runtime_info', arguments: {} } })
    });
    assert.equal(response.status, 200);
    const rpc = await response.json();
    const info = JSON.parse(rpc.result.content[0].text);
    assert.equal(info.channel, 'ChatGPT-MCP');
    assert.equal(info.modelInvocation, false);
  } finally {
    await new Promise(resolve => app.server.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('ChatGPT-MCP uses a dedicated loopback-only listener and publishes a PID-bound endpoint', async () => {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chatgpt-mcp-loopback-'));
  const dataDir=path.join(folder,'Data');
  const app=createApp({dataDir,enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true});
  const endpointFile=path.join(dataDir,'Runtime','chatgpt-mcp-loopback.json');
  try{
    await listenFetchSafe(app.server,'127.0.0.1');
    await new Promise(resolve=>app.mcpServer.listening?resolve():app.mcpServer.once('listening',resolve));
    assert.equal(app.mcpServer.address().address,'127.0.0.1');
    const state=JSON.parse(fs.readFileSync(endpointFile,'utf8'));
    assert.equal(state.processId,process.pid);
    assert.match(state.url,/^http:\/\/127\.0\.0\.1:\d+$/);
    const initialize=await fetch(state.url+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}})});
    assert.equal(initialize.status,200);
    const hidden=await fetch(state.url+'/api/health');
    assert.equal(hidden.status,404,'the loopback listener exposes only the MCP endpoint');
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    assert.equal(fs.existsSync(endpointFile),false,'endpoint state is removed during Core shutdown');
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
test('MCP tool tickets stay bound to their Session and use Nori Core effect journal', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'nori-chatgpt-mcp-effects-'));
  const executableDir = path.join(folder, 'Blender');
  fs.mkdirSync(executableDir);
  const executable = path.join(executableDir, 'blender.exe');
  fs.writeFileSync(executable, 'test executable placeholder');
  const creativeAdapter = {
    async listCreativeAppsTools() { return []; },
    async invokeCreativeApps() { return { isError: false, content: [{ type: 'text', text: 'ok' }] }; },
    async closeCreativeApps() {}
  };
  const app = createApp({ dataDir: path.join(folder, 'Data'), pluginDir: path.join(process.cwd(), 'Plugins'),
    enableAutomaticMemory: false, enableUnderstandingLifecycle: true, enableChatGPTMcp: true, creativeAdapter });
  try {
    const port = await listenFetchSafe(app.server, '127.0.0.1');
    const base = 'http://127.0.0.1:' + port;
    const group = app.store.createGroup('ChatGPT-MCP effect journal');
    app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
    const session = app.store.createSession(group.id, 'External intelligence');
    assert.equal(app.store.getSession(group.id,session.id).externalIntelligenceProvider,'chatgpt-mcp');
    const otherSession = app.store.createSession(group.id, 'Different session');
    app.store.setPluginAccess(group.id, 'CreativeApps', true, 0);
    app.store.setPluginPermission(group.id, 'CreativeApps', 'allow', 1, true);
    const call = async (name, args) => {
      const response = await fetch(base + '/mcp/chatgpt', {
        method: 'POST', headers: requestHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name, arguments: args } })
      });
      assert.equal(response.status, 200);
      return (await response.json()).result;
    };
    const prepared = await call('nori_prepare_tool', {
      groupId: group.id, sessionId: session.id, pluginId: 'CreativeApps',
      toolName: 'creative_set_program_location',
      arguments: { provider: 'blender', location: executable, purpose: 'executable' }
    });
    const approval = JSON.parse(prepared.content[0].text).approval;
    assert.equal(approval.requiresConfirmation, false);
    assert.equal('arguments' in approval, false);

    const crossChannel = await fetch(base + '/api/groups/' + group.id + '/plugins/CreativeApps/execute', {
      method: 'POST', headers: requestHeaders,
      body: JSON.stringify({ ticketId: approval.ticketId, confirmed: false })
    });
    assert.equal(crossChannel.status, 404, 'HTTP direct API must not consume an MCP-bound ticket');

    const wrongSession = await call('nori_execute_tool', {
      groupId: group.id, sessionId: otherSession.id, pluginId: 'CreativeApps',
      ticketId: approval.ticketId, confirmed: false
    });
    assert.equal(wrongSession.isError, true);

    const executed = await call('nori_execute_tool', {
      groupId: group.id, sessionId: session.id, pluginId: 'CreativeApps',
      ticketId: approval.ticketId, confirmed: false
    });
    const execution = JSON.parse(executed.content[0].text).execution;
    assert.equal(execution.success, true);
    const activity = app.store.activityPage(group.id, session.id).events;
    assert(activity.some(item => item.source === 'chatgpt-mcp' && item.status === 'succeeded' && item.actionId === execution.actionId));
    const lifecycle = await app.memory.lifecycle(group.id);
    assert(lifecycle.effects().recent.some(item => item.status === 'succeeded' && item.toolName === 'creative_set_program_location'));
  } finally {
    await new Promise(resolve => app.server.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('Nori internal chat is blocked while ChatGPT-MCP is selected and the route is restored when it is cleared', async () => {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chatgpt-mcp-provider-mode-'));
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return [];},close(){}};
  const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:backend,
    enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true});
  try{
    const port=await listenFetchSafe(app.server,'127.0.0.1');
    const base='http://127.0.0.1:'+port;
    const group=app.store.createGroup('External control mode');
    app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
    const session=app.store.createSession(group.id,'Chat');
    const route=base+'/api/groups/'+group.id+'/sessions/'+session.id+'/chat';
    const blocked=await fetch(route,{method:'POST',headers:requestHeaders,body:JSON.stringify({content:'Must not reach the Nori model'})});
    assert.equal(blocked.status,409);
    assert.match((await blocked.json()).error,/internal chat is disabled.*ChatGPT-MCP/i);
    assert.equal(app.store.messages(group.id,session.id).length,0,'blocked content must not be persisted');

    app.store.updateWorkspace(group.id,{expectedRevision:1,externalIntelligenceProvider:'none'});
    const restored=await fetch(route,{method:'POST',headers:requestHeaders,body:JSON.stringify({content:'Normal provider mode'})});
    assert.equal(restored.status,400);
    assert.match((await restored.json()).error,/Select a model first/i,
      'normal mode must pass the external-mode guard and continue normal validation');
  }finally{
    if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
    await app.memory.close();
    fs.rmSync(folder,{recursive:true,force:true});
  }
});

test('invalid SessionGroup scope is returned as a tool error', async () => {
  const { rpc } = fixture();
  const response = await rpc('tools/call', {
    name: 'nori_list_sessions', arguments: { groupId: '33333333-3333-4333-8333-333333333333' }
  });
  assert.equal(response.body.result.isError, true);
});

test('ChatGPT-MCP can discover every live broker from one canonical catalog', async () => {
  const { rpc } = fixture();
  const listed = await rpc('tools/list');
  const discovery = listed.body.result.tools.find(item => item.name === 'nori_discover_tools');
  assert.ok(discovery.inputSchema.properties.pluginId.enum.includes('all'));
  const response = await rpc('tools/call', {
    name: 'nori_discover_tools', arguments: { groupId, pluginId: 'all', offset: 0, limit: 50 }
  });
  assert.equal(response.body.result.isError, undefined);
  const value = JSON.parse(response.body.result.content[0].text);
  assert.equal(value.pluginId, 'all');
  assert.equal(value.total, 5);
  assert.deepEqual(value.catalogs.map(item => item.pluginId), ['LocalComputer','CreativeApps','WebAccess','EpiWeave','SearXNG']);
  assert.deepEqual([...new Set(value.tools.map(item => item.pluginId))].sort(), ['CreativeApps','EpiWeave','LocalComputer','SearXNG','WebAccess']);
});
test('ChatGPT-MCP all-provider discovery returns broker-specific remediation without hiding healthy providers',async()=>{
  const {rpc}=fixture({brokerForOverride:id=>id==='WebAccess'?null:{tools:async()=>[{name:id.toLowerCase()+'_tool',description:'fixture',inputSchema:{type:'object',properties:{}}}]}});
  const response=await rpc('tools/call',{name:'nori_discover_tools',arguments:{groupId,pluginId:'all',offset:0,limit:50}});
  assert.equal(response.body.result.isError,undefined);
  const value=JSON.parse(response.body.result.content[0].text);
  const unavailable=value.catalogs.find(item=>item.pluginId==='WebAccess');
  assert.equal(unavailable.available,false);
  assert.match(unavailable.error,/not installed/);
  assert.match(unavailable.remediation,/restore or reinstall/);
  assert.equal(value.catalogs.filter(item=>item.available).length,4);
  assert.equal(value.tools.length,4);
});

test('Scoped ChatGPT-MCP uses exact child memory and effect scope when root is external',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-mcp-scoped-'));
 const executable=path.join(folder,'blender.exe');fs.writeFileSync(executable,'fixture executable');
 let generations=0;
 const modelBackend={base:'mock://mcp-child',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
  generations++;
  const system=options.messages[0].content;
  if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Interpret assigned child work',goal:'Child fixture',context:'Root assignment',uncertainty:'Check',approach:'Respond',continuation:false,workIntent:'conversation'});
  if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Scoped external launch complete',nextSteps:[],userQuotes:[]});
  return 'Native child report from actual Core';
 }};
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,
   enableChatGPTMcp:true,enableScopedSessions:true,modelBackend,creativeAdapter:{async listCreativeAppsTools(){return []},async invokeCreativeApps(){return {content:[{type:'text',text:'ok'}]}},async closeCreativeApps(){}}});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const group=app.store.createGroup('Scoped external root'),gid=group.id,main=app.store.ensureRootSession(gid),child=app.store.createSession(gid,'Native child','mock');
  app.store.activateSessionExecution(gid);
  app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel'});
  app.store.updateSession(gid,main.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  assert.equal(app.store.getWorkspace(gid).externalIntelligenceProvider,'none');
  assert.equal(app.store.getSession(gid,child.id).externalIntelligenceProvider,'none');
  app.store.setPluginAccess(gid,'CreativeApps',true,0);
  app.store.setPluginPermission(gid,'CreativeApps','allow',1,true);
  const call=async(name,args)=>{
   const response=await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
   const result=(await response.json()).result;
   assert.notEqual(result.isError,true,JSON.stringify(result));
   return JSON.parse(result.content[0].text);
  };
  const groupScope={groupId:gid},childScope={...groupScope,sessionId:child.id},mainScope={...groupScope,sessionId:main.id};
  assert.ok((await call('nori_list_session_groups',{})).groups.some(g=>g.id===gid));
  assert.deepEqual(new Set((await call('nori_list_sessions',groupScope)).sessions.map(s=>s.id)),new Set([main.id,child.id]));
  const start=await call('nori_read_understanding',childScope);
  assert.equal(start.sessionId,child.id);
  await call('nori_save_understanding',{...childScope,expectedRevision:start.revision,understanding:{...start.understanding,current_state:'Exact child MCP finding'},changeReason:'Scoped test',confirmed:true});
  assert.equal((await call('nori_read_understanding',childScope)).understanding.current_state,'Exact child MCP finding');
  assert.equal((await call('nori_read_understanding',mainScope)).revision,0);
  assert.equal((await call('nori_read_understanding_history',{...childScope,revision:1})).understanding.current_state,'Exact child MCP finding');
  const {approval}=await call('nori_prepare_tool',{...childScope,pluginId:'CreativeApps',toolName:'creative_set_program_location',arguments:{provider:'blender',location:executable,purpose:'executable'}});
  const {execution}=await call('nori_execute_tool',{...childScope,pluginId:'CreativeApps',ticketId:approval.ticketId,confirmed:true});
  assert.equal(execution.success,true);
  const childLife=(await call('nori_read_lifecycle',childScope)).lifecycle,mainLife=(await call('nori_read_lifecycle',mainScope)).lifecycle;
  assert.ok(childLife.recent.some(x=>x.externalActionId===execution.actionId));
  assert.ok(!mainLife.recent.some(x=>x.externalActionId===execution.actionId));
  const inputId=crypto.randomUUID(),secondInput=crypto.randomUUID();
  const queue=async(id,content)=>fetch('http://127.0.0.1:'+port+'/api/groups/'+gid+'/sessions/'+main.id+'/external-inbox',{method:'POST',headers:requestHeaders,body:JSON.stringify({inputId:id,content})});
  assert.equal((await queue(inputId,'User first external message')).status,202);
  assert.equal((await queue(secondInput,'User follow-up during external work')).status,202);
  assert.equal((await queue(inputId,'User first external message')).status,200);
  const pending=await call('nori_read_external_inbox',mainScope);
  assert.deepEqual(pending.items.map(x=>x.inputId),[inputId,secondInput]);
  for(const item of pending.items)assert.equal((await call('nori_ack_external_input',{...mainScope,inputId:item.inputId})).status,'acknowledged');
  const replyArgs={...mainScope,responseId:crypto.randomUUID(),inputIds:[inputId,secondInput],content:'External root combined both messages'};
  const published=await call('nori_publish_external_response',replyArgs);
  const replay=await call('nori_publish_external_response',replyArgs);
  assert.equal(replay.message.id,published.message.id);
  assert.equal((await call('nori_read_external_inbox',mainScope)).pendingCount,0);
  assert.equal(app.store.messages(gid,main.id,10).filter(m=>m.externalResponseId).length,1);
  assert.equal(generations,0,'External inbox and reply must not invoke a native generation');
  const nativeDenied=await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'nori_read_external_inbox',arguments:childScope}})});
  assert.equal((await nativeDenied.json()).result.isError,true,'Root cannot consume native child as an external inbox');
  const listing=await call('nori_list_subagents',groupScope);
  assert.ok(listing.children.some(x=>x.id===child.id));
  const created=await call('nori_create_subagent',{...groupScope,title:'External root launched child',model:'mock',useTools:false});
  const launched=await call('nori_start_subagent',{...groupScope,sessionId:created.session.id,content:'Produce a native report'});
  assert.equal(launched.status,'admitted');
  const report=await call('nori_wait_subagent',{...groupScope,sessionId:created.session.id,requestId:launched.requestId});
  assert.equal(report.ticket.status,'completed');
  const childNotices=await call('nori_read_group_notifications',{...groupScope,after:0,limit:20});
  assert.ok(childNotices.items.some(x=>x.kind==='completed'&&x.requestId===launched.requestId&&x.childSessionId===created.session.id));
  assert.equal(childNotices.modelInvocation,false);
  assert.ok(report.messages.some(m=>m.content==='Native child report from actual Core'));
  assert.equal(report.understanding.revision,1);
  assert.equal(generations,3,'Only native child analysis/action/consolidation invoke model');
  assert.equal((await app.memory.readSession(gid,main.id)).revision,0);
  assert.ok(app.store.activityPage(gid,main.id).events.some(e=>e.source==='chatgpt-mcp'&&e.operation==='start'&&e.targetSessionId===created.session.id));
  assert.throws(()=>app.store.updateSession(gid,child.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/Main\/root|Subagent provider/i);
  assert.throws(()=>app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,externalIntelligenceProvider:'chatgpt-mcp'}),/Subagent default/i);
  // Historical external inputs remain inspectable without queuing or replaying.
  const historicId=crypto.randomUUID(),rawFile=path.join(app.store.baseDir,'SessionGroups',gid,'Sessions',child.id,'session.json');
  const raw=JSON.parse(fs.readFileSync(rawFile,'utf8'));raw.sessionPolicy.externalIntelligenceProvider='chatgpt-mcp';raw.externalIntelligenceProvider='chatgpt-mcp';fs.writeFileSync(rawFile,JSON.stringify(raw));
  const messageFile=path.join(path.dirname(rawFile),'messages.jsonl');
  fs.appendFileSync(messageFile,JSON.stringify({id:crypto.randomUUID(),role:'user',content:'Historical v0.47.0 pending assignment',createdAt:new Date().toISOString(),source:'root-agent',externalInputId:historicId,delegatedBySessionId:main.id})+'\n');
  const extReport=await call('nori_wait_subagent',{...groupScope,sessionId:child.id,requestId:historicId});
  assert.equal(extReport.status,'historical_external_unprocessed');assert.equal(extReport.externalAssignment.message.content,'Historical v0.47.0 pending assignment');
  assert.equal(generations,3,'Historical assignment is not rerun');
  assert.equal(app.store.getSession(gid,child.id).externalIntelligenceProvider,'none');
  app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'single',model:'mock'});
  // The selected fixture backend provides text only for a conversational assignment.
  app.store.updateSession(gid,child.id,{useTools:false});
  const native=await call('nori_start_subagent',{...groupScope,sessionId:child.id,content:'New explicitly requested native work'});
  assert.equal(native.status,'admitted');
  const nativeReport=await call('nori_wait_subagent',{...groupScope,sessionId:child.id,requestId:native.requestId});
  assert.equal(nativeReport.ticket.status,'completed',JSON.stringify({ticket:nativeReport.ticket,messages:nativeReport.messages,generations}));assert.equal(generations,6);
  assert.equal(app.store.messages(gid,child.id,50).filter(m=>m.externalInputId===historicId).length,1);
  const childControl=await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'nori_create_subagent',arguments:{...childScope,title:'Must be denied'}}})});
  assert.equal((await childControl.json()).result.isError,true,'A child scope cannot control root siblings');
  app.store.updateSession(gid,main.id,{externalIntelligenceProvider:'none'});
  assert.equal(app.store.getSession(gid,child.id).externalIntelligenceProvider,'none');
  assert.throws(()=>app.store.updateSession(gid,child.id,{externalIntelligenceProvider:'chatgpt-mcp'}),/Main\/root|Subagent provider/i);
  const denied=await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'nori_create_subagent',arguments:{groupId:gid,title:'Must be denied'}}})});
  assert.equal((await denied.json()).result.isError,true,'No MCP controller if Main is native, even with a stale child policy');
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
 }
});

test('ChatGPT-MCP uses shared read-only historical Understanding search and exact revision lookup',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-mcp-history-'));
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const group=app.store.createGroup('Research history');
  app.store.updateWorkspace(group.id,{expectedRevision:0,externalIntelligenceProvider:'chatgpt-mcp'});
  const session=app.store.createSession(group.id,'External');
  const start=await app.memory.read(group.id);
  const first=await app.memory.save(group.id,{expectedRevision:0,understanding:{...start.understanding,current_state:'Former theory'},changeReason:'R1'});
  const current=await app.memory.save(group.id,{expectedRevision:1,understanding:{...first.understanding,current_state:'Current theory'},changeReason:'R2'});
  const call=async(name,args)=>{
   const response=await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
   const result=(await response.json()).result;
   assert.notEqual(result.isError,true,JSON.stringify(result));
   return JSON.parse(result.content[0].text);
  };
  const scope={groupId:group.id,sessionId:session.id};
  const found=await call('nori_read_understanding_history',{...scope,query:'Former theory'});
  assert.deepEqual(found.revisions.map(r=>r.revision),[1]);
  const record=await call('nori_read_understanding_history',{...scope,revision:1});
  assert.equal(record.historical,true);
  assert.equal(record.understanding.current_state,'Former theory');
  assert.equal(record.hash,first.hash);
  assert.equal((await app.memory.read(group.id)).hash,current.hash);
 }finally{
  if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
  await app.memory.close();
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:6,retryDelay:100});
 }
});
test('External Main can inspect read-only live evidence while its native child works, but cannot mutate concurrently',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-root-concurrent-read-'));
 const executable=path.join(folder,'blender.exe');fs.writeFileSync(executable,'fixture');
 const project=path.join(folder,'Unity');fs.mkdirSync(path.join(project,'Assets'),{recursive:true});fs.mkdirSync(path.join(project,'ProjectSettings'));fs.writeFileSync(path.join(project,'ProjectSettings','ProjectVersion.txt'),'m_EditorVersion: 6000.6.7f1');
 let enter,release;const started=new Promise(r=>enter=r),hold=new Promise(r=>release=r);
 const modelBackend={base:'mock://mcp-child',models:async()=>[{id:'mock',name:'Mock'}],chat:async options=>{
  const system=options.messages[0].content;
  if(system.includes('pre-action Understanding Analysis module'))return JSON.stringify({interpretation:'Child task',goal:'Child fixture',context:'Root assignment',uncertainty:'Check',approach:'Respond',continuation:false,workIntent:'conversation'});
  if(system.includes('Maintain the CURRENT understanding'))return JSON.stringify({summary:'Child completed',nextSteps:[],userQuotes:[]});
  enter();await hold;return 'Child settled';
 }};
 const app=createApp({dataDir:path.join(folder,'Data'),enableAutomaticMemory:false,enableUnderstandingLifecycle:true,enableChatGPTMcp:true,enableScopedSessions:true,modelBackend,creativeAdapter:{async listCreativeAppsTools(){return []},async closeCreativeApps(){}}});
 try{
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const gid=app.store.createGroup('Live evidence').id,main=app.store.ensureRootSession(gid);
  app.store.activateSessionExecution(gid);app.store.updateWorkspace(gid,{expectedRevision:app.store.getWorkspace(gid).revision,executionMode:'parallel'});
  app.store.updateSession(gid,main.id,{externalIntelligenceProvider:'chatgpt-mcp'});
  app.store.setPluginAccess(gid,'CreativeApps',true,0);app.store.setPluginPermission(gid,'CreativeApps','allow',1,true);
  const scope={groupId:gid,sessionId:main.id};
  const raw=async(name,args)=>(await (await fetch('http://127.0.0.1:'+port+'/mcp/chatgpt',{method:'POST',headers:requestHeaders,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})})).json()).result;
  const call=async(name,args)=>{const r=await raw(name,args);assert.notEqual(r.isError,true,JSON.stringify(r));return JSON.parse(r.content[0].text)};
  const sub=await call('nori_create_subagent',{groupId:gid,title:'Held native child',model:'mock',useTools:false});
  const launch=await call('nori_start_subagent',{groupId:gid,sessionId:sub.session.id,content:'Stay active while root observes'});
  await started;
  const prepare=async(toolName,args)=>(await call('nori_prepare_tool',{...scope,pluginId:'CreativeApps',toolName,arguments:args})).approval.ticketId;
  const execute=ticketId=>raw('nori_execute_tool',{...scope,pluginId:'CreativeApps',ticketId,confirmed:true});
  const read=await prepare('creative_unity_editor_status',{projectPath:project});
  const mutation=await prepare('creative_set_program_location',{provider:'blender',location:executable,purpose:'executable'});
  const blocked=await execute(mutation);assert.equal(blocked.isError,true);assert.match(blocked.content[0].text,/GROUP_BUSY/);
  const inspected=await execute(read);assert.notEqual(inspected.isError,true,JSON.stringify(inspected));
  const receipt=JSON.parse(inspected.content[0].text).execution;
  assert.equal(receipt.success,true);assert.equal(receipt.observation.mode,'concurrent_read');assert.equal(receipt.observation.reconciliation,'deferred');
  assert.equal((await execute(read)).isError,true,'read ticket remains single-use');
  release();await call('nori_wait_subagent',{groupId:gid,sessionId:sub.session.id,requestId:launch.requestId});
  const next=await execute(mutation);assert.notEqual(next.isError,true,JSON.stringify(next));
  const ordinary=await execute(await prepare('creative_unity_editor_status',{projectPath:project}));assert.equal(JSON.parse(ordinary.content[0].text).execution.observation,undefined);
 }finally{release();if(app.server.listening)await new Promise(r=>app.server.close(r));await app.memory.close();fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
});