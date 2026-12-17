// One entry point for every provider: OpenAI-style messages in, OpenAI-style assistant message out.
import { chat, ApiError } from './openai.js';
import { anthropicChat } from './anthropic.js';
import { authHeaders } from './providers.js';

const isImg = (p) => p.type === 'image_url';
const textOf = (parts) => parts.filter((p) => !isImg(p)).map((p) => p.text ?? '').join('\n');

// History -> what an OpenAI-compatible server accepts. Deterministic, so prefix caches still hit.
export function toOpenAI(messages, rp) {
  const out = [];
  let moved = [];
  const flush = () => {
    if (!moved.length) return;
    out.push({ role: 'user', content: [{ type: 'text', text: 'Image(s) returned by the tool call above:' }, ...moved] });
    moved = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flush();
    let c = m.content;
    if (Array.isArray(c)) {
      if (!rp.vision) c = textOf(c) || '[image omitted: this model has no vision]';
      else if (m.role === 'tool' && !rp.imagesInTool) {
        // most APIs take images only in user messages: move them right after the tool replies
        moved.push(...c.filter(isImg));
        c = textOf(c) || '(image below)';
      } else if (!c.some(isImg)) c = textOf(c);
    }
    const o = { role: m.role, content: c };
    if (m.role === 'tool') o.tool_call_id = m.tool_call_id;
    if (m.role === 'assistant') {
      if (m.tool_calls?.length) {
        o.tool_calls = m.tool_calls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.function.name, arguments: tc.function.arguments }, ...(tc.extra_content ? { extra_content: tc.extra_content } : {}) }));
      }
      if (rp.thinking === 'deepseek') o.reasoning_content = m.reasoning_content || '';
      if (rp.provider === 'openrouter' && m.reasoning_details) o.reasoning_details = m.reasoning_details;
      if (o.content == null) o.content = o.tool_calls ? null : '';
    }
    out.push(o);
  }
  flush();
  return out;
}

const OPENAI_EFFORT = { off: 'none', low: 'low', high: 'high', max: 'high' };

export function openaiBody(rp, { messages, tools, effort }) {
  const body = { model: rp.model, messages: toOpenAI(messages, rp) };
  if (tools?.length) body.tools = tools;
  if (rp.maxTokens) body[rp.maxTokensParam || 'max_tokens'] = rp.maxTokens;
  const on = effort && effort !== 'off';
  switch (rp.thinking) {
    case 'deepseek':
      if (on) { body.thinking = { type: 'enabled' }; body.reasoning_effort = effort; } else body.thinking = { type: 'disabled' };
      break;
    case 'openai': body.reasoning_effort = OPENAI_EFFORT[effort] || 'low'; break;
    case 'ollama': body.reasoning_effort = on ? (effort === 'low' ? 'low' : 'high') : 'none'; break;
    case 'openrouter': body.reasoning = on ? { effort: effort === 'low' ? 'low' : 'high' } : { effort: 'none' }; break;
    case 'qwen': body.chat_template_kwargs = { enable_thinking: !!on }; body.enable_thinking = !!on; break;
    default: break;
  }
  if (rp.provider === 'openrouter') body.usage = { include: true };
  for (const k of rp.dropParams || []) delete body[k];
  return body;
}

// optional parameters a server may refuse; dropped and retried once, remembered on the profile
const OPTIONAL = ['reasoning_effort', 'reasoning', 'thinking', 'chat_template_kwargs', 'enable_thinking', 'max_completion_tokens', 'max_tokens', 'usage'];
const hasImages = (messages) => messages.some((m) => Array.isArray(m.content) && m.content.some(isImg));

// tools: () => tool list (it depends on rp.vision, which a failed image call switches off)
export async function complete(rp, { messages, tools, effort, signal, onReasoning, onContent, onNote, onRetry }) {
  const headers = authHeaders(rp);
  let body = null;
  const call = () => {
    if (rp.api === 'anthropic') return anthropicChat({ profile: rp, headers, messages, tools: tools(), effort, signal, onReasoning, onContent, onRetry });
    body = openaiBody(rp, { messages, tools: tools(), effort });
    return chat({ url: rp.baseUrl + '/chat/completions', headers, body, signal, onReasoning, onContent, onRetry, label: rp.label || 'API' });
  };
  for (let fix = 0; ; fix++) {
    try {
      return await call();
    } catch (e) {
      if (!(e instanceof ApiError) || fix >= 3 || ![400, 422].includes(e.status)) throw e;
      const text = (e.message + ' ' + (e.body || '')).toLowerCase();
      // the model can't see images: continue without them
      if (rp.vision && hasImages(messages) && /image|vision|multimodal|image_url|modalit/.test(text)) {
        rp.vision = false;
        onNote?.('vision-off');
        continue;
      }
      const bad = body && OPTIONAL.find((k) => k in body && text.includes(k));
      if (bad && rp.api !== 'anthropic') {
        rp.dropParams = [...(rp.dropParams || []), bad];
        if (bad === 'max_completion_tokens') rp.maxTokensParam = 'max_tokens';
        continue;
      }
      if (/does not support tools|tool.{0,20}not supported|tools? (is|are) not supported/.test(text)) {
        throw new ApiError(e.message + ' — this model cannot call tools; pick one with tool calling (function calling)', e.status, e.body);
      }
      throw e;
    }
  }
}
