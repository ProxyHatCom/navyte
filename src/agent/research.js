// Research helpers: search several engines at once and read several pages at once.
// Each page loads in a background tab of the user's own Chrome (their cookies/region, no API keys),
// the text is pulled with chrome.scripting, the tab is closed. Results are merged and compact.

export const DEFAULT_ENGINES = 'Google https://www.google.com/search?q=%s\nBing https://www.bing.com/search?q=%s\nDuckDuckGo https://html.duckduckgo.com/html/?q=%s\nЯндекс https://yandex.ru/search/?text=%s';

// Engines the user can tick in settings. Results are read from the engine's own result page in a
// background tab (the user's cookies and region), so any engine with headings-with-links works.
export const ENGINES = [
  { id: 'google', name: 'Google', code: 'G', url: 'https://www.google.com/search?q=%s' },
  { id: 'bing', name: 'Bing', code: 'B', url: 'https://www.bing.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', code: 'D', url: 'https://html.duckduckgo.com/html/?q=%s' },
  { id: 'yandex', name: 'Yandex', code: 'Y', url: 'https://yandex.ru/search/?text=%s' },
  { id: 'brave', name: 'Brave Search', code: 'Br', url: 'https://search.brave.com/search?q=%s' },
  { id: 'startpage', name: 'Startpage', code: 'S', url: 'https://www.startpage.com/do/search?q=%s' },
  { id: 'ecosia', name: 'Ecosia', code: 'E', url: 'https://www.ecosia.org/search?q=%s' },
  { id: 'qwant', name: 'Qwant', code: 'Q', url: 'https://www.qwant.com/?q=%s' },
  { id: 'mojeek', name: 'Mojeek', code: 'M', url: 'https://www.mojeek.com/search?q=%s' },
  { id: 'yahoo', name: 'Yahoo', code: 'Yh', url: 'https://search.yahoo.com/search?p=%s' },
  { id: 'baidu', name: 'Baidu', code: 'Bd', url: 'https://www.baidu.com/s?wd=%s' },
  { id: 'scholar', name: 'Google Scholar', code: 'GS', url: 'https://scholar.google.com/scholar?q=%s' },
];
export const DEFAULT_ENGINE_IDS = ['google', 'bing', 'duckduckgo', 'yandex'];
// the user's own engines: {id: 'c…', name, url with %s}
export const isEngineUrl = (u) => /^https?:\/\/[^\s]+$/i.test(String(u || '')) && String(u).includes('%s');
const hostOf = (u) => { try { return new URL(u.replace('%s', 'q')).hostname.replace(/^www\./, ''); } catch { return ''; } };
export function allEngines(custom = []) {
  const own = (Array.isArray(custom) ? custom : []).filter((c) => c && c.id && c.name && isEngineUrl(c.url))
    .map((c) => ({ id: c.id, name: String(c.name).slice(0, 40), code: String(c.name).trim().slice(0, 2), url: c.url, custom: true }));
  return [...ENGINES, ...own];
}
export function pickEngines(ids, custom = []) {
  const on = new Set(Array.isArray(ids) && ids.length ? ids : DEFAULT_ENGINE_IDS);
  return allEngines(custom).filter((e) => on.has(e.id));
}
// the old free-text setting ("Name URL" per line) → ticked catalog engines + the user's own
export function enginesFromText(text) {
  const engineIds = [], customEngines = [];
  for (const e of parseEngines(text)) {
    const host = hostOf(e.url);
    if (!host) continue;
    const m = ENGINES.find((x) => x.url === e.url);
    if (m) { if (!engineIds.includes(m.id)) engineIds.push(m.id); continue; }
    const id = 'c' + (customEngines.length + 1);
    customEngines.push({ id, name: e.name, url: e.url });
    engineIds.push(id);
  }
  return { engineIds: engineIds.length ? engineIds : [...DEFAULT_ENGINE_IDS], customEngines };
}

// "Name URL-with-%s" per line; lines starting with # are off
export function parseEngines(text) {
  return String(text || DEFAULT_ENGINES).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => { const m = l.match(/^(.+?)\s+(https?:\/\/\S*%s\S*)$/); return m && { name: m[1], url: m[2] }; })
    .filter(Boolean);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitComplete(tabId, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(l); clearTimeout(t); resolve(v); };
    const l = (id, info) => { if (id === tabId && info.status === 'complete') fin(true); };
    chrome.tabs.onUpdated.addListener(l);
    const t = setTimeout(() => fin(false), timeout);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') fin(true); }).catch(() => fin(false));
  });
}

