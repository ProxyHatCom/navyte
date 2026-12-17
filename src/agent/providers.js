// Model providers: presets, profiles and how each one is spoken to.
import { BRAND } from '../brand.js';
// A profile = one configured model the user can pick: { id, provider, name, baseUrl, apiKey, model,
//   vision: 'auto'|true|false, thinking: '' (preset default) | style, prices: {in, cached, out} | null, maxTokens }.

// api: 'openai' (Chat Completions) | 'anthropic' (Messages API)
// thinking style — how reasoning depth is requested:
//   deepseek   thinking:{type} + reasoning_effort, reasoning_content must be echoed back
//   openai     reasoning_effort (gpt-5+/o-series), max_completion_tokens
//   openrouter reasoning:{effort} / reasoning:{enabled:false}
//   qwen       chat_template_kwargs.enable_thinking (vLLM / SGLang) + enable_thinking (DashScope)
//   ollama     reasoning_effort (Ollama maps it to `think`)
//   anthropic  thinking:{type:'enabled', budget_tokens}
//   none       nothing is sent: the model's default
// pricing: 'deepseek' (built-in table, off-peak discount) | 'usage' (provider reports $ in usage)
//          | 'catalog' (public OpenRouter price list) | 'free' (local) | 'manual'
export const PROVIDERS = {
  deepseek: {
    label: 'DeepSeek', api: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'], keyUrl: 'https://platform.deepseek.com/api_keys',
    thinking: 'deepseek', vision: true, pricing: 'deepseek', imagesInTool: true, maxTokens: 32000, note: 'cheapest',
  },
  openai: {
    label: 'OpenAI', api: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.6-luna',
    models: ['gpt-5.6-luna', 'gpt-5.6-terra', 'gpt-6-luna', 'gpt-6-sol'], keyUrl: 'https://platform.openai.com/api-keys',
    thinking: 'openai', vision: true, pricing: 'catalog', catalogPrefix: 'openai/', maxTokensParam: 'max_completion_tokens', maxTokens: 16000,
  },
  anthropic: {
    label: 'Anthropic', api: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], keyUrl: 'https://console.anthropic.com/settings/keys',
    thinking: 'anthropic', vision: true, pricing: 'catalog', catalogPrefix: 'anthropic/', maxTokens: 16000,
  },
  gemini: {
    label: 'Google Gemini', api: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'], keyUrl: 'https://aistudio.google.com/apikey',
    thinking: 'openai', vision: true, pricing: 'catalog', catalogPrefix: 'google/', maxTokens: 16000,
  },
  openrouter: {
    label: 'OpenRouter', api: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4.1-flash-1214',
    models: ['deepseek/deepseek-v4.1-flash-1214', 'qwen/qwen3.8-flash', 'anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash', 'openai/gpt-5.6-luna'],
    keyUrl: 'https://openrouter.ai/keys', thinking: 'openrouter', vision: 'auto', pricing: 'usage', maxTokens: 16000, note: 'any model',
  },
  ollama: {
    label: 'Ollama', api: 'openai', baseUrl: 'http://localhost:11434/v1', model: '', models: [], keyless: true, local: true,
    thinking: 'ollama', vision: 'auto', pricing: 'free', maxTokens: 8192, note: 'local',
  },
  lmstudio: {
    label: 'LM Studio', api: 'openai', baseUrl: 'http://localhost:1234/v1', model: '', models: [], keyless: true, local: true,
    thinking: 'none', vision: 'auto', pricing: 'free', maxTokens: 8192, note: 'local',
  },
  custom: {
    label: 'OpenAI-compatible', api: 'openai', baseUrl: '', model: '', models: [], keyless: true,
    thinking: 'none', vision: true, pricing: 'manual', maxTokens: 8192, note: 'vLLM, llama.cpp, Qwen, any /v1',
  },
};

export const THINKING_STYLES = ['deepseek', 'openai', 'openrouter', 'qwen', 'ollama', 'anthropic', 'none'];

export const preset = (p) => PROVIDERS[p?.provider] || PROVIDERS.custom;

export function newProfile(provider = 'deepseek', extra = {}) {
  const pr = PROVIDERS[provider] || PROVIDERS.custom;
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    provider, name: '', baseUrl: pr.baseUrl, apiKey: '', model: pr.model,
    vision: 'auto', thinking: '', prices: null, maxTokens: null, ...extra,
  };
}

// effective settings of a profile, preset defaults filled in
export function resolve(p) {
  const pr = preset(p);
  const vision = p.vision === true || p.vision === false ? p.vision : (p.detected?.vision ?? (pr.vision === 'auto' ? true : pr.vision));
  return {
    ...p,
    api: pr.api,
    baseUrl: String(p.baseUrl || pr.baseUrl || '').trim().replace(/\/+$/, ''),
    model: String(p.model || pr.model || '').trim(),
    thinking: p.thinking || pr.thinking,
    vision,
    pricing: p.prices ? 'manual' : pr.pricing,
    catalogPrefix: pr.catalogPrefix || '',
    label: pr.label,
    imagesInTool: !!pr.imagesInTool,
    maxTokens: Number(p.maxTokens) || pr.maxTokens || 8192,
    maxTokensParam: pr.maxTokensParam || 'max_tokens',
    local: !!pr.local || isLocalUrl(p.baseUrl || pr.baseUrl),
  };
}

