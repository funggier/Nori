import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

function fixture({ enabled = true, permission = 'allow', externalIntelligenceProvider = 'chatgpt-mcp' } = {}) {
  const events = [];
  const saves = [];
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
    store, memory, brokerFor: () => broker,
    prepareTool: async args => {
      prepared.push(args);
      return { ticketId: 'ticket-1', toolName: args.toolName, requiresConfirmation: false };
    },
    executeTool: async args => {
      executed.push(args);
      return { actionId: '33333333-3333-4333-8333-333333333333', toolName: 'read_file', success: true, result: { text: 'file content' } };
    },
    appVersion: '0.44.2',
    enabled: () => enabled
  });
  const rpc = async (method, params = {}, id = 1) => provider.handleHttp({
    method: 'POST', headers: requestHeaders,
    body: { jsonrpc: '2.0', id, method, params }
  });
  return { provider, rpc, events, saves, prepared, executed };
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