// Tabs we opened, remembered across a panel close (closing the panel kills this page before
// `finally` runs). The next panel start closes the ones old enough to be orphans.
const OPEN_KEY = 'researchTabs';
let chain = Promise.resolve(); // parallel tabs: serialize the read-modify-write
function remember(tabId, on) {
  chain = chain.then(() => rememberNow(tabId, on));
  return chain;
}
async function rememberNow(tabId, on) {
  try {
    const { [OPEN_KEY]: m = {} } = await chrome.storage.session.get(OPEN_KEY);
    if (on) m[tabId] = Date.now(); else delete m[tabId];
    await chrome.storage.session.set({ [OPEN_KEY]: m });
  } catch { /* ignore */ }
}
export async function closeOrphanTabs(minAge = 90000) {
  try {
    const { [OPEN_KEY]: m = {} } = await chrome.storage.session.get(OPEN_KEY);
    const old = Object.keys(m).filter((id) => Date.now() - m[id] > minAge);
    for (const id of old) { await chrome.tabs.remove(Number(id)).catch(() => {}); delete m[id]; }
    if (old.length) await chrome.storage.session.set({ [OPEN_KEY]: m });
  } catch { /* ignore */ }
}

// Load url in a background tab, run fn(tabId), close the tab. Never hangs: a hard time budget
// (a page stuck in alert() or a busy loop keeps executeScript pending forever) and a stop check.
async function inTab(url, { windowId, timeout = 15000, isStopped }, fn) {
  let tab;
  try { tab = await chrome.tabs.create({ url, windowId, active: false }); } catch (e) { return { error: e.message }; }
  remember(tab.id, true);
  let iv, timer;
  try {
    const work = (async () => {
      await waitComplete(tab.id, timeout);
      if (isStopped?.()) return { error: 'stopped' };
      return await fn(tab.id);
    })();
    const guard = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ error: 'page did not respond in time' }), timeout + 10000);
      iv = setInterval(() => { if (isStopped?.()) resolve({ error: 'stopped' }); }, 200);
    });
    return await Promise.race([work, guard]);
  } catch (e) {
    return { error: e.message };
  } finally {
    clearTimeout(timer); clearInterval(iv);
    chrome.tabs.remove(tab.id).catch(() => {});
    remember(tab.id, false);
  }
}

async function exec(tabId, func, args) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return r?.result;
}

