// Anthropic Messages API adapter: the agent keeps OpenAI-style messages; this converts them,
// streams the answer and folds it back into an OpenAI-style assistant message.
import { ApiError, postStream, sseEvents } from './openai.js';

const dataUrl = /^data:([^;]+);base64,(.*)$/s;

function imageBlock(part) {
  const url = part.image_url?.url || '';
  const m = dataUrl.exec(url);
  return m ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } : { type: 'image', source: { type: 'url', url } };
}

const NO_VISION = { type: 'text', text: '[image omitted: this model has no vision]' };
function blocks(content, vision = true) {
  if (content == null) return [];
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  return content.map((p) => (p.type === 'image_url' ? (vision ? imageBlock(p) : NO_VISION) : { type: 'text', text: String(p.text ?? '') })).filter((b) => b.type !== 'text' || b.text);
}

function parseArgs(s) {
  try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }; } catch (_) { return { _raw: String(s) }; }
}

// OpenAI-style history -> { system, messages } (roles alternate, tool results grouped)
export function toAnthropic(messages, { thinking = false, vision = true } = {}) {
  const system = [];
  const out = [];
  const push = (role, content) => {
    if (!content.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...content);
    else out.push({ role, content: [...content] });
  };
  for (const m of messages) {
    if (m.role === 'system') { system.push(...blocks(m.content, vision)); continue; }
    if (m.role === 'user') { push('user', blocks(m.content, vision)); continue; }
    if (m.role === 'tool') {
      const c = blocks(m.content, vision);
      push('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: c.length ? c : [{ type: 'text', text: '(empty)' }] }]);
      continue;
    }
    if (m.role === 'assistant') {
      const c = [];
      if (thinking && Array.isArray(m.thinking_blocks)) c.push(...m.thinking_blocks);
      c.push(...blocks(m.content, vision));
      for (const tc of m.tool_calls || []) c.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: parseArgs(tc.function.arguments) });
      push('assistant', c.length ? c : [{ type: 'text', text: '(no content)' }]);
    }
  }
  // tool_result blocks must open their user turn
  for (const m of out) {
    if (m.role === 'user') m.content.sort((a, b) => (b.type === 'tool_result') - (a.type === 'tool_result'));
  }
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: [{ type: 'text', text: '(continue)' }] });
  return { system, messages: out };
}

// thinking can only stay on if every assistant turn that called tools carries its signed thinking
export function canThink(messages) {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  return messages.slice(lastUser + 1).every((m) => m.role !== 'assistant' || !m.tool_calls?.length || m.thinking_blocks?.length);
}

const BUDGET = { low: 2048, high: 8000, max: 16000 };

export function buildRequest({ profile, messages, tools, effort }) {
  const think = profile.thinking === 'anthropic' && effort && effort !== 'off' && canThink(messages);
  const { system, messages: msgs } = toAnthropic(messages, { thinking: think, vision: profile.vision !== false });
  const budget = BUDGET[effort] || BUDGET.low;
  const body = {
    model: profile.model,
    max_tokens: Math.max(profile.maxTokens || 16000, think ? budget + 4000 : 0),
    system,
    messages: msgs,
    tools: (tools || []).map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })),
    stream: true,
  };
  if (think) body.thinking = { type: 'enabled', budget_tokens: budget };
  // prompt cache: the static prefix (tools + system) and the conversation so far
  if (body.system.length) body.system[body.system.length - 1].cache_control = { type: 'ephemeral' };
  else if (body.tools.length) body.tools[body.tools.length - 1].cache_control = { type: 'ephemeral' };
  const lastMsg = msgs[msgs.length - 1];
  const lastBlock = lastMsg?.content[lastMsg.content.length - 1];
  if (lastBlock && lastBlock.type !== 'thinking') lastBlock.cache_control = { type: 'ephemeral' };
  return body;
}

// Anthropic stream -> { message (OpenAI style), usage (normalized), finish }
export async function parseStream(stream, cb = {}) {
  const msg = { role: 'assistant', content: '', reasoning_content: '' };
  const calls = [];
  const thinking = [];
  const cur = new Map(); // block index -> state
  const usage = { input: 0, read: 0, write: 0, output: 0 };
  let stop = null;
  for await (const ev of sseEvents(stream)) {
    switch (ev.type) {
      case 'message_start': {
        const u = ev.message?.usage || {};
        usage.input = u.input_tokens || 0; usage.read = u.cache_read_input_tokens || 0; usage.write = u.cache_creation_input_tokens || 0;
        usage.output = u.output_tokens || 0;
        break;
      }
      case 'content_block_start': {
        const b = ev.content_block || {};
        if (b.type === 'tool_use') { const c = { id: b.id, type: 'function', function: { name: b.name, arguments: '' } }; calls.push(c); cur.set(ev.index, { kind: 'tool', c }); }
        else if (b.type === 'thinking') { const t = { type: 'thinking', thinking: '', signature: '' }; thinking.push(t); cur.set(ev.index, { kind: 'think', t }); }
        else if (b.type === 'redacted_thinking') { thinking.push({ type: 'redacted_thinking', data: b.data }); }
        else if (b.type === 'text') { cur.set(ev.index, { kind: 'text' }); if (b.text) { msg.content += b.text; cb.onContent?.(b.text); } }
        break;
      }
      case 'content_block_delta': {
        const s = cur.get(ev.index);
        const d = ev.delta || {};
        if (d.type === 'text_delta') { msg.content += d.text; cb.onContent?.(d.text); }
        else if (d.type === 'thinking_delta' && s?.t) { s.t.thinking += d.thinking; msg.reasoning_content += d.thinking; cb.onReasoning?.(d.thinking); }
        else if (d.type === 'signature_delta' && s?.t) s.t.signature += d.signature;
        else if (d.type === 'input_json_delta' && s?.c) s.c.function.arguments += d.partial_json;
        break;
      }
      case 'message_delta':
        if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        if (ev.usage?.output_tokens != null) usage.output = ev.usage.output_tokens;
        break;
      case 'error':
        throw new ApiError('Anthropic: ' + (ev.error?.message || 'stream error'), ev.error?.type === 'overloaded_error' ? 529 : 0, JSON.stringify(ev.error));
      default: break;
    }
  }
  for (const c of calls) if (!c.function.arguments) c.function.arguments = '{}';
  const out = { role: 'assistant', content: msg.content || null, reasoning_content: msg.reasoning_content };
  if (calls.length) out.tool_calls = calls;
  if (thinking.length) out.thinking_blocks = thinking;
  const finish = stop === 'tool_use' ? 'tool_calls' : stop === 'max_tokens' ? 'length' : stop ? 'stop' : null;
  return {
    message: out,
    finish,
    usage: {
      prompt_tokens: usage.input + usage.read + usage.write,
      completion_tokens: usage.output,
      prompt_cache_hit_tokens: usage.read,
      prompt_cache_miss_tokens: usage.input + usage.write,
      cache_write_tokens: usage.write,
    },
  };
}

export async function anthropicChat({ profile, headers, messages, tools, effort, signal, onReasoning, onContent, onRetry, retries = 3 }) {
  const body = buildRequest({ profile, messages, tools, effort });
  return postStream({
    url: profile.baseUrl + '/v1/messages',
    headers,
    payload: JSON.stringify(body),
    signal, retries, label: 'Anthropic', onRetry,
    parse: (res) => parseStream(res.body, { onReasoning, onContent }),
  });
}
