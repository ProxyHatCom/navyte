// Cost accounting from `usage`. Prices are USD per 1M tokens: { in, cached, out, cacheWrite?, offPeak? }.
// DeepSeek: api-docs.deepseek.com/quick_start/pricing (checked 2026-12-17) —
// peak hours 01:00–04:00 and 06:00–10:00 UTC, Mon–Fri; off-peak is half price.
// Other cloud models: the public OpenRouter catalog (same per-token prices as the vendors).

export const DEEPSEEK_PRICES = {
  'deepseek-flash': { in: 0.30, cached: 0.006, out: 1.20, offPeak: 0.5 },
  'deepseek-v4-pro': { in: 1.32, cached: 0.044, out: 3.96, offPeak: 0.5 },
};
export const FREE = { in: 0, cached: 0, out: 0 };

export function isPeak(date = new Date()) {
  const day = date.getUTCDay(); // 0 Sun .. 6 Sat
  if (day === 0 || day === 6) return false;
  const h = date.getUTCHours() + date.getUTCMinutes() / 60;
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

const norm = (id) => String(id || '').toLowerCase().replace(/[-_]?(\d{4}-\d{2}-\d{2}|\d{8})$/, '').replace(/[^a-z0-9]/g, '');

// catalog: { 'vendor/model': { in, cached, out, cacheWrite } }
export function catalogPrice(catalog, model, prefix = '') {
  if (!catalog || !model) return null;
  if (catalog[prefix + model]) return catalog[prefix + model];
  const want = norm(model.includes('/') ? model.split('/').pop() : model);
  let best = null;
  for (const [id, p] of Object.entries(catalog)) {
    if (id.includes(':')) continue; // :free / :batch variants
    if (prefix && !id.startsWith(prefix)) continue;
    if (norm(id.split('/').pop()) === want) { best = p; break; }
  }
  return best;
}

// OpenRouter /models -> catalog
export function parseCatalog(json) {
  const out = {};
  for (const m of json?.data || []) {
    const p = m.pricing || {};
    const per = (v) => (v == null || v === '' ? null : Number(v) * 1e6);
    const pin = per(p.prompt);
    if (pin == null || pin < 0) continue;
    out[m.id] = { in: pin, out: per(p.completion) ?? 0, cached: per(p.input_cache_read) ?? pin, cacheWrite: per(p.input_cache_write) ?? undefined };
  }
  return out;
}

// price of a resolved profile; null = unknown (tokens are still counted)
export function priceFor(rp, catalog) {
  if (rp.prices) return { in: +rp.prices.in || 0, cached: +(rp.prices.cached ?? rp.prices.in) || 0, out: +rp.prices.out || 0 };
  switch (rp.pricing) {
    case 'deepseek': {
      const o = rp.priceOverride; // v0.2 custom prices: { hit, miss, out }
      if (o) return { in: +o.miss || 0, cached: +o.hit || 0, out: +o.out || 0, offPeak: 0.5 };
      return DEEPSEEK_PRICES[rp.model] || catalogPrice(catalog, rp.model, 'deepseek/') || DEEPSEEK_PRICES['deepseek-flash'];
    }
    case 'free': return FREE;
    case 'manual': return rp.local ? FREE : null;
    case 'usage':
    case 'catalog': return catalogPrice(catalog, rp.model, rp.provider === 'openrouter' ? '' : (rp.catalogPrefix || '')) || null;
    default: return null;
  }
}

// Returns { usd, hit, miss, out, reasoning, cacheRate, peak, unknown }
export function costOf(usage, price, { date = new Date() } = {}) {
  const peak = isPeak(date);
  if (!usage) return { usd: 0, hit: 0, miss: 0, out: 0, reasoning: 0, cacheRate: 0, peak, unknown: false };
  const prompt = usage.prompt_tokens || 0;
  let hit = usage.prompt_cache_hit_tokens;
  let miss = usage.prompt_cache_miss_tokens;
  if (hit == null && miss == null) {
    hit = usage.prompt_tokens_details?.cached_tokens || 0;
    miss = prompt - hit;
  }
  hit = hit || 0;
  miss = Math.max(0, miss || 0);
  const out = usage.completion_tokens || 0;
  const reasoning = usage.completion_tokens_details?.reasoning_tokens || 0;
  let usd = 0;
  let unknown = false;
  if (typeof usage.cost === 'number') usd = usage.cost; // OpenRouter reports the exact charge
  else if (price) {
    const k = price.offPeak && !peak ? price.offPeak : 1;
    const write = usage.cache_write_tokens || 0; // Anthropic: cache writes cost more than plain input
    const writePrice = price.cacheWrite ?? price.in * 1.25;
    usd = k * (hit * price.cached + (miss - write) * price.in + write * writePrice + out * price.out) / 1e6;
  } else unknown = true;
  return { usd, hit, miss, out, reasoning, cacheRate: hit + miss ? hit / (hit + miss) : 0, peak, unknown };
}

export function addCost(total, c) {
  total = total || { usd: 0, hit: 0, miss: 0, out: 0, reasoning: 0, calls: 0 };
  return {
    usd: total.usd + c.usd,
    hit: total.hit + c.hit,
    miss: total.miss + c.miss,
    out: total.out + c.out,
    reasoning: total.reasoning + c.reasoning,
    calls: total.calls + 1,
    unknown: !!(total.unknown || c.unknown),
  };
}

export function fmtUsd(usd, unknown = false) {
  if (unknown && !usd) return '$—';
  if (usd === 0) return '$0';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 0.01) return '$' + usd.toFixed(4);
  if (usd < 1) return '$' + usd.toFixed(3);
  return '$' + usd.toFixed(2);
}

export function fmtTok(n) {
  n = n || 0;
  if (n < 1000) return String(n);
  if (n < 1e6) return (n / 1000).toFixed(n < 10000 ? 1 : 0) + 'k';
  return (n / 1e6).toFixed(2) + 'M';
}
