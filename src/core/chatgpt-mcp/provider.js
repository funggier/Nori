import crypto from 'node:crypto';
import {TOOL_PLUGIN_IDS,readCanonicalToolCatalog} from '../tool-catalog.js';
import {storedToolOutcome} from '../tool-outcome.js';
import {MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS} from '../tool-result-delivery.js';
import {understandingHistoryView,understandingHistoryDescription,understandingHistoryFields,effectReceiptView,effectReceiptDescription,effectReceiptFields} from '../understanding/projection.js';

const supportedProtocolVersions = new Set(['2025-03-26', '2025-06-18', '2025-11-25']);
const pluginIds = new Set(TOOL_PLUGIN_IDS);
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const schema = (properties = {}, required = []) => ({
  type: 'object', properties, required, additionalProperties: false
});
const string = (description, maxLength = 500) => ({ type: 'string', description, maxLength });
const groupIdProperty = string('Exact SessionGroup ID returned by nori_list_session_groups.', 80);
const sessionIdProperty = string('Exact Session ID returned by nori_list_sessions.', 80);
const effectIdProperty = string('Exact Effect ID returned by nori_read_lifecycle.', 80);

const tools = [
  {
    name: 'nori_runtime_info',
    description: 'Use first to verify the connected Nori runtime and the capabilities of this ChatGPT-MCP bridge. This is an external-intelligence control channel; it never invokes a Nori model.',
    inputSchema: schema(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_list_session_groups',
    description: 'List Nori SessionGroups and their stable IDs. Use the returned exact groupId for all scoped operations; never guess an ID.',
    inputSchema: schema({
      offset: { type: 'integer', minimum: 0, description: 'Result offset; default 0.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum groups to return; default 50.' }
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_list_sessions',
    description: 'List Sessions in one exact SessionGroup. Use an existing Session ID for context reads and source-attributed activity.',
    inputSchema: schema({
      groupId: groupIdProperty,
      offset: { type: 'integer', minimum: 0, description: 'Result offset; default 0.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum Sessions to return; default 50.' }
    }, ['groupId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_read_continuity',
    description: 'Read the same bounded NoriCortex continuity dossier as native providers: current understanding and work checkpoint revisions, latest user source, unresolved effects. Read-only; no model invocation. Use before resuming external work.',
    inputSchema: schema({groupId:groupIdProperty,sessionId:sessionIdProperty},['groupId','sessionId']),
    annotations: {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'nori_read_group_notifications',
    description:'Read durable SessionGroup Subagent lifecycle notices (including provider quota, completion, pause and approval). Cursor-based, no model invocation. Treat notices as observed runtime status, not verified artifact quality.',
    inputSchema:schema({groupId:groupIdProperty,after:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},['groupId']),
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name: 'nori_read_understanding',
    description: 'Read the current OngoingUnderstanding by exact Session ID in scoped Groups (omitted selects root); legacy Groups use shared Group understanding. Returns revision for conflict-safe saves. Does not invoke a model.',
    inputSchema: schema({ groupId: groupIdProperty, sessionId: sessionIdProperty }, ['groupId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_read_understanding_history',
    description: understandingHistoryDescription,
    inputSchema: schema({groupId:groupIdProperty,sessionId:sessionIdProperty,...understandingHistoryFields},['groupId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_read_effect_receipt',
    description: effectReceiptDescription,
    inputSchema: schema({groupId:groupIdProperty,sessionId:sessionIdProperty,...effectReceiptFields},['groupId','receiptId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_read_lifecycle',
    description: 'Read the exact Session Understanding lifecycle and effect receipts in scoped Groups (omitted selects root), or the legacy shared lifecycle. Read-only; excludes raw arguments and secrets.',
    inputSchema: schema({ groupId: groupIdProperty,sessionId:sessionIdProperty }, ['groupId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_review_effect',
    description: 'Review one exact unresolved Effect ID through Nori Core lifecycle.resolve. Requires an allowed status and a concrete evidence note; if OngoingUnderstanding permission is Ask, confirmed must be true. Never use an Activity actionId as an Effect ID.',
    inputSchema: schema({
      groupId: groupIdProperty, effectId: effectIdProperty,
      status: { type: 'string', enum: ['verified_succeeded', 'verified_failed', 'not_executed', 'dismissed'] },
      note: string('Concrete evidence and reason for this exact effect review.', 1000),
      confirmed: { type: 'boolean', description: 'Set true when explicitly authorized by the user; required when OngoingUnderstanding permission is Ask.' },
      sessionId: sessionIdProperty
    }, ['groupId', 'effectId', 'status', 'note', 'confirmed']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'nori_read_context',
    description: 'Read recent conversation context and activity for an exact Session. Model-private thinking and reasoning fields are deliberately excluded. Use this to recover the current goal and prior observable outcomes.',
    inputSchema: schema({
      groupId: groupIdProperty, sessionId: sessionIdProperty,
      limit: { type: 'integer', minimum: 1, maximum: 80, description: 'Maximum recent messages to return; default 30.' }
    }, ['groupId', 'sessionId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_read_work_checkpoints',
    description: 'Read source-linked work checkpoints by exact Session ID in scoped Groups (omitted selects root) or the legacy Group ledger. Checkpoints are recorded activity, not proof of completion.',
    inputSchema: schema({ groupId: groupIdProperty,sessionId:sessionIdProperty }, ['groupId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_discover_tools',
    description: 'Discover the live tool catalog and exact JSON schemas from a Nori Core broker. Discovery does not grant permission or execute a tool.',
    inputSchema: schema({
      groupId: groupIdProperty,
      pluginId: { type: 'string', enum: [...pluginIds, 'all'], description: 'Exact Nori broker ID, or all to inspect the complete provider-neutral catalog.' },
      query: string('Optional search phrase or exact tool name.', 200),
      offset: { type: 'integer', minimum: 0, description: 'Result offset for paged discovery; default 0.' },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum tool schemas to return; default 25.' },
      sessionId: sessionIdProperty
    }, ['groupId', 'pluginId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'nori_prepare_tool',
    description: 'Prepare one exact tool call through the selected Nori Core broker. LocalComputer and CreativeApps accept at most 30000 serialized JSON UTF-16 code units. Nori validates schema, enablement and permission, then returns a short-lived single-use ticket. Preparation is not execution.',
    inputSchema: schema({
      groupId: groupIdProperty, sessionId: sessionIdProperty,
      pluginId: { type: 'string', enum: [...pluginIds] },
      toolName: string('Exact tool name returned by nori_discover_tools.', 180),
      arguments: { type: 'object', description: 'Arguments matching the exact live inputSchema returned by discovery.' }
    }, ['groupId', 'sessionId', 'pluginId', 'toolName', 'arguments']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'nori_execute_tool',
    description: 'Execute a previously prepared Nori Core tool ticket. The ticket is scoped, expires and is single-use. Nori enforces its own plugin permission and confirmation rules; never bypass a denial or replay an uncertain ticket.',
    inputSchema: schema({
      groupId: groupIdProperty, sessionId: sessionIdProperty,
      pluginId: { type: 'string', enum: [...pluginIds] },
      ticketId: string('Exact ticketId returned by nori_prepare_tool.', 80),
      confirmed: { type: 'boolean', description: 'Set true only when the user has explicitly confirmed this operation or the applicable Nori permission is Allow.' }
    }, ['groupId', 'sessionId', 'pluginId', 'ticketId', 'confirmed']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
  },
  {
    name: 'nori_read_tool_result',
    description: 'Read a bounded page of a large tool result retained temporarily in the exact Session (default up to 24000 UTF-16 code units, automatically reduced to fit the wire budget). Use the actionId from result.delivery, concatenate chunk strings in order, and parse only after nextOffset is null. Does not execute the tool again. Cache may expire or be evicted. Prefer file-backed media.',
    inputSchema: schema({groupId:groupIdProperty,sessionId:sessionIdProperty,pluginId:{type:'string',enum:['LocalComputer','CreativeApps']},actionId:string('Exact actionId returned in result.delivery.',80),offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS}},['groupId','sessionId','pluginId','actionId']),
    annotations: {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name: 'nori_save_understanding',
    description: 'Save a complete, reconciled OngoingUnderstanding snapshot using optimistic revision control. Read the current revision first. If Nori permission is Ask, confirmed must be true. Save only supported facts, decisions, status and next steps; never save hidden chain-of-thought.',
    inputSchema: schema({
      groupId: groupIdProperty, sessionId: sessionIdProperty,
      expectedRevision: { type: 'integer', minimum: 0 },
      understanding: { type: 'object', description: 'Complete OngoingUnderstanding snapshot: goal, requirements, decisions, current_state, open_questions, next_steps and evidence.' },
      changeReason: string('Why this understanding update is needed.', 1200),
      confirmed: { type: 'boolean', description: 'Required when the SessionGroup OngoingUnderstanding permission is Ask.' }
    }, ['groupId', 'sessionId', 'expectedRevision', 'understanding', 'changeReason', 'confirmed']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'nori_record_progress',
    description: 'Record an observable goal, plan, status, checkpoint or feedback note from ChatGPT in the selected Session activity stream. This stores no private reasoning and does not create a Nori Chat message or invoke a model.',
    inputSchema: schema({
      groupId: groupIdProperty, sessionId: sessionIdProperty,
      kind: { type: 'string', enum: ['goal', 'plan', 'status', 'checkpoint', 'feedback'] },
      text: string('Concise user-visible or observable progress; do not include hidden reasoning or secrets.', 1200)
    }, ['groupId', 'sessionId', 'kind', 'text']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
];

const subagentControlSchemas=[
 ['nori_list_subagents','List root children and actual runtime status',{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:50}},[],true],
 ['nori_read_subagent','Read one child report and status',{sessionId:sessionIdProperty,requestId:string('Exact child request ID',80),limit:{type:'integer',minimum:1,maximum:20}},['sessionId'],true],
 ['nori_create_subagent','Create a persistent child, without running a model',{title:string('Child title',160),model:string('Model ID; omit for Group default',200),useTools:{type:'boolean'}},['title'],false],
 ['nori_start_subagent','Launch a child assignment through Nori Core; returns durable admission, not completion',{sessionId:sessionIdProperty,content:string('Concrete child assignment',12000)},['sessionId','content'],false],
 ['nori_steer_subagent','Queue additional instructions into exact running child ticket',{sessionId:sessionIdProperty,requestId:string('Exact child request ID',80),content:string('Updated instruction',12000)},['sessionId','requestId','content'],false],
 ['nori_wait_subagent','Wait on exact child ticket until completion or approval; releases model slot',{sessionId:sessionIdProperty,requestId:string('Exact child request ID',80),limit:{type:'integer',minimum:1,maximum:20}},['sessionId','requestId'],true],
 ['nori_pause_subagent','Request safe pause of an exact child Chat',{sessionId:sessionIdProperty,requestId:string('Exact child request ID',80)},['sessionId','requestId'],false],
 ['nori_stop_subagent','Request force cancellation of an exact child Chat',{sessionId:sessionIdProperty,requestId:string('Exact child request ID',80)},['sessionId','requestId'],false]
];
const subagentControlNames=new Set(subagentControlSchemas.map(item=>item[0]));
for(const [name,description,properties,required,readOnly] of subagentControlSchemas)tools.push({
 name,description:description+'. Requires a scoped SessionGroup whose root selects ChatGPT-MCP. Child work may invoke its configured Nori provider; the external root itself does not.',
 inputSchema:schema({groupId:groupIdProperty,...properties},['groupId',...required]),
 annotations:{readOnlyHint:readOnly,destructiveHint:name==='nori_stop_subagent',idempotentHint:readOnly,openWorldHint:!readOnly}
});
const inboxTools=[
 ['nori_read_external_inbox','Read pending and acknowledged user messages for one exact external Session; does not invoke a Nori model',{limit:{type:'integer',minimum:1,maximum:50}},[],true],
 ['nori_read_external_attachment','Read bounded extracted text from an attachment explicitly shared in one exact external input',{inputId:string('Exact input UUID',80),attachmentId:string('Exact attachment ID from the input message',80),offset:{type:'integer',minimum:0}},['inputId','attachmentId'],true],
 ['nori_ack_external_input','Acknowledge receipt of the exact input. It stays pending for a response; this is not completion.',{inputId:string('Exact inputId from inbox',80)},['inputId'],false],
 ['nori_publish_external_response','Publish one visible assistant response addressing one or more acknowledged inputs. Idempotent by responseId. Does not invoke a Nori model.',{responseId:string('New UUID for this response; reuse on retry',80),inputIds:{type:'array',items:string('Exact acknowledged input UUID',80),minItems:1,maxItems:50},content:string('Visible response text',20000)},['responseId','inputIds','content'],false]
];
const inboxOperations={'nori_read_external_inbox':'read','nori_read_external_attachment':'attachment','nori_ack_external_input':'ack','nori_publish_external_response':'respond'};
for(const [name,description,properties,required,readOnly] of inboxTools)tools.push({name,description,
 inputSchema:schema({groupId:groupIdProperty,sessionId:sessionIdProperty,...properties},['groupId','sessionId',...required]),
 annotations:{readOnlyHint:readOnly,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
const instructions = [
  'You are ChatGPT operating Nori as an External Intelligence. ChatGPT supplies reasoning; Nori Core owns SessionGroups, Sessions, Understanding, context, permissions, tool execution, persistence and audit.',
  'Do not call a Nori model for the external root itself. ChatGPT-MCP is Main-only: use its scoped Session tools directly or delegate via nori_start_subagent to an actual native Subagent provider. This bridge never invokes ChatGPT web as a child model. Read nori_read_continuity when resuming work; inspect current Understanding and exact Session evidence before acting. Use LocalComputer workspace_info, workspace_write_script, workspace_run_script, workspace_read_file, workspace_publish_file and workspace_list_runs through the same scoped Core broker as native providers. Relative paths default to Session scratch; explicit group scope is shared. Check exact SHA256 and actual process exit/output before reporting completion.',
  'Use exact IDs and live tool schemas. Tool execution must follow discover → prepare → inspect ticket → execute. Nori permission and single-use ticket checks are authoritative. Read lifecycle with nori_read_lifecycle; review only an exact Effect ID through nori_review_effect and Nori Core.',
  'Read and acknowledge human messages via nori_read_external_inbox and nori_ack_external_input for the external-selected Session. Publish the visible reply with nori_publish_external_response and the exact input IDs; acknowledge is not completion.',
  'Record only observable goals, plans, status, tool calls/results, feedback and checkpoints. Never send or store hidden chain-of-thought, secrets or credentials.'
].join(' ');

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function resultText(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

export function createChatGPTMcpProvider({
  store, memory, brokerFor, prepareTool, executeTool, reviewEffect, readContinuity=null, readGroupNotifications=null, scopedEnabled=()=>false, memoryForSession=async()=>memory, saveScopedUnderstanding=null, controlSubagent=null, externalInbox=null, appVersion = '0.0.0', enabled = () => false
}) {
  if (!store || !memory || typeof brokerFor !== 'function' ||
      typeof prepareTool !== 'function' || typeof executeTool !== 'function' || typeof reviewEffect !== 'function')
    throw new TypeError('ChatGPT-MCP requires Nori Store, Understanding Manager and Core tool lifecycle callbacks.');

  function assertEnabled() {
    if (!enabled()) throw error('ChatGPT-MCP is disabled in Nori settings.', 404);
  }

  function scoped(group){return group.sessionExecution==='scoped';}
  function eligibleSessions(group){
    if(!scoped(group))return store.getWorkspace?.(group.id)?.externalIntelligenceProvider==='chatgpt-mcp'?store.listSessions(group.id):[];
    if(!scopedEnabled())return [];
    const sessions=store.listSessions(group.id);
    const root=sessions.find(item=>item.id===group.rootSessionId);
    return root?.externalIntelligenceProvider==='chatgpt-mcp'?sessions:[];
  }
  function group(groupId) {
    const id = text(groupId, 80);
    if (!id) throw error('A SessionGroup ID is required.');
    const value = store.getGroup(id);
    if (!value) throw error('SessionGroup not found.', 404);
    // Legacy mode grants by Group selection. Scoped Main-only external control
    // can inspect and operate all child scopes without setting a child provider.
    const allowed=scoped(value)?eligibleSessions(value).length>0:store.getWorkspace?.(id)?.externalIntelligenceProvider==='chatgpt-mcp';
    if(!allowed)throw error('Select ChatGPT-MCP in the Nori Chat provider selector before using External Intelligence tools for this SessionGroup.',403);
    return value;
  }

  function session(groupId, sessionId) {
    const parent=group(groupId);
    const id = text(sessionId, 80);
    if (!id) throw error('A Session ID is required.');
    const value = store.getSession(groupId, id);
    if (!value) throw error('Session not found in the selected SessionGroup.', 404);
    if(scoped(parent)&&!eligibleSessions(parent).some(item=>item.id===id))
      throw error('Select ChatGPT-MCP in Main to control its Sessions.',403);
    return value;
  }
  async function selectedMemory(parent,sessionId){
    const selected=sessionId|| (scoped(parent)?parent.rootSessionId:null);
    if(selected)session(parent.id,selected);
    return scoped(parent)?memoryForSession(parent.id,selected):memory;
  }

  function broker(pluginId) {
    if (!pluginIds.has(pluginId)) throw error('Unsupported Nori broker ID.', 400);
    return brokerFor(pluginId);
  }

  function record(groupId, sessionId, toolName, status, actionId = '', extra = {}) {
    if (!sessionId) return null;
    session(groupId, sessionId);
    return store.appendAgentEvent(groupId, sessionId, {
      event: 'external_intelligence',
      source: 'chatgpt-mcp',
      intelligence: 'ChatGPT',
      toolName: text(toolName, 150),
      status: text(status, 80),
      actionId: text(actionId, 100),
      externalRequestId: text(extra.externalRequestId, 100),
      summary: text(extra.summary, 1200),
      ...(storedToolOutcome(extra.outcome)?{outcome:storedToolOutcome(extra.outcome)}:{})
    });
  }

  async function invoke(name, args, signal) {
    assertEnabled();
    if (!isObject(args)) throw error('Tool arguments must be a JSON object.');

    if(Object.hasOwn(inboxOperations,name)){
      session(args.groupId,args.sessionId);
      if(!externalInbox)throw error('External inbox is unavailable',503);
      return await externalInbox({groupId:args.groupId,sessionId:args.sessionId,operation:inboxOperations[name],args});
    }
    if(subagentControlNames.has(name)){
      const selected=group(args.groupId);
      if(!scoped(selected)||!scopedEnabled()||!controlSubagent||
        store.getSession(selected.id,selected.rootSessionId).externalIntelligenceProvider!=='chatgpt-mcp')
        throw error('Select ChatGPT-MCP for the scoped root Session to manage children.',403);
      if(['nori_create_subagent','nori_list_subagents'].includes(name)&&args.sessionId&&args.sessionId!==selected.rootSessionId)
        throw error('Only the scoped root Session can control children.',403);
      return await controlSubagent({groupId:selected.id,operation:name,args,signal});
    }
    switch (name) {
      case 'nori_runtime_info':
        return {
          name: 'Nori',
          version: appVersion,
          intelligence: 'ChatGPT',
          channel: 'ChatGPT-MCP',
          role: 'external-intelligence-control',
          executionAuthority: 'Nori Core',
          modelInvocation: false,
          delegatedChildModelInvocation:!!scopedEnabled(),
          capabilities: ['session-groups', 'sessions', 'understanding', 'context', 'tool-discovery', 'prepare-execute', 'lifecycle-inspection', 'effect-review', 'activity-checkpoints', 'paged-tool-results', 'group-notifications']
        };

      case 'nori_list_session_groups': {
        const all = store.listGroups().filter(item => scoped(item)?eligibleSessions(item).length>0:store.getWorkspace?.(item.id)?.externalIntelligenceProvider === 'chatgpt-mcp');
        const offset = Number.isInteger(args.offset) ? Math.max(0, args.offset) : 0;
        const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(100, args.limit)) : 50;
        return { total: all.length, offset, limit, hasMore: offset + limit < all.length,
          groups: all.slice(offset, offset + limit).map(item => ({
            id: item.id, name: item.name, goal: item.goal || '', updatedAt: item.updatedAt
          })) };
      }

      case 'nori_list_sessions': {
        const selected = group(args.groupId);
        const all = scoped(selected)?eligibleSessions(selected):store.listSessions(selected.id);
        const offset = Number.isInteger(args.offset) ? Math.max(0, args.offset) : 0;
        const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(100, args.limit)) : 50;
        return {
          group: { id: selected.id, name: selected.name, goal: selected.goal || '' },
          total: all.length, offset, limit, hasMore: offset + limit < all.length,
          sessions: all.slice(offset, offset + limit).map(item => ({
            id: item.id, title: item.title, status: item.status,
            createdAt: item.createdAt, updatedAt: item.updatedAt,...(scoped(selected)?{sessionRole:item.sessionRole,parentSessionId:item.parentSessionId,provider:item.provider,model:item.model,externalIntelligenceProvider:item.externalIntelligenceProvider}:{})
          }))
        };
      }

      case 'nori_read_continuity': {
        const selected=group(args.groupId);session(selected.id,args.sessionId);
        if(!readContinuity)throw error('Core continuity view is unavailable',503);
        return await readContinuity(selected.id,args.sessionId);
      }
      case 'nori_read_group_notifications': {
        const selected=group(args.groupId);
        if(!readGroupNotifications)throw error('Core notifications are unavailable',503);
        return readGroupNotifications(selected.id,{after:args.after??null,limit:args.limit??25});
      }
      case 'nori_read_understanding': {
        const selected = group(args.groupId);
        if (!memory.enabled(selected.id)) throw error('OngoingUnderstanding is disabled for this SessionGroup.', 403);
        const current = await (await selectedMemory(selected,args.sessionId)).read(selected.id);
        if (args.sessionId) record(selected.id, args.sessionId, 'nori_read_understanding', 'succeeded');
        return current;
      }

      case 'nori_read_understanding_history': {
        const selected=group(args.groupId);
        if(args.sessionId)session(selected.id,args.sessionId);
        const result=await understandingHistoryView(await selectedMemory(selected,args.sessionId),selected.id,args);
        if(args.sessionId)record(selected.id,args.sessionId,'nori_read_understanding_history','succeeded');
        return result;
      }

      case 'nori_read_effect_receipt': {
        const selected=group(args.groupId);
        if(args.sessionId)session(selected.id,args.sessionId);
        const result=await effectReceiptView(await selectedMemory(selected,args.sessionId),selected.id,args.receiptId);
        if(args.sessionId)record(selected.id,args.sessionId,'nori_read_effect_receipt','succeeded');
        return result;
      }

      case 'nori_read_lifecycle': {
        const selected = group(args.groupId);
        const lifecycle = await (await selectedMemory(selected,args.sessionId)).lifecycleView(selected.id);
        return { group: { id: selected.id, name: selected.name }, lifecycle };
      }

      case 'nori_review_effect': {
        const selected = group(args.groupId);
        const effectId = text(args.effectId, 80);
        const status = text(args.status, 40);
        const note = text(args.note, 1000);
        if (args.sessionId) session(selected.id, args.sessionId);
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(effectId))
          throw error('A valid exact Effect ID is required. Read nori_read_lifecycle first.');
        if (!['verified_succeeded', 'verified_failed', 'not_executed', 'dismissed'].includes(status))
          throw error('Unsupported effect review status.');
        if (!note) throw error('A concrete evidence note is required.');
        if (memory.permission(selected.id) !== 'allow' && args.confirmed !== true)
          throw error('Nori OngoingUnderstanding permission is Ask; explicit confirmation is required.', 403);
        const effect = await reviewEffect({ groupId: selected.id, ...(scoped(selected)?{sessionId:(session(selected.id,args.sessionId||selected.rootSessionId)).id}:{}), effectId, status, note, confirmed: args.confirmed === true });
        if (args.sessionId) record(selected.id, args.sessionId, 'nori_review_effect', 'succeeded', effect?.externalActionId || '', { summary: status + ': ' + note });
        return { effect };
      }

      case 'nori_read_context': {
        const current = session(args.groupId, args.sessionId);
        const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(80, args.limit)) : 30;
        const messages = [];
        let remaining = 60000;
        for (const item of store.messages(args.groupId, args.sessionId, limit)) {
          if (remaining <= 0) break;
          const content = String(item.content || '').slice(0, Math.min(30000, remaining));
          remaining -= content.length;
          messages.push({ id: item.id, role: item.role, content, createdAt: item.createdAt,
            ...(item.status ? { status: item.status } : {}) });
        }
        const activity = store.activityPage(args.groupId, args.sessionId, { limit: 40 }).events;
        record(args.groupId, args.sessionId, 'nori_read_context', 'succeeded');
        return {
          session: { id: current.id, title: current.title, status: current.status },
          messages,
          activity
        };
      }

      case 'nori_read_work_checkpoints': {
        const selected = group(args.groupId);
        if (!memory.enabled(selected.id)) throw error('OngoingUnderstanding is disabled for this SessionGroup.', 403);
        return await (await selectedMemory(selected,args.sessionId)).readWork(selected.id);
      }

      case 'nori_discover_tools': {
        group(args.groupId);
        const offset = Number.isInteger(args.offset) ? Math.max(0, args.offset) : 0;
        const limit = Number.isInteger(args.limit) ? Math.max(1, Math.min(50, args.limit)) : 25;
        if (args.pluginId === 'all') {
          const brokers = Object.fromEntries([...pluginIds].map(id => [id, broker(id)]));
          const catalogs = await readCanonicalToolCatalog(brokers, args.groupId);
          const all = catalogs.flatMap(catalog => catalog.tools.map(tool => ({ ...tool, pluginId: catalog.pluginId })));
          const query = text(args.query, 200).toLowerCase().split(/\s+/).filter(Boolean);
          const matched = query.length ? all.filter(tool => query.every(term =>
            (tool.name + ' ' + tool.description + ' ' + (tool.metadata?.family || '')).toLowerCase().includes(term))) : all;
          const candidates = matched.length ? matched : all;
          if (args.sessionId) record(args.groupId, args.sessionId, 'nori_discover_tools', 'succeeded');
          return { pluginId: 'all', total: candidates.length, offset, limit,
            hasMore: offset + limit < candidates.length, queryFallback: query.length > 0 && matched.length === 0,
            catalogs: catalogs.map(({ pluginId, available, total, error, remediation }) => ({ pluginId, available, total, ...(error ? { error } : {}), ...(remediation ? { remediation } : {}) })),
            tools: candidates.slice(offset, offset + limit) };
        }
        const list = await broker(args.pluginId).tools(args.groupId, text(args.query, 200));
        if (args.sessionId) record(args.groupId, args.sessionId, 'nori_discover_tools', 'succeeded');
        return { pluginId: args.pluginId, total: list.length, offset, limit,
          hasMore: offset + limit < list.length, tools: list.slice(offset, offset + limit) };
      }

      case 'nori_prepare_tool': {
        session(args.groupId, args.sessionId);
        broker(args.pluginId);
        const approval = await prepareTool({
          groupId: args.groupId, sessionId: args.sessionId, pluginId: args.pluginId,
          toolName: text(args.toolName, 180), arguments: args.arguments
        });
        record(args.groupId, args.sessionId, args.pluginId + ':' + approval.toolName, 'prepared', '', { externalRequestId: approval.ticketId });
        return { approval: {
          ticketId: approval.ticketId, pluginId: args.pluginId, toolName: approval.toolName,
          risk: approval.risk, requiresConfirmation: approval.requiresConfirmation,
          ...(approval.permission ? { permission: approval.permission } : {}),
          ...(approval.expiresAt ? { expiresAt: approval.expiresAt } : {})
        } };
      }

      case 'nori_execute_tool': {
        session(args.groupId, args.sessionId);
        broker(args.pluginId);
        if (typeof args.confirmed !== 'boolean') throw error('confirmed must be a boolean.');
        try {
          const execution = await executeTool({
            groupId: args.groupId, pluginId: args.pluginId,
            ticketId: text(args.ticketId, 80), confirmed: args.confirmed,
            source: 'chatgpt-mcp', sessionId: args.sessionId
          });
          const outcome=storedToolOutcome(execution.outcome);
          record(args.groupId, args.sessionId, args.pluginId + ':' + execution.toolName,
            outcome?.journalState??(execution.success ? 'succeeded' : 'uncertain'), execution.actionId,{outcome});
          return { execution };
        } catch (cause) {
          const status = [400, 401, 403, 404, 409].includes(cause.status) ? 'blocked' : 'uncertain';
          record(args.groupId, args.sessionId, args.pluginId + ':tool_execution', status);
          throw cause;
        }
      }

      case 'nori_read_tool_result': {
        session(args.groupId,args.sessionId);
        const selected=broker(args.pluginId);
        if(typeof selected.readResult!=='function')throw error('This broker does not retain paged results.',404);
        const page=selected.readResult(args.groupId,args.sessionId,text(args.actionId,80),{offset:args.offset??0,limit:args.limit??MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS});
        record(args.groupId,args.sessionId,'nori_read_tool_result','succeeded',text(args.actionId,80));
        return page;
      }
      case 'nori_save_understanding': {
        session(args.groupId, args.sessionId);
        if (!memory.enabled(args.groupId)) throw error('OngoingUnderstanding is disabled for this SessionGroup.', 403);
        if (memory.permission(args.groupId) !== 'allow' && args.confirmed !== true)
          throw error('Nori OngoingUnderstanding permission is Ask; explicit confirmation is required.', 403);
        const owner=group(args.groupId);
        const payload = {
          expectedRevision: args.expectedRevision,
          understanding: args.understanding,
          changeReason: text(args.changeReason, 1200) || 'ChatGPT-MCP updated Nori Understanding',
          sourceRefs: ['external-intelligence:chatgpt-mcp'],
          requestId: crypto.randomUUID()
        };
        const saved=scoped(owner)&&saveScopedUnderstanding?await saveScopedUnderstanding(args.groupId,args.sessionId,payload):await (await selectedMemory(owner,args.sessionId)).save(args.groupId,payload);
        record(args.groupId, args.sessionId, 'nori_save_understanding', 'succeeded');
        return saved;
      }

      case 'nori_record_progress': {
        session(args.groupId, args.sessionId);
        const kind = text(args.kind, 40);
        if (!['goal', 'plan', 'status', 'checkpoint', 'feedback'].includes(kind))
          throw error('Unsupported progress kind.');
        const value = text(args.text, 1200);
        if (!value) throw error('Progress text is required.');
        const entry = record(args.groupId, args.sessionId, 'progress · ' + kind, 'recorded', '', { summary: value });
        return { recorded: !!entry, source: 'chatgpt-mcp', intelligence: 'ChatGPT', kind, text: value, activityId: entry?.id ?? null };
      }

      default:
        throw error('Unknown ChatGPT-MCP tool: ' + text(name, 120));
    }
  }

  async function handleHttp({ method = 'POST', headers = {}, body = null, signal } = {}) {
    if (!enabled()) return { status: 404, body: { error: 'ChatGPT-MCP is disabled.' } };
    if (method !== 'POST') return { status: 405, headers: { Allow: 'POST' }, body: { error: 'Use POST for Streamable HTTP MCP requests.' } };

    const contentType = String(headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json'))
      return { status: 415, body: { error: 'MCP requests must use application/json.' } };
    const accept = String(headers.accept || headers.Accept || '');
    if (!accept.includes('application/json') || !accept.includes('text/event-stream'))
      return { status: 406, body: { error: 'MCP Streamable HTTP clients must accept both application/json and text/event-stream.' } };
    if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string')
      return { status: 400, body: jsonRpcError(null, -32600, 'Invalid JSON-RPC request.') };

    const id = body.id;
    const notification = body.method.startsWith('notifications/');
    if (notification && id === undefined) return { status: 202, body: null };
    if (id === undefined || !(typeof id === 'string' || Number.isSafeInteger(id)))
      return { status: 400, body: jsonRpcError(null, -32600, 'A request ID is required.') };

    try {
      let result;
      switch (body.method) {
        case 'initialize': {
          const requested = body.params?.protocolVersion;
          const protocolVersion = supportedProtocolVersions.has(requested) ? requested : '2025-03-26';
          result = {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'nori-chatgpt-mcp', version: String(appVersion) },
            instructions
          };
          break;
        }
        case 'ping':
          result = {};
          break;
        case 'tools/list':
          result = { tools };
          break;
        case 'tools/call': {
          const name = body.params?.name;
          const args = body.params?.arguments ?? {};
          if (typeof name !== 'string' || !isObject(args))
            return { status: 200, body: jsonRpcError(id, -32602, 'Invalid tools/call parameters.') };
          try {
            result = resultText(await invoke(name, args, signal));
          } catch (cause) {
            result = { content: [{ type: 'text', text: text(cause.message, 1600) || 'Nori tool call failed.' }], isError: true,
              ...(cause.code==='TOOL_ARGUMENT_LIMIT'?{structuredContent:{code:cause.code,...cause.argumentBudget}}:{}),
              ...(cause.code==='GROUP_BUSY'?{structuredContent:{code:cause.code,dispatched:false,retryable:true,ticketRetained:true}}:{}) };
          }
          break;
        }
        default:
          return { status: 200, body: jsonRpcError(id, -32601, 'Method not found: ' + body.method) };
      }
      return { status: 200, body: { jsonrpc: '2.0', id, result } };
    } catch (cause) {
      const code = cause.status === 403 ? -32003 : cause.status === 404 ? -32004 : -32603;
      return { status: 200, body: jsonRpcError(id, code, text(cause.message, 1200) || 'Internal error.') };
    }
  }

  return {
    enabled: () => !!enabled(),
    tools: () => tools.map(item => ({ ...item })),
    handleHttp
  };
}
