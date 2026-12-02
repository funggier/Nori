// Context budgeting is explicitly advisory: no model-independent tokenizer exists.
// Byte-based proxies are not Ollama token counts and MUST be labelled as estimates.
export function estimateTextTokens(text) {
  return Math.ceil(Buffer.byteLength(String(text ?? ''), 'utf8') / 3);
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
