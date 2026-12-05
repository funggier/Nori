const limitError = (message, status = 502) => Object.assign(new Error(message), { status });

export function createOllama(url = process.env.NORI_OLLAMA_URL || 'http://127.0.0.1:11434') {
  const base = url.replace(/\/$/, '');
  const endpoint = suffix => base + suffix;
  async function request(path, body, timeout = 45000, signal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(endpoint(path), { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
      if (!res.ok) { const err = await res.text(); throw limitError('Ollama HTTP ' + res.status + ': ' + err.slice(0, 300)); }
      return res;
    } catch (e) {
      if (e.status) throw e;
      throw limitError('Cannot reach Ollama at ' + base + ': ' + e.message, 503);
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  }
  return {
    base,
    async models() {
      const res = await request('/api/tags', null, 6000);
      const out = await res.json();
      return (out.models || []).map(m => ({ id: m.name, name: m.name, size: m.size ?? null, details: m.details || {} }));
    },
    // Runtime-resolved window of the *currently loaded* model. Unlike a model
    // card's advertised max context, /api/ps reports the actual allocation.
    async activeContextWindow(model) {
      if(typeof model!=='string'||!model)return null;
      try{
        const res=await request('/api/ps',null,6000);
        const payload=await res.json();
        const match=(payload.models||[]).find(m=>m.name===model||m.model===model);
        const length=match?.context_length;
        return Number.isInteger(length)&&length>=1024&&length<=1048576?length:null;
      }catch{return null;}
    },
    async chat({ model, messages, onToken, onThinking, onUsage, signal, stream = true, think, numPredict, numCtx, tools, returnMessage = false, format }) {
      if (!model) throw limitError('Select an Ollama model', 400);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      const handshakeTimeout = Math.min(600000, Math.max(30000, Number(process.env.NORI_OLLAMA_LOAD_TIMEOUT_MS) || 240000));
      const handshakeTimer = setTimeout(() => controller.abort(), handshakeTimeout);
      try {
        const res = await fetch(endpoint('/api/chat'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages, stream: returnMessage ? false : stream, ...(format ? { format } : {}), ...(Array.isArray(tools) ? { tools } : {}), ...(typeof think === 'boolean' ? { think } : {}), options: { ...(Number.isInteger(numPredict) && numPredict > 0 ? { num_predict: numPredict } : {}), ...(Number.isInteger(numCtx) && numCtx >= 1024 ? { num_ctx: numCtx } : {}) } }), signal: controller.signal
        });
        clearTimeout(handshakeTimer);
        if (!res.ok) throw limitError('Ollama HTTP ' + res.status + ': ' + (await res.text()).slice(0, 500));
        if (returnMessage) {
          const data=await res.json();
          const message=data.message||{};
          if(Number.isInteger(data.prompt_eval_count)&&Number.isInteger(data.eval_count))
            onUsage?.({promptTokens:data.prompt_eval_count,completionTokens:data.eval_count});
          return {role:'assistant',content:message.content||'',thinking:message.thinking||'',tool_calls:Array.isArray(message.tool_calls)?message.tool_calls:[]};
        }
        if (!stream) { const json = await res.json();
          if(Number.isInteger(json.prompt_eval_count)&&Number.isInteger(json.eval_count))
            onUsage?.({promptTokens:json.prompt_eval_count,completionTokens:json.eval_count});
          if(typeof json.message?.thinking==='string'&&json.message.thinking)onThinking?.(json.message.thinking);
          return json.message?.content || '';
        }
        if (!res.body) throw limitError('Ollama did not return a response stream');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let pending = '', full = '', done = false;
        const processLine = line => {
          if (!line.trim()) return;
          let item;
          try { item = JSON.parse(line); } catch { throw limitError('Malformed Ollama stream event'); }
          if (item.error) throw limitError('Ollama: ' + item.error);
          if(typeof item.message?.thinking==='string'&&item.message.thinking)onThinking?.(item.message.thinking);
          const delta = item.message?.content ?? '';
          if (delta) { full += delta; onToken?.(delta); }
          if (item.done) {
            done = true;
            if(Number.isInteger(item.prompt_eval_count)&&Number.isInteger(item.eval_count))
              onUsage?.({promptTokens:item.prompt_eval_count,completionTokens:item.eval_count});
          }
        };
        while (true) {
          const { done: eof, value } = await reader.read();
          if (eof) break;
          pending += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, idx); pending = pending.slice(idx + 1); processLine(line); }
        }
        pending += decoder.decode();
        if (pending.trim()) processLine(pending);
        if (!done) throw limitError('Ollama stream ended without a completion event');
        return full;
      } finally { clearTimeout(handshakeTimer); signal?.removeEventListener('abort', cancel); }
    }
  };
}
