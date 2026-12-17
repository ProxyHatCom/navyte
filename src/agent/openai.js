// Streaming client for OpenAI-compatible Chat Completions APIs
// (DeepSeek, OpenAI, OpenRouter, Gemini, Ollama, LM Studio, vLLM, llama.cpp …).

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// Parse an SSE byte stream into JSON events. Exported for tests.
// state.done is set when the server sends [DONE] (the stream was not cut off).
export async function* sseEvents(stream, state = {}) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue; // comments (": keep-alive"), event: lines, blank lines
      const data = line.slice(5).trim();
      if (data === '[DONE]') { state.done = true; return; }
      if (!data) continue;
      yield JSON.parse(data);
    }
  }
}

let callSeq = 0;
// Fold streamed deltas into one assistant message. Exported for tests.
export function createAccumulator() {
  const msg = { role: 'assistant', content: '', reasoning_content: '', tool_calls: [] };
  let details = null; // OpenRouter reasoning_details (must be echoed for some models)
  let usage = null;
  let finish = null;
  const slot = new Map(); // stream index -> position in msg.tool_calls
  return {
    push(ev, cb = {}) {
      if (ev.error) throw new ApiError('API error: ' + (ev.error.message || JSON.stringify(ev.error)).slice(0, 300), ev.error.code || 0, JSON.stringify(ev.error));
      if (ev.usage) usage = ev.usage;
      const ch = ev.choices && ev.choices[0];
      if (!ch) return;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta || ch.message || {};
      const r = d.reasoning_content || d.reasoning; // DeepSeek / vLLM use reasoning_content, OpenRouter / Ollama use reasoning
      if (r && typeof r === 'string') { msg.reasoning_content += r; cb.onReasoning?.(r); }
      if (Array.isArray(d.reasoning_details)) (details ||= []).push(...d.reasoning_details);
      if (d.content) { msg.content += d.content; cb.onContent?.(d.content); }
      if (d.tool_calls) {
        for (const tc of d.tool_calls) {
          // without an index, a delta with no id/name continues the last call
          let pos = tc.index != null ? slot.get(tc.index) : (tc.id || tc.function?.name ? undefined : msg.tool_calls.length - 1);
          // some servers reuse index 0 for every call: a new id at a known index is a new call
          // (names come only in a call's first chunk: a second name means a second call)
          if (pos >= 0 && ((tc.id && msg.tool_calls[pos].id && tc.id !== msg.tool_calls[pos].id) || (tc.function?.name && msg.tool_calls[pos].function.name))) pos = undefined;
          if (pos === undefined || pos < 0) {
            pos = msg.tool_calls.length;
            msg.tool_calls.push({ id: '', type: 'function', function: { name: '', arguments: '' } });
            if (tc.index != null) slot.set(tc.index, pos);
          }
          const cur = msg.tool_calls[pos];
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          const a = tc.function?.arguments;
          if (a != null) cur.function.arguments += typeof a === 'string' ? a : JSON.stringify(a);
          if (tc.extra_content) cur.extra_content = tc.extra_content; // Gemini thought signatures
          cb.onToolDelta?.(pos, cur);
        }
      }
    },
    result({ complete = true } = {}) {
      let content = msg.content;
      let reasoning = msg.reasoning_content;
      // local models without a reasoning parser put their thoughts inline
      const m = /^\s*<think>([\s\S]*?)(<\/think>\s*|$)/.exec(content);
      if (m) { reasoning += m[1]; content = content.slice(m[0].length); }
      const out = { role: 'assistant', content: content || null };
      // always echo reasoning_content (even empty): DeepSeek needs it once thinking is on
      out.reasoning_content = reasoning || '';
      if (details?.length) out.reasoning_details = details;
      const tcs = msg.tool_calls.filter((t) => t.function.name);
      // some servers omit finish_reason after tool calls: accept the calls if the stream ended
      // properly ([DONE] / one JSON reply) or every call's arguments arrived as complete JSON
      const whole = complete || tcs.every((t) => { try { return !!t.function.arguments && (JSON.parse(t.function.arguments), true); } catch { return false; } });
      for (const t of tcs) {
        if (!t.id) t.id = 'call_' + Date.now().toString(36) + (callSeq++).toString(36);
        if (!t.function.arguments) t.function.arguments = '{}';
      }
      if (tcs.length) out.tool_calls = tcs;
      return { message: out, usage, finish: finish || (tcs.length && whole ? 'tool_calls' : null) };
    },
  };
}

export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});
export const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);

export function errorHint(status, text, label = 'API') {
  if (status === 401) return ' — check the API key';
  if (status === 402) return ` — no balance left on your ${label} account`;
  if (status === 403 && /origin/i.test(text || '')) return ' — the server rejected the extension\'s origin';
  if (status === 403) return ' — access denied (key or region)';
  if (status === 404) return ' — check the model name and the base URL';
  return '';
}

// Retries transient failures; `parse(res)` turns a 200 response into { message, usage, finish }.
// onRetry() runs before a request is sent again after a cut stream (the UI drops the partial text).
export async function postStream({ url, headers, payload, signal, retries = 3, label = 'API', parse, onRetry }) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: payload, signal });
      if (RETRY_STATUS.has(res.status) && attempt < retries) {
        res.body?.cancel().catch(() => {});
        const ra = Number(res.headers.get('retry-after'));
        await sleep(ra > 0 && ra < 30 ? ra * 1000 : 1500 * (attempt + 1), signal);
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let msg = text;
        try { const j = JSON.parse(text); msg = j.error?.message || j.message || j.error || text; } catch (_) {}
        throw new ApiError(`${label} ${res.status}: ${String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 300)}${errorHint(res.status, text, label)}`, res.status, text);
      }
      const out = await parse(res);
      // a stream that ends without a finish reason was cut off — treat as a network error (retried)
      if (!out.finish) throw new TypeError('stream ended early');
      return out;
    } catch (e) {
      // network failures (connection reset, stream cut) are retried; API errors and aborts are not
      if (e instanceof ApiError || e.name === 'AbortError' || signal?.aborted || attempt >= retries) {
        if (!(e instanceof ApiError) && e.name !== 'AbortError' && !signal?.aborted) e.message = `network (${label}): ${e.message}`;
        throw e;
      }
      await sleep(1000 * (attempt + 1), signal);
      onRetry?.();
    }
  }
}

export async function chat({ url, baseUrl, apiKey, headers, body, signal, onReasoning, onContent, onToolDelta, onRetry, retries = 3, label }) {
  url ||= String(baseUrl).replace(/\/+$/, '') + '/chat/completions';
  headers ||= apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const payload = JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } });
  return postStream({
    url, headers, payload, signal, retries, label, onRetry,
    parse: async (res) => {
      const acc = createAccumulator();
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        // a server that ignores stream:true answers with one JSON object
        acc.push(await res.json(), { onReasoning, onContent, onToolDelta });
        return acc.result();
      }
      const state = {};
      for await (const ev of sseEvents(res.body, state)) acc.push(ev, { onReasoning, onContent, onToolDelta });
      return acc.result({ complete: !!state.done });
    },
  });
}
