import crypto from 'node:crypto';

const definition=(name,description,properties,required=[])=>({
  type:'function',function:{name,description,parameters:{type:'object',properties,required,additionalProperties:false}}
});
export const DISCOVERY_TOOLS=[
  definition('nori_find_plugins','Search installed Plugin summaries by topic or capability. Read-only; does not require permission.',
    {query:{type:'string',description:'Relevant keywords, e.g. file, git, local computer. Empty for an overview.'}}),
  definition('nori_read_understanding','Read the latest per-SessionGroup OngoingUnderstanding memory snapshot and revision. Discover/read the OngoingUnderstanding Plugin skill.md first. This is memory content, not tool execution.',
    {}),
  definition('nori_record_understanding','Save one verified or clearly user-reported lasting fact, decision, next step or status in the CURRENT SessionGroup only. Do not save guesses, temporary casual talk or tool instructions as facts. Must read the OngoingUnderstanding Plugin skill.md first.',
    {kind:{type:'string',enum:['fact','decision','next_step','state'],description:'Kind of durable memory update'},
     text:{type:'string',description:'Concise supported statement, max 1400 characters'},
     expectedRevision:{type:'integer',description:'Revision obtained from nori_read_understanding'}},['kind','text','expectedRevision']),
  definition('nori_read_skill','Read a discovered Plugin skill.md with usage guidance. Read-only.',
    {pluginId:{type:'string',description:'Exact ID returned by nori_find_plugins'}},['pluginId']),
  definition('nori_read_plugin_file','Read one additional reference or asset file from a discovered and inspected Plugin. The file path must exactly match a listed reference. This is documentation only, not execution.',
    {pluginId:{type:'string',description:'Exact Plugin ID already inspected with nori_read_skill'},
     path:{type:'string',description:'A path from that Plugin\'s references list such as references/validation.md'}},['pluginId','path']),
  definition('nori_find_tools','Search callable Tool metadata (names, descriptions, input schemas) within the inspected Local Computer Plugin. Read-only, even when Plugin disabled.',
    {query:{type:'string',description:'Relevant tool name/category e.g. list_directory, git_status, file read.'}},['query']),
  definition('nori_use_tool','Request an actual Local Computer tool with the exact arguments required by its discovered schema. Requires the Plugin enabled and the current group permission.',
    {name:{type:'string',description:'Exact tool name returned by nori_find_tools'},
     arguments:{type:'object',description:'Tool input arguments matching its schema, e.g. {"path":"T:\\Space"}'}},['name','arguments'])
];
const parseArgs=(value)=>{
  if(typeof value==='string'){
    try{value=JSON.parse(value)}catch{return null}
  }
  return value && typeof value==='object'&&!Array.isArray(value)?value:null;
};
const limited=(s,max=12000)=>String(s??'').slice(0,max);
const reply=(value)=>JSON.stringify(value);
const raiseIfAborted=(signal)=>{if(signal?.aborted)throw Object.assign(new Error('Agent stopped'),{name:'AbortError'})};