// ---- injected (must be self-contained) ----------------------------------------------
export function extractResults(max) {
  // the engine's own links (google.de vs google.co.uk, ya.ru…) share its brand label:
  // the label before the public suffix, with two-part suffixes like co.uk / com.tr handled
  const brand = (h) => {
    const p = h.toLowerCase().split('.');
    if (p.length < 2) return h;
    const two = p.length >= 3 && p[p.length - 1].length === 2 && /^(co|com|org|net|ac|gov|edu|ne|or|go|gob)$/.test(p[p.length - 2]);
    return p[p.length - (two ? 3 : 2)];
  };
  const base = brand(location.hostname);
  const internal = (h) => brand(h) === base;
  const unwrap = (href) => {
    let u;
    try { u = new URL(href, location.href); } catch { return ''; }
    if (!/^https?:$/.test(u.protocol)) return '';
    if (internal(u.hostname)) {
      // Yahoo: r.search.yahoo.com/…/RU=<encoded url>/RK=…
      const ru = u.pathname.match(/\/RU=([^/]+)/);
      if (ru) { try { const v = decodeURIComponent(ru[1]); if (/^https?:\/\//.test(v)) return v; } catch { /* ignore */ } }
      for (const k of ['uddg', 'url', 'q', 'u']) {
        const v = u.searchParams.get(k);
        if (!v) continue;
        if (/^https?:\/\//.test(v)) return v;
        if (k === 'u' && v.startsWith('a1')) { try { return atob(v.slice(2).replace(/-/g, '+').replace(/_/g, '/')); } catch { /* ignore */ } }
      }
    }
    return u.href;
  };
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const out = [];
  const seen = new Set();
  for (const h of document.querySelectorAll('h2, h3, a.result__a')) {
    if (out.length >= max) break;
    const a = h.closest('a[href]') || h.querySelector('a[href]');
    if (!a) continue;
    // Baidu links are opaque redirects; the real address is on the result block
    const mu = a.closest('[mu]')?.getAttribute('mu');
    const url = (mu && /^https?:\/\//.test(mu) ? mu : '') || unwrap(a.getAttribute('href'));
    if (!url) continue;
    let host;
    try { host = new URL(url).hostname; } catch { continue; }
    if (internal(host) || seen.has(url)) continue;
    const title = clean(h.innerText || h.textContent);
    if (title.length < 3) continue;
    // the result block = the largest ancestor that still holds only this heading
    let box = h;
    for (let i = 0; i < 8 && box.parentElement && box.parentElement !== document.body; i++) {
      if (box.parentElement.querySelectorAll('h2, h3').length > 1) break;
      box = box.parentElement;
    }
    const snippet = clean((box.innerText || '').replace(h.innerText || '', '')).slice(0, 240);
    seen.add(url);
    out.push({ title: title.slice(0, 140), url, snippet });
  }
  const text = (document.body?.innerText || '').slice(0, 3000).toLowerCase();
  const blocked = !out.length && /captcha|unusual traffic|не робот|подтвердите, что|verify you are|are you a robot|before you continue|прежде чем продолжить/.test(text);
  return { results: out, blocked };
}

function extractText(find, maxChars) {
  // card numbers (13–19 digits passing Luhn) are masked like in the page snapshot
  const luhn = (d) => { let sum = 0; for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; } return sum % 10 === 0; };
  const mask = (s) => s.replace(/(?<!\d)\d(?:[ \u00a0\u2009\u202f-]?\d){12,18}(?!\d)/g, (m) => { const d = m.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && luhn(d) ? '•••• ' + d.slice(-4) : m; });
  const clean = (s) => mask(String(s || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim());
  const main = document.querySelector('article, main, [role=main]');
  let text = clean(main?.innerText);
  if (text.length < 400) text = clean(document.body?.innerText);
  if (find) {
    const needles = String(find).toLowerCase().split('|').map((s) => s.trim()).filter(Boolean);
    const ls = text.split('\n');
    const hits = [];
    for (let i = 0; i < ls.length && hits.length < 25; i++) {
      const low = ls[i].toLowerCase();
      if (needles.some((n) => low.includes(n))) hits.push(ls.slice(Math.max(0, i - 1), i + 2).join(' ⏎ ').slice(0, 400));
    }
    return { title: document.title, total: text.length, text: hits.length ? hits.join('\n---\n') : '(no matches) ' + text.slice(0, 600) };
  }
  return { title: document.title, total: text.length, text: text.slice(0, maxChars) };
}

// ---- tools --------------------------------------------------------------------------
const normUrl = (u) => u.replace(/#.*$/, '').replace(/\/$/, '').replace(/^https?:\/\/(www\.)?/, '');

export async function searchAll(query, engines, { windowId, maxPer = 8, isStopped } = {}) {
  if (!query) return 'ERROR: query is empty';
  if (!engines.length) return 'ERROR: no search engines configured (settings)';
  const per = await Promise.all(engines.map(async (e) => {
    const url = e.url.replace('%s', encodeURIComponent(query));
    const r = await inTab(url, { windowId, isStopped }, async (tabId) => {
      for (let i = 0; i < 4; i++) {
        const x = await exec(tabId, extractResults, [maxPer]);
        if (x?.results?.length || x?.blocked || isStopped?.()) return x;
        await sleep(700); // results rendered by JS
      }
      return { results: [] };
    });
    return { engine: e, ...r };
  }));
  const merged = new Map();
  per.forEach(({ engine, results = [] }) => results.forEach((r, rank) => {
    const k = normUrl(r.url);
    const m = merged.get(k) || { ...r, score: 0, by: [] };
    m.score += maxPer - rank;
    m.by.push(engine.code || engine.name[0]);
    if (!m.snippet && r.snippet) m.snippet = r.snippet;
    merged.set(k, m);
  }));
  const list = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, 20);
  const head = per.map((p) => `${p.engine.name} ${p.error ? 'error: ' + p.error.slice(0, 60) : p.blocked ? 'blocked by captcha' : (p.results?.length || 0)}`).join(', ');
  const lines = list.map((r, i) => `${i + 1}. ${r.title} — ${r.url}${r.snippet ? '\n   ' + r.snippet : ''}  [${r.by.join(',')}]`);
  return `Search "${query}" (${head}):\n${lines.join('\n') || '(no results)'}`;
}

// allow(url) = may this page be read (the user's block list); checked again after redirects
export async function readUrls(urls, { windowId, find, maxChars = 3000, isStopped, allow } = {}) {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean).slice(0, 6);
  if (!list.length) return 'ERROR: urls is empty';
  const max = Math.min(Math.max(Number(maxChars) || 3000, 500), 12000);
  const res = await Promise.all(list.map((url) => inTab(url, { windowId, timeout: 20000, isStopped }, async (tabId) => {
    await sleep(600); // let client-side rendering settle
    // every read checks where the tab is now: the page may have redirected meanwhile
    const read = async () => {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (allow && t?.url && !allow(t.url)) return { error: 'redirected to a site on the user\'s blocked list — not read' };
      return exec(tabId, extractText, [find || '', max]);
    };
    let r = await read();
    if (r && !r.error && r.total < 200) { await sleep(1500); r = await read(); }
    return r || { error: 'no text' };
  }).then((r) => ({ url, ...r }))));
  return res.map((r, i) => `=== [${i + 1}] ${r.error ? 'ERROR ' + r.error.slice(0, 100) : r.title} — ${r.url}${r.total > max && !find ? ` (first ${max} of ${r.total} chars)` : ''} ===\n${r.text || ''}`).join('\n\n');
}