export function isLocalUrl(u) {
  return /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/]*\.local(:|\/|$))/i.test(String(u || ''));
}

// "deepseek-flash" -> "DeepSeek Flash", "gpt-5.6-luna" -> "GPT-5.6 Luna", "claude-haiku-5-5" -> "Claude Haiku 5.5"
const WORDS = { deepseek: 'DeepSeek', gpt: 'GPT', vl: 'VL', ai: 'AI', lm: 'LM', moe: 'MoE', it: 'IT', qwq: 'QwQ', glm: 'GLM' };
export function prettyModel(id) {
  let m = String(id || '').split('/').pop().replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, '');
  if (!m) return '';
  m = m.replace(/^gpt-/i, 'GPT-').replace(/(\d)-(\d)(?!\d)/g, '$1.$2');
  return m.split(/[-_:\s]+/).filter(Boolean).map((w, i) => {
    if (/^GPT/.test(w)) return w;
    const k = w.toLowerCase();
    if (WORDS[k]) return WORDS[k];
    if (/^\d+(\.\d+)?[bkm]$/i.test(w)) return w.toUpperCase();
    return i === 0 || /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w;
  }).join(' ').replace(/^GPT (\d)/, 'GPT-$1');
}

export function profileLabel(p) {
  if (p.name) return p.name;
  const pr = preset(p);
  return prettyModel(p.model || pr.model) || pr.label;
}

// v0.2 kept one DeepSeek key in settings: turn it into the first profile.
export function migrate(settings) {
  const s = { ...settings };
  if (!Array.isArray(s.profiles)) s.profiles = [];
  if (!s.profiles.length && s.apiKey) {
    const base = String(s.baseUrl || '').replace(/\/+$/, '');
    const isDs = !base || /api\.deepseek\.com/.test(base);
    const p = newProfile(isDs ? 'deepseek' : 'custom', { id: 'p0', apiKey: s.apiKey, model: s.model || 'deepseek-flash', baseUrl: base || PROVIDERS.deepseek.baseUrl });
    const old = s.prices?.[p.model];
    if (old && isDs) p.priceOverride = old; // custom DeepSeek prices from v0.2 (hit/miss/out)
    s.profiles.push(p);
  }
  delete s.apiKey; delete s.baseUrl; delete s.model; delete s.prices;
  if (!s.profiles.some((p) => p.id === s.profileId)) s.profileId = s.profiles[0]?.id || '';
  return s;
}

export function activeProfile(settings) {
  return settings.profiles?.find((p) => p.id === settings.profileId) || settings.profiles?.[0] || null;
}

// ---- model lists and capability detection -----------------------------------------
async function getJson(url, headers = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

export function authHeaders(rp) {
  if (rp.api === 'anthropic') {
    return { 'x-api-key': rp.apiKey || '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  const h = rp.apiKey ? { Authorization: `Bearer ${rp.apiKey}` } : {};
  if (rp.provider === 'openrouter') { h['HTTP-Referer'] = BRAND.repo; h['X-Title'] = BRAND.name; }
  return h;
}

// [{ id, vision? }]
export async function listModels(p) {
  const rp = resolve(p);
  if (!rp.baseUrl) return [];
  const url = rp.api === 'anthropic' ? rp.baseUrl + '/v1/models?limit=100' : rp.baseUrl + '/models';
  const j = await getJson(url, authHeaders(rp));
  const list = (j.data || j.models || []).map((m) => ({
    id: m.id || m.name,
    vision: m.architecture?.input_modalities ? m.architecture.input_modalities.includes('image') : undefined,
  })).filter((m) => m.id);
  return list.sort((a, b) => a.id.localeCompare(b.id));
}

// best effort: does this model accept images? undefined = unknown
export async function detectVision(p) {
  const rp = resolve(p);
  try {
    if (rp.provider === 'ollama' || /:11434\b/.test(rp.baseUrl)) {
      const root = rp.baseUrl.replace(/\/v1$/, '');
      const r = await fetch(root + '/api/show', { method: 'POST', body: JSON.stringify({ model: rp.model }) });
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j.capabilities)) return j.capabilities.includes('vision');
      }
    }
    if (rp.provider === 'lmstudio' || /:1234\b/.test(rp.baseUrl)) {
      const root = rp.baseUrl.replace(/\/v1$/, '');
      const j = await getJson(root + '/api/v0/models');
      const m = (j.data || []).find((x) => x.id === rp.model);
      if (m?.type) return m.type === 'vlm';
    }
    if (rp.provider === 'openrouter') {
      const m = (await listModels(p)).find((x) => x.id === rp.model);
      if (m?.vision !== undefined) return m.vision;
    }
  } catch (_) {}
  return undefined;
}