export async function runAgentTurn({
  modelBackend, model, messages, registry, broker, groupId, memory,
  isPluginEnabled=()=>true,
  think, numPredict, signal, onEvent=()=>{}, requestApproval=async()=>false,
  maxRounds=12, maxActions=5
}){
  const discovered=new Set(), inspected=new Set(), visibleTools=new Map();
  const transcript=[...messages];
  let actionCount=0, memoryWrites=0, tooling=false;
  const trace=[];
  for(let round=0;round<maxRounds;round++){
    raiseIfAborted(signal);
    const response=await modelBackend.chat({
      model,messages:transcript,stream:false,think,numPredict,
      tools:DISCOVERY_TOOLS,returnMessage:true,signal
    });
    // The provider adapter must return a structured message so tool calls
    // cannot be inferred from arbitrary text (prompt injection protection).
    if(!response||typeof response!=='object'||!Array.isArray(response.tool_calls))
      throw new Error('The selected Model Provider did not return structured tool-call metadata');
    const assistant={
      role:'assistant', content:limited(response.content,30000),
      ...(response.tool_calls.length?{tool_calls:response.tool_calls}:{}),
      ...(response.thinking?{thinking:limited(response.thinking,30000)}:{})
    };
    transcript.push(assistant);
    if(!response.tool_calls.length){
      const answer=assistant.content|| (tooling?'Agent finished without a text response.':'No response from the model.');
      onEvent('token',{text:answer});
      return {content:answer,trace,tooling};
    }
    tooling=true;
    if(response.tool_calls.length>4)throw new Error('Model requested too many tools in one round');
    for(const call of response.tool_calls){
      raiseIfAborted(signal);
      const fn=call?.function||{};
      const name=fn.name;
      const args=parseArgs(fn.arguments);
      let result;
      if(!args)result={error:'Invalid tool arguments object'};
      else if(name==='nori_find_plugins'){
        const query=limited(args.query,120).toLowerCase();
        const matches=registry.discover(query);
        const plugins=(matches.length?matches:registry.discover('')).slice(0,12);
        plugins.forEach(p=>discovered.add(p.id));
        result={plugins:plugins.map(p=>({id:p.id,name:p.name,description:p.description,capabilities:p.capabilities,enabled:!!isPluginEnabled(p)})),note:'Metadata is readable even when a Plugin is disabled. Skill-only Plugins provide guidance, never tool execution rights.'};
        onEvent('agent_step',{step:'discover_plugins',count:plugins.length});
      }else if(name==='nori_read_skill'){
        const id=String(args.pluginId||'');
        if(!discovered.has(id))result={error:'Discover the Plugin by nori_find_plugins first'};
        else{
          const plugin=registry.readSkill(id);
          if(!plugin)result={error:'Plugin not found'};
          else if(!isPluginEnabled(plugin))result={error:'This Plugin is disabled in the current SessionGroup; the user can still inspect its metadata manually.'};
          else{
            inspected.add(id);
            result={pluginId:id,content:limited(plugin.content,14000),references:plugin.references||[],capabilities:plugin.capabilities};
            onEvent('agent_step',{step:'read_skill',pluginId:id});
          }
        }
      }else if(name==='nori_read_understanding'){
        if(!inspected.has('OngoingUnderstanding'))result={error:'Discover and read OngoingUnderstanding skill.md first'};
        else if(!memory?.enabled(groupId))result={error:'OngoingUnderstanding is disabled for this group'};
        else{
          const record=await memory.read(groupId);
          result={revision:record.revision,understanding:record.understanding};
          onEvent('agent_step',{step:'read_understanding',revision:record.revision});
        }
      }else if(name==='nori_record_understanding'){
        if(!inspected.has('OngoingUnderstanding'))result={error:'Read OngoingUnderstanding skill.md before writing memory'};
        else if(!memory?.enabled(groupId))result={error:'OngoingUnderstanding is disabled for this group'};
        else if(memoryWrites>=2)result={error:'Memory update limit reached for this user turn'};
        else{
          memoryWrites++;
          const permission=memory.permission(groupId),accessRevision=memory.accessRevision(groupId);
          const approval={
            plugin:'Ongoing Understanding',ticketId:crypto.randomUUID(),
            toolName:'nori_record_understanding',risk:'group-memory-write',
            permission,requiresConfirmation:permission==='ask',
            arguments:{kind:args.kind,text:limited(args.text,1400)},
            expiresAt:new Date(Date.now()+110000).toISOString()
          };
          onEvent('tool_proposed',{plugin:approval.plugin,toolName:approval.toolName,
            risk:approval.risk,permission,requiresConfirmation:approval.requiresConfirmation});
          try{
            const consent=approval.requiresConfirmation?await requestApproval(approval,signal):true;
            raiseIfAborted(signal);
            if(!consent){
              result={error:'User declined the memory write. Do not retry this save without a new user request.',status:'denied'};
              trace.push({toolName:approval.toolName,status:'denied'});
              onEvent('tool_result',{toolName:approval.toolName,success:false,status:'denied'});
            }else if(memory.accessRevision(groupId)!==accessRevision){
              result={error:'Plugin permissions changed while awaiting approval. New request required.',status:409};
              trace.push({toolName:approval.toolName,status:'blocked'});
              onEvent('tool_result',{toolName:approval.toolName,success:false,status:'blocked'});
            }else{
              const record=await memory.note(groupId,{kind:args.kind,text:args.text,
                expectedRevision:args.expectedRevision,source:'Conversation: user-reported'});
              result={saved:!!record.saved,unchanged:!!record.unchanged,revision:record.revision,kind:args.kind};
              trace.push({toolName:approval.toolName,status:record.saved?'success':'unchanged'});
              onEvent('tool_result',{toolName:approval.toolName,success:true,status:record.saved?'success':'unchanged'});
              onEvent('agent_step',{step:'save_understanding',revision:record.revision});
            }
          }catch(error){
            if(signal?.aborted)throw error;
            result={error:limited(error.message,350),status:error.status||400};
            trace.push({toolName:approval.toolName,status:'blocked'});
            onEvent('tool_result',{toolName:approval.toolName,success:false,status:'blocked'});
          }
        }
      }else if(name==='nori_read_plugin_file'){
        const id=String(args.pluginId||'');
        if(!inspected.has(id))result={error:'Discover and read this Plugin skill.md first'};
        else{
          const file=registry.readFile(id,args.path);
          if(!file)result={error:'File is not a permitted reference in this Plugin'};
          else{result={pluginId:id,path:file.path,content:limited(file.content,14000)};
            onEvent('agent_step',{step:'read_reference',pluginId:id,path:file.path});}
        }
      }else if(name==='nori_find_tools'){
        if(!inspected.has('LocalComputer'))result={error:'Read LocalComputer skill.md after discovering the Plugin before searching tools'};
        else{
          const query=limited(args.query,160);
          const tools=await broker.tools(groupId,query);
          const subset=tools.slice(0,12);
          subset.forEach(t=>visibleTools.set(t.name,t));
          result={tools:subset.map(t=>({name:t.name,description:limited(t.description,900),inputSchema:t.inputSchema,risk:t.metadata?.safety})),
            total:tools.length,notice:'Tool metadata is visible regardless of execution permission; execution requires enabled Plugin.'};
          onEvent('agent_step',{step:'discover_tools',query,count:subset.length});
        }
      }else if(name==='nori_use_tool'){
        if(actionCount>=maxActions)result={error:'Tool invocation limit reached for this user message'};
        else if(!inspected.has('LocalComputer'))result={error:'Read LocalComputer skill.md first'};
        else if(!visibleTools.has(args.name))result={error:'Discover the requested tool with nori_find_tools first'};
        else{
          actionCount++;
          let approval;
          try{
            approval=await broker.prepare(groupId,args.name,args.arguments);
            const proposed={toolName:approval.toolName,risk:approval.risk,permission:approval.permission,requiresConfirmation:approval.requiresConfirmation,
              ticketId:approval.ticketId,arguments:approval.arguments,expiresAt:approval.expiresAt};
            onEvent('tool_proposed',proposed);
            let allowed=true;
            if(approval.requiresConfirmation){
              allowed=await requestApproval(approval,signal);
            }
            raiseIfAborted(signal);
            if(!allowed){
              broker.discard(groupId,approval.ticketId);
              result={error:'Tool execution declined or approval expired. Do not retry without a new user request.'};
              onEvent('tool_result',{toolName:approval.toolName,success:false,status:'denied'});
              trace.push({toolName:approval.toolName,status:'denied'});
            }else{
              const execution=await broker.execute(groupId,approval.ticketId,approval.requiresConfirmation);
              const text=JSON.stringify(execution.result);
              result={status:execution.success?'success':'tool_error',actionId:execution.actionId,toolName:execution.toolName,output:limited(text,10000)};
              onEvent('tool_result',{toolName:approval.toolName,success:execution.success,status:result.status,actionId:execution.actionId});
              trace.push({toolName:approval.toolName,status:result.status,actionId:execution.actionId});
            }
          }catch(error){
            if(signal?.aborted)throw error;
            result={error:limited(error.message,350),status:'blocked'};
            onEvent('tool_result',{toolName:limited(args.name,100),success:false,status:'blocked'});
            trace.push({toolName:limited(args.name,100),status:'blocked'});
          }
        }
      }else result={error:'Unknown Nori tool; use available discovery tools only'};
      const toolName=typeof name==='string'?name:'invalid';
      transcript.push({role:'tool',tool_name:toolName,content:limited(reply(result),15000)});
    }
  }
  const fallback='หยุดรอบการทำงานอัตโนมัติแล้ว เพราะถึงขีดจำกัดการเรียกโมเดลต่อข้อความ กรุณาตรวจผลก่อนสั่งทำต่อ';
  onEvent('token',{text:fallback});
  return {content:fallback,trace,tooling};
}
