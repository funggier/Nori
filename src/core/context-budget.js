// Context budgeting is explicitly advisory: no model-independent tokenizer exists.
// Byte-based proxies are not Ollama token counts and MUST be labelled as estimates.
export function estimateTextTokens(text) {
  return Math.ceil(Buffer.byteLength(String(text ?? ''), 'utf8') / 3);
}
// Bound each execution round by the requested Ollama allocation and any
// smaller reported runtime window. A larger/global runtime allocation must
// not raise an operator-selected budget. The reported size is still separate.
export function executionContextWindow({provider='ollama',configured=null,reported=null}={}){
 const valid=value=>Number.isInteger(value)&&value>=1024?value:null;
 const configuredWindowTokens=provider==='ollama'?valid(configured):null;
 const reportedWindowTokens=valid(reported);
 const useConfigured=configuredWindowTokens!==null&&(reportedWindowTokens===null||configuredWindowTokens<reportedWindowTokens);
 return {configuredWindowTokens,reportedWindowTokens,
  windowTokens:useConfigured?configuredWindowTokens:reportedWindowTokens,
  windowSource:useConfigured?'operator_requested':reportedWindowTokens===null?null:
    provider==='ollama'?'ollama_active_runtime':provider+'_model_catalog'};
}
export function summarizeContext({messages=[],systemPrompt='',windowTokens=null,lastUsage=null}={}) {
  const history=messages.filter(m=>['user','assistant','system','tool'].includes(m.role));
  const historyBytes=history.reduce((sum,m)=>sum+Buffer.byteLength(String(m.content??''),'utf8'),0);
  const estimatedHistoryTokens=history.reduce((sum,m)=>sum+estimateTextTokens(m.content)+8,0);
  const estimatedSystemTokens=estimateTextTokens(systemPrompt)+8;
  const estimatedPromptTokens=estimatedHistoryTokens+estimatedSystemTokens;
  const limit=Number.isInteger(windowTokens)&&windowTokens>=1024?windowTokens:null;
  const fraction=limit?estimatedPromptTokens/limit:null;
  const actual=lastUsage&&Number.isInteger(lastUsage.promptTokens)&&lastUsage.promptTokens>=0?lastUsage:null;
  return {
    kind:'advisory',estimation:'utf8_bytes_divided_by_three_plus_message_overhead',
    estimateIsTokenizerAccurate:false,historyMessageCount:history.length,historyBytes,
    estimatedHistoryTokens,estimatedSystemTokens,estimatedPromptTokens,
    configuredWindowTokens:limit,estimatedUtilization:fraction===null?null:Number(fraction.toFixed(3)),
    status:!limit?'unknown':fraction>=1?'over_target':fraction>=0.8?'near_target':'below_target',
    lastOllamaUsage:actual,
    note:'Estimates are not exact, especially with Thai and tool calls. The window is a requested Ollama num_ctx, not a verified active/model maximum. Last Ollama counts refer to the previous completed call.'
  };
}

// Advisory only: num_ctx is the *requested* Ollama window, not a verified
// effective context size. Never start a new Session based on this estimate.
export function rolloverAdvice(context){
 const window=context?.configuredWindowTokens;
 if(!Number.isInteger(window)||window<1024)
  return {recommended:false,reason:'window_unknown',fraction:null,threshold:0.8,
   note:'Set a context window to enable near-limit rollover recommendations.'};
 const actual=context.lastOllamaUsage?.promptTokens;
 const ratio=Number.isInteger(actual)&&actual>=0?actual/window:null;
 const estimated=typeof context.estimatedUtilization==='number'?context.estimatedUtilization:null;
 const peak=Math.max(ratio??0,estimated??0);
 return {recommended:peak>=0.8,reason:ratio!==null&&ratio>=0.8?
  'last_ollama_prompt_usage':estimated!==null&&estimated>=0.8?
   'estimated_utf8_history':'below_threshold',
  fraction:Number(peak.toFixed(3)),threshold:0.8,
  note:'Advisory only; provider token reporting may be incomplete and the actual model window may differ from requested num_ctx. Manual Rollover requires confirmation. Automatic Rollover uses the default safety policy and will only run after a completed turn when evidence is sufficient; UTF-8 estimates never trigger it.'};
}