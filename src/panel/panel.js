import { Agent } from '../agent/loop.js';
import { fmtUsd, fmtTok, isPeak, priceFor, parseCatalog } from '../agent/cost.js';
import { complete } from '../agent/llm.js';
import { PROVIDERS, THINKING_STYLES, preset, newProfile, resolve, migrate, activeProfile, profileLabel, listModels, detectVision, isLocalUrl } from '../agent/providers.js';
import { allEngines, isEngineUrl, DEFAULT_ENGINE_IDS, enginesFromText, closeOrphanTabs } from '../agent/research.js';
import { BRAND } from '../brand.js';
import { md, esc } from './md.js';
import { icon, TOOL_ICON } from './icons.js';
import { providerLogo } from './logos.js';
import { t, setLang, applyDom, locale, LANGS } from './i18n.js';
import { stripImages, toMarkdown, toText, fileName, listSessions, loadSession, saveSession, deleteSession, clearSessions, locked, debugLog } from './sessions.js';
import { shapeAnswer } from './answer.js';
import { readAttachment } from './files.js';
import { filesBlock, size as fileSize } from '../agent/attach.js';
import { allSkills, parseSlash, normalizeSkill, BUILTIN } from '../agent/skills.js';
import * as store from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');

const DEFAULTS = {
  profiles: [], profileId: '',
  mode: 'fast', effort: 'low', maxSteps: 150, compactAt: 120000, humanSpeed: 1,
  visionDetail: 'low', shotWidth: 1280, followTab: true, engineIds: DEFAULT_ENGINE_IDS, customEngines: [],
  safety: 'ask', maxUsd: 0.5, blockSites: '', onlySites: '', trustedSites: [],
  theme: 'system', lang: 'auto', skillsOff: [],
};
const MODES = ['fast', 'human', 'research'];
const MODE_ICON = { fast: 'bolt', human: 'cursor', research: 'globe' };
const EFFORTS = ['off', 'low', 'high', 'max'];

let settings = { ...DEFAULTS };
let catalog = null; // OpenRouter price list for cloud models without a built-in price
let agent = null;
let sess = null; // { id, title, created, updated, mode, model, usd, ms, runs, steps, total, log, messages }
let ui = null; // the run block being written
let lastActs = [];
let runPromise = null, savePromise = null;
let atts = []; // files attached to the next message: {key, file, busy, att} (see attachments)
let userSkills = []; // the user's skills (chrome.storage.local `skills`); built-ins are in agent/skills.js
const skills = () => allSkills(userSkills, settings.skillsOff || []);
const logPush = (e) => { if (sess) sess.log.push(e); };

// ---------------------------------------------------------------- settings
async function loadSettings() {
  const { settings: s } = await chrome.storage.local.get('settings');
  const before = JSON.stringify(s || {});
  settings = { ...DEFAULTS, ...migrate({ ...DEFAULTS, ...(s || {}) }) };
  if (!Array.isArray(settings.trustedSites)) settings.trustedSites = [];
  // 1.0: engines were a free-text list; now they are ticked from a catalog
  if (typeof settings.engines === 'string') { if (!s?.engineIds) Object.assign(settings, enginesFromText(settings.engines)); delete settings.engines; }
  if (s && JSON.stringify(stored()) !== before) await saveSettings();
}
const stored = () => { const { llm, ...rest } = settings; return rest; };
async function saveSettings() {
  await chrome.storage.local.set({ settings: stored() });
  settings.llm = currentLlm();
  if (agent) agent.settings = settings;
}

function currentLlm() {
  const p = activeProfile(settings);
  if (!p) return null;
  const rp = resolve(p);
  rp.price = priceFor(rp, catalog);
  return rp;
}

async function loadCatalog(force = false) {
  const { priceCatalog } = await chrome.storage.local.get('priceCatalog');
  catalog = priceCatalog?.data || null;
  const needs = settings.profiles.some((p) => !p.prices && ['catalog', 'usage'].includes(preset(p).pricing));
  if (!needs && !force) return;
  if (!force && priceCatalog && Date.now() - priceCatalog.at < 3 * 86400e3) return;
  try {
    const r = await fetch('https://openrouter.ai/api/v1/models');
    if (!r.ok) return;
    catalog = parseCatalog(await r.json());
    await chrome.storage.local.set({ priceCatalog: { at: Date.now(), data: catalog } });
    settings.llm = currentLlm();
  } catch (_) { /* offline: tokens are still counted */ }
}

// local model servers (Ollama) reject requests that carry an extension Origin: strip it for them
async function syncLocalRules() {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  const origins = [...new Set(settings.profiles.map((p) => resolve(p).baseUrl).filter(isLocalUrl).map((u) => { try { return new URL(u).origin; } catch (_) { return ''; } }).filter(Boolean))];
  const old = await chrome.declarativeNetRequest.getSessionRules();
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: old.map((r) => r.id),
    addRules: origins.slice(0, 50).map((o, i) => ({
      id: i + 1, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
      condition: { urlFilter: `|${o}/`, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest', 'other'] },
    })),
  }).catch(() => {});
}

// ---------------------------------------------------------------- theme, language, icons
const media = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme !== 'light' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
media.addEventListener('change', applyTheme);
function fillIcons(root = document) {
  $$('[data-icon]', root).forEach((el) => { if (!el.firstElementChild) el.innerHTML = icon(el.dataset.icon); });
}
function applyLang() {
  setLang(settings.lang);
  applyDom();
  renderChrome();
}

// ---------------------------------------------------------------- small helpers
const feed = $('#feed');
const input = $('#input');
const sendBtn = $('#sendBtn');
const secs = (ms) => (ms < 1000 ? `${ms} ${t('u_ms')}` : ms < 60000 ? `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} ${t('u_s')}` : `${Math.floor(ms / 60000)} ${t('u_m')} ${Math.round((ms % 60000) / 1000)} ${t('u_s')}`);
const when = (ts) => new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function atBottom() { return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90; }
function stick(fn) { const b = atBottom(); const r = fn(); if (b) feed.scrollTop = feed.scrollHeight; return r; }
function add(html, cls, parent = feed) {
  $('#empty').hidden = true; $('#welcome').hidden = true;
  const el = document.createElement('div');
  if (cls) el.className = cls;
  el.innerHTML = html;
  if (parent) stick(() => parent.appendChild(el)); // null: the caller places it
  return el;
}
function toast(text) {
  const el = $('#toast');
  el.hidden = true; void el.offsetWidth;
  el.textContent = text; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2300);
}
feed.addEventListener('scroll', () => app.classList.toggle('scrolled', feed.scrollTop > 4), { passive: true });

// ---------------------------------------------------------------- labels
function actLabel(a) {
  if (!a) return '';
  const id = a.id != null ? `[${a.id}]` : a.x != null ? `(${Math.round(a.x)},${Math.round(a.y)})` : '';
  switch (a.action) {
    case 'type': return t('tl_type', { id, text: String(a.text ?? '').slice(0, 24) });
    case 'click': return t('tl_click', { id });
    case 'navigate': return t('tl_nav', { url: String(a.url || '').replace(/^https?:\/\/(www\.)?/, '') });
    case 'key': return t('tl_key', { key: a.key });
    case 'scroll': return t('tl_scroll', { dir: a.direction || 'down' });
    case 'wait': return a.text ? t('tl_waitText', { text: a.text }) : t('tl_waitMs', { ms: a.ms });
    case 'select': return t('tl_select', { id, v: a.value });
    default: return t('tl_other', { a: a.action, id });
  }
}
function toolLabel(name, args) {
  if (name === 'act') {
    const acts = Array.isArray(args.actions) ? args.actions : [];
    return acts.length === 1 ? actLabel(acts[0]) : t('tl_actions', { n: acts.length, list: acts.slice(0, 3).map(actLabel).join(', ') + (acts.length > 3 ? '…' : '') });
  }
  if (name === 'run_js') return t('tl_script', { code: String(args.code || '').replace(/\s+/g, ' ').slice(0, 70) });
  if (name === 'read_page') return args.find ? t('tl_find', { q: args.find }) : t('tl_read');
  if (name === 'state') return args.full ? t('tl_stateFull') : t('tl_state');
  if (name === 'screenshot') return t('tl_screenshot');
  if (name === 'tabs') return t('tl_tabs', { a: `${args.action}${args.url ? ' ' + args.url : ''}` });
  if (name === 'search') return t('tl_search', { q: String(args.query || '').slice(0, 60) });
  if (name === 'read_urls') {
    const u = Array.isArray(args.urls) ? args.urls : [args.urls];
    return t('tl_readUrls', { n: u.length, list: u.map((x) => String(x).replace(/^https?:\/\/(www\.)?/, '').slice(0, 28)).join(', ') });
  }
  if (name === 'plan') return t('tl_plan');
  if (name === 'ask_user') return t('tl_ask');
  if (name === 'read_file') return args.find ? t('tl_fileFind', { q: String(args.find).slice(0, 40) }) : args.page != null ? t('tl_filePage', { n: args.page }) : t('tl_file');
  if (name === 'upload_file') return t('tl_upload', { id: args.id != null ? `[${args.id}]` : '' });
  if (name === 'skill') return t('tl_skill', { name: args.name || '' });
  if (name === 'save_skill') return t('tl_saveSkill', { name: args.name || '' });
  return name;
}

// ---------------------------------------------------------------- run blocks
function newRun({ live = true, open = true } = {}) {
  const el = add(`<button class="act-head" aria-expanded="${open}"><span class="orb">${icon('sparkle')}</span><span class="act-title"></span><span class="act-meta"></span><span class="chev">${icon('chevronDown')}</span></button>
    <div class="act-body"><div class="act-inner"><div class="plan-box" hidden></div><div class="act-list"></div></div></div>`, 'run' + (live ? ' live' : '') + (open ? ' open' : ''));
  const head = $('.act-head', el);
  head.onclick = () => { el.classList.toggle('open'); head.setAttribute('aria-expanded', String(el.classList.contains('open'))); };
  return { el, list: $('.act-list', el), title: $('.act-title', el), meta: $('.act-meta', el), plan: $('.plan-box', el), steps: new Map(), tools: new Map(), actsList: null, step: null, n: 0, t0: Date.now(), usd: 0, usdStart: agent?.total?.usd || 0 };
}
function runMeta(r) {
  const parts = [];
  if (r.n) parts.push(r.n === 1 ? t('step1') : t('stepsN', { n: r.n }));
  parts.push(secs(Date.now() - r.t0));
  if (r.usd > 0 || settings.llm?.price) parts.push(fmtUsd(r.usd, !!agent?.total?.unknown));
  r.meta.textContent = parts.join(' · ');
}
function stepEl(n) {
  if (!ui) ui = newRun();
  let s = ui.steps.get(n);
  if (s) return s;
  const line = document.createElement('div');
  line.className = 'stepline';
  const box = document.createElement('div');
  stick(() => { ui.list.append(line, box); });
  s = { line, box, think: null, say: null };
  ui.steps.set(n, s);
  return s;
}
function setTitle(text) { if (ui) ui.title.textContent = text; }

// ---------------------------------------------------------------- agent events
function onEvent(type, d) {
  switch (type) {
    case 'status': setTitle(d.text); break;
    case 'llmStart': {
      ui.step = stepEl(d.step);
      ui.n++;
      setTitle(settings.effort === 'off' ? t('working') : t('thinking'));
      runMeta(ui);
      break;
    }
    case 'reasoning': {
      const s = stepEl(d.step);
      if (!s.think) {
        s.think = document.createElement('details');
        s.think.className = 'think';
        s.think.innerHTML = `<summary>${icon('brain')}<span>${esc(t('reasoning'))}</span></summary><div class="txt"></div>`;
        s.box.appendChild(s.think);
      }
      const txt = $('.txt', s.think);
      stick(() => { txt.textContent += d.delta; });
      break;
    }
    case 'content': {
      const s = stepEl(d.step);
      if (!s.say) { s.say = document.createElement('div'); s.say.className = 'say'; s.say.onclick = () => s.say.classList.toggle('full'); s.box.appendChild(s.say); }
      stick(() => { s.say.textContent += d.delta; });
      break;
    }
    case 'retry': { // the stream was cut and the request is sent again: drop the partial text
      const s = stepEl(d.step);
      s.think?.remove(); s.say?.remove();
      s.think = s.say = null;
      break;
    }
    case 'llmEnd': {
      const s = stepEl(d.step);
      const c = d.cost;
      const cache = c.hit + c.miss > 0 && c.hit > 0 ? `<span class="cache">cache ${Math.round(c.cacheRate * 100)}%</span>` : '';
      s.line.innerHTML = `<span>${secs(d.ms)}</span>${cache}<span class="usd">${fmtUsd(c.usd, c.unknown)}</span>`;
      s.line.title = `in: ${c.hit} cached + ${c.miss} · out: ${c.out} (reasoning ${c.reasoning}) · context ${d.context}`;
      ui.usd = (d.total?.usd || 0) - ui.usdStart;
      runMeta(ui);
      renderCost(d.total, d.context, true);
      logPush({ k: 'step', n: d.step, ms: d.ms, usd: c.usd || 0, in: c.hit + c.miss, cached: c.hit, out: c.out, reasoning: c.reasoning, context: d.context });
      break;
    }
    case 'tool': {
      const s = ui.step || stepEl(0);
      const el = document.createElement('div');
      el.className = 'tool run';
      const label = toolLabel(d.name, d.args);
      el.innerHTML = `<div class="tool-head"><span class="ico">${TOOL_ICON(d.name)}</span><span class="lbl">${esc(label)}</span><span class="ms"></span></div>`;
      if (d.name === 'act' && Array.isArray(d.args.actions) && d.args.actions.length > 1) {
        const ol = document.createElement('ol');
        ol.className = 'acts';
        el.appendChild(ol);
        ui.actsList = ol;
      } else ui.actsList = null;
      const body = document.createElement('div');
      body.className = 'tool-body';
      if (d.name === 'run_js') body.textContent = d.args.code + '\n\n';
      el.appendChild(body);
      $('.tool-head', el).onclick = () => el.classList.toggle('open');
      stick(() => s.box.appendChild(el));
      ui.tools.set(d.id, el);
      logPush({ k: 'tool', id: d.id, name: d.name, label });
      setTitle(label);
      break;
    }
    case 'action': {
      setTitle(`${d.index + 1}/${d.total} · ${actLabel(lastActs[d.index]) || d.label}`);
      if (ui.actsList) {
        $$('li.cur', ui.actsList).forEach((x) => x.classList.remove('cur'));
        const li = document.createElement('li');
        li.className = 'cur';
        li.textContent = actLabel(lastActs[d.index]) || d.label;
        if (ui.actsList.children.length < 60) stick(() => ui.actsList.appendChild(li));
        else if (ui.actsList.children.length === 60) ui.actsList.appendChild(Object.assign(document.createElement('li'), { textContent: '…' }));
      }
      break;
    }
    case 'toolResult': {
      const el = ui.tools.get(d.id);
      if (!el) break;
      el.classList.remove('run');
      $('.ms', el).textContent = secs(d.ms);
      const err = /^ERROR|✗/m.test(d.content.split('\n\n')[0]);
      if (err) el.classList.add('err');
      const le = sess?.log.findLast((e) => e.k === 'tool' && e.id === d.id);
      if (le) { le.ms = d.ms; if (err) le.err = true; }
      $('.tool-body', el).textContent += d.content;
      runMeta(ui);
      break;
    }
    case 'screenshot': {
      const s = ui.step;
      if (!s) break;
      const img = document.createElement('img');
      img.className = 'shot';
      img.alt = t('tl_screenshot');
      img.src = 'data:image/jpeg;base64,' + d.data;
      img.onclick = () => img.classList.toggle('big');
      stick(() => s.box.appendChild(img));
      break;
    }
    case 'plan': renderPlan(d.steps); break;
    case 'ask': {
      add(`<div class="c-title">${icon('ask_user')}<span>${esc(t('agentAsks'))}</span></div><div class="c-text md">${md(d.question)}</div>`, 'card ask');
      logPush({ k: 'ask', text: String(d.question || ''), at: Date.now() });
      setTitle(t('agentAsks'));
      input.placeholder = t('placeholderAnswer');
      input.focus();
      break;
    }
    case 'confirm': renderConfirm(d); break;
    case 'saveSkill': upsertSkill(d); break;
    case 'confirmGone': confirmGone(d.ok); break;
    case 'trustSite': {
      if (d.host && !settings.trustedSites.includes(d.host)) { settings.trustedSites.push(d.host); saveSettings(); }
      break;
    }
    case 'note': if (d.key === 'vision-off') { add(esc(t('visionOff')), 'note'); logPush({ k: 'note', text: t('visionOff') }); } break;
    case 'compacted': add(esc(t('compacted')), 'note'); logPush({ k: 'note', text: t('compacted') }); break;
    case 'done': finishRun(d); break;
  }
}

function renderPlan(steps) {
  if (!ui) return;
  const box = ui.plan;
  box.hidden = !steps?.length;
  const done = (steps || []).filter((s) => s.status === 'done').length;
  box.innerHTML = `<b>${esc(t('plan'))} · ${done}/${(steps || []).length}</b><ol>${(steps || []).map((s) => `<li class="${esc(s.status)}">${esc(s.text)}</li>`).join('')}</ol>`;
}

function renderConfirm(d) {
  const host = d.host || t('thisPage');
  const label = d.kind === 'secret' ? t(d.label === 'card field' ? 'secret_card' : 'secret_password') : d.label;
  const text = t(d.kind === 'skill' && d.detail?.replaces ? 'confirm_skillReplace' : 'confirm_' + d.kind, { host, label });
  const budget = d.kind === 'budget';
  const sk = d.kind === 'skill' ? d.detail : null;
  const el = add(`<div class="c-title">${icon(budget ? 'alert' : 'shield')}<span>${esc(budget ? t('maxUsd').replace(/,.*$/, '') : t('confirmTitle'))}</span></div>
    <div class="c-text">${esc(text)}</div>${d.kind === 'script' ? `<div class="c-code">${esc(d.label)}</div>` : ''}${sk ? `<div class="c-skill"><b>${esc(sk.description)}</b>${sk.sites?.length ? `<small>${esc(t('skillSitesList', { sites: sk.sites.join(', ') }))}</small>` : ''}<div class="c-code">${esc(sk.body)}</div></div>` : ''}
    <div class="c-acts">${sk ? `<button class="btn primary small" data-a="once">${esc(t('skillSave'))}</button><button class="btn small" data-a="deny">${esc(t('skillDont'))}</button>` : budget
      ? `<button class="btn primary small" data-a="once">${esc(t('continue'))}</button><button class="btn small" data-a="deny">${esc(t('stopTask'))}</button>`
      : `<button class="btn primary small" data-a="once">${esc(t('allowOnce'))}</button><button class="btn small" data-a="task">${esc(t('allowTask'))}</button>${d.host ? `<button class="btn small" data-a="site">${esc(t('allowSite', { host: d.host }))}</button>` : ''}<button class="btn small danger" data-a="deny">${esc(t('deny'))}</button>`}</div>`, 'card confirm');
  setTitle(t('confirmTitle'));
  const log = { k: 'confirm', text, ans: '' };
  logPush(log);
  liveConfirm = { el, log };
  el.querySelector('.c-acts').onclick = (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b || !agent || el.classList.contains('resolved')) return;
    const a = b.dataset.a;
    log.ans = a;
    resolveCard(el, a !== 'deny');
    agent.resolveConfirm(a);
  };
  $('button.primary', el)?.focus();
}
// the page dialog was answered in Chrome's own window: its card is no longer a question
let liveConfirm = null;
function confirmGone(ok) {
  const c = liveConfirm;
  if (!c || c.el.classList.contains('resolved')) return;
  c.log.ans = ok ? 'once' : 'deny';
  resolveCard(c.el, ok, 'answeredInPage');
}
function resolveCard(el, ok, key) {
  el.classList.add('resolved');
  el.insertAdjacentHTML('beforeend', `<div class="c-res">${icon(ok ? 'check' : 'x')}<span>${esc(t(key || (ok ? 'allowed' : 'denied')))}</span></div>`);
}

function finishRun(d) {
  const r = ui || newRun({ live: false });
  r.el.classList.remove('live');
  if (!d.success) r.el.classList.add('fail');
  r.title.textContent = t('workedFor', { s: secs(d.ms || 0) });
  r.usd = d.usd || 0;
  r.t0 = Date.now() - (d.ms || 0);
  runMeta(r);
  $('.orb', r.el).innerHTML = icon(d.success ? 'checkCircle' : 'xCircle');
  // a plain-text final answer was already streamed into the step: keep it only in the answer
  const last = r.step;
  if (last?.say && last.say.textContent.trim() === String(d.result || '').trim()) last.say.remove();
  if (!r.tools.size && !r.plan.textContent) r.el.classList.remove('open');
  else setTimeout(() => { r.el.classList.remove('open'); $('.act-head', r.el).setAttribute('aria-expanded', 'false'); }, 900);
  $$('.card.confirm:not(.resolved), .card.ask:not(.resolved)').forEach((c) => c.classList.add('resolved'));
  // short answer in the panel; a long one (or done's report) becomes a document
  const a = shapeAnswer(d, { untitled: t('docUntitled') });
  let doc = null, docSave = Promise.resolve(true);
  if (a.doc) {
    doc = { id: store.newId('d'), title: a.docTitle, words: words(a.doc) };
    const now = Date.now();
    docSave = store.put('docs', { id: doc.id, sid: sess?.id || '', title: doc.title, md: a.doc, created: now, updated: now })
      .then(() => true, (e) => { add(esc(t('saveFailed', { msg: e.message })), 'note'); return false; });
  }
  const shown = { ...d, result: a.text };
  const el = renderAnswer({ ...shown, doc, next: a.next });
  const entry = { k: 'result', text: a.text, ...(doc ? { doc } : {}), ...(a.next.length ? { next: a.next } : {}), success: !!d.success, usd: d.usd || 0, ms: d.ms || 0, at: Date.now() };
  logPush(entry);
  // the writes read sess/settings when they run; stopAndWait() waits for them
  savePromise = docSave.then((saved) => {
    if (!saved) { // the document could not be stored: the full answer goes into the panel and the history instead
      const full = String(a.doc);
      el.replaceWith(renderAnswer({ ...d, result: full, next: a.next }, { attach: false }));
      shown.result = entry.text = full;
      delete entry.doc;
    }
    return Promise.all([saveHistory(shown), persistSession(shown)]);
  });
  ui = null;
  setRunning(false);
}

const words = (s) => (String(s).match(/[\p{L}\p{N}]+/gu) || []).length;
function openDoc(id) { chrome.tabs.create({ url: chrome.runtime.getURL('src/panel/doc.html') + '?id=' + encodeURIComponent(id) }); }
// last = the newest answer: only it offers the follow-up buttons
function renderAnswer(d, { last = true, attach = true } = {}) {
  const ok = !!d.success;
  const chip = d.doc ? `<button class="doc-chip" title="${esc(t('docOpen'))}"><span class="dc-ico">${icon('file')}</span><span class="dc-t"><b>${esc(d.doc.title)}</b><small>${esc(t('docMeta', { n: d.doc.words }))}</small></span><span class="dc-go">${icon('external')}</span></button>` : '';
  const next = last && d.next?.length ? `<div class="next">${d.next.map((s) => `<button class="next-btn"><span>${esc(s)}</span>${icon('arrowUp')}</button>`).join('')}</div>` : '';
  const el = add(`<div class="md">${md(d.result)}</div>${chip}
    <div class="answer-foot"><span class="st ${ok ? 'ok' : 'bad'}">${icon(ok ? 'check' : 'x')}${esc(t(ok ? 'done' : 'failed'))}</span>
    <span class="tab">${secs(d.ms || 0)}</span><span class="sep usd">${fmtUsd(d.usd || 0, !!d.total?.unknown)}</span><span class="spacer"></span>
    <button class="ib copy" title="${esc(t('copy'))}" aria-label="${esc(t('copy'))}">${icon('copy')}</button></div>${next}`, 'answer' + (ok ? '' : ' fail'), attach ? feed : null);
  $('.copy', el).onclick = async (e) => {
    const btn = e.currentTarget;
    // with a document: the whole document
    const full = d.doc ? (await store.get('docs', d.doc.id).catch(() => null))?.md : null;
    await navigator.clipboard.writeText(full || String(d.result ?? ''));
    btn.innerHTML = icon('check');
    toast(t('copied'));
  };
  if (d.doc) $('.doc-chip', el).onclick = () => openDoc(d.doc.id);
  $$('.next-btn', el).forEach((b, i) => { b.onclick = () => { if (agent?.running) return; input.value = d.next[i]; autosize(); submit(); }; });
  return el;
}

// a saved chat: read-only rendering of its log (the agent keeps the real context in sess.messages)
function renderLog(log) {
  let r = null;
  const lastResult = (log || []).findLast((e) => e.k === 'result');
  for (const e of log || []) {
    if (e.k === 'step') continue; // model-call costs: only for the debug log
    if (e.k === 'tool') {
      if (!r) { r = newRun({ live: false, open: false }); r.list.innerHTML = ''; r.count = 0; }
      const row = document.createElement('div');
      row.className = 'tool' + (e.err ? ' err' : '');
      row.innerHTML = `<div class="tool-head"><span class="ico">${TOOL_ICON(e.name)}</span><span class="lbl">${esc(e.label)}</span><span class="ms">${e.ms != null ? secs(e.ms) : ''}</span></div>`;
      r.list.appendChild(row);
      r.count++;
      r.title.textContent = t('stepsN', { n: r.count });
      $('.orb', r.el).innerHTML = icon('checkCircle');
      continue;
    }
    if (e.k !== 'result') r = null;
    if (e.k === 'user' || e.k === 'answer') add(esc(e.text || (e.files?.length ? '' : '—')) + filesHtml(e.files), 'msg-user');
    else if (e.k === 'steer') add(esc(e.text) + filesHtml(e.files), 'msg-user steer');
    else if (e.k === 'ask') add(`<div class="c-title">${icon('ask_user')}<span>${esc(t('agentAsks'))}</span></div><div class="c-text md">${md(e.text)}</div>`, 'card ask resolved');
    else if (e.k === 'confirm') { const c = add(`<div class="c-title">${icon('shield')}<span>${esc(t('confirmTitle'))}</span></div><div class="c-text">${esc(e.text)}</div>`, 'card confirm'); resolveCard(c, e.ans && e.ans !== 'deny'); }
    else if (e.k === 'note') add(esc(e.text), 'note');
    else if (e.k === 'result') { if (r) r.el.classList.toggle('fail', !e.success); r = null; renderAnswer({ result: e.text, success: e.success, usd: e.usd, ms: e.ms, doc: e.doc, next: e.next }, { last: e === lastResult }); }
  }
}

// ---------------------------------------------------------------- cost
let lastTotal = null, lastCtx = 0;
function renderCost(total, ctx, tick = false) {
  lastTotal = total; lastCtx = ctx ?? lastCtx;
  const b = $('#costBtn');
  $('#costUsd').textContent = fmtUsd(total?.usd || 0, !!total?.unknown);
  if (tick) { b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
}
$('#costBtn').onclick = (e) => {
  e.stopPropagation();
  const pop = $('#costPop');
  if (!pop.hidden) return closeFloat(pop);
  closeFloats();
  const tt = lastTotal || { usd: 0, hit: 0, miss: 0, out: 0, reasoning: 0, calls: 0 };
  const rp = settings.llm;
  const p = rp?.price;
  const cache = tt.hit + tt.miss ? Math.round((tt.hit / (tt.hit + tt.miss)) * 100) : 0;
  const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><span>${v}</span></div>`;
  pop.innerHTML = `<div class="muted">${esc(t('cpSession'))}</div><div class="big">${fmtUsd(tt.usd, tt.unknown)}</div>
    ${kv(t('cpCalls'), tt.calls)}
    ${kv(t('cpCached'), `${fmtTok(tt.hit)} · ${cache}%`)}
    ${kv(t('cpUncached'), fmtTok(tt.miss))}
    ${kv(t('cpOut'), `${fmtTok(tt.out)} · ${esc(t('cpThoughts', { n: fmtTok(tt.reasoning) }))}`)}
    ${kv(t('cpContext'), fmtTok(lastCtx))}
    ${p ? kv(t('cpPrice'), `${+p.in.toFixed(3)} / ${+p.cached.toFixed(4)} / ${+p.out.toFixed(3)}`) : ''}
    ${rp?.pricing === 'deepseek' ? kv(t('cpRate'), esc(isPeak() ? t('peak') : t('offpeak'))) : ''}
    ${tt.unknown || (rp && !p && rp.pricing !== 'usage') ? `<div class="note">${esc(t('cpUnknown'))}</div>` : ''}`;
  openFloat(pop);
};

// ---------------------------------------------------------------- floating menus
function openFloat(el, anchor, focus = true) {
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    const below = r.top < innerHeight / 2;
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - 248)) + 'px';
    if (below) { el.style.top = r.bottom + 6 + 'px'; el.style.bottom = ''; el.style.setProperty('--origin', 'top left'); }
    else { el.style.bottom = innerHeight - r.top + 6 + 'px'; el.style.top = ''; el.style.setProperty('--origin', 'bottom left'); }
    anchor.setAttribute('aria-expanded', 'true');
    el._anchor = anchor;
  }
  clearTimeout(el._closing); // reopened while its close animation runs: it must stay open
  el.classList.remove('out');
  el.hidden = false;
  if (focus) $('.mi[aria-checked="true"], .mi', el)?.focus({ preventScroll: true });
}
function closeFloat(el) {
  if (el.hidden || el.classList.contains('out')) return;
  el._anchor?.setAttribute('aria-expanded', 'false');
  el.classList.add('out');
  el._closing = setTimeout(() => { el.hidden = true; el.classList.remove('out'); }, 140);
}
function closeFloats() { $$('.menu, .pop').forEach(closeFloat); }
document.addEventListener('click', (e) => { if (!e.target.closest('.menu, .pop, [aria-haspopup]')) closeFloats(); });
// provider tile: its logo; a custom server gets a globe
const markHtml = (provider) => `<span class="mark">${providerLogo(provider) || icon('globe')}</span>`;
function menuItem({ v, ico, provider, title, sub, checked }) {
  return `<button class="mi" role="menuitemradio" aria-checked="${!!checked}" data-v="${esc(v)}">${provider ? markHtml(provider) : ico ? icon(ico) : ''}<span class="t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${checked !== undefined ? `<span class="ck">${icon('check')}</span>` : ''}</button>`;
}
const isOpen = (el) => !el.hidden && !el.classList.contains('out');
function toggleMenu(menu, anchor, html, onPick) {
  if (isOpen(menu)) return closeFloat(menu);
  closeFloats();
  menu.innerHTML = html;
  menu.onclick = (e) => { const b = e.target.closest('.mi'); if (!b) return; closeFloat(menu); onPick(b.dataset.v); };
  openFloat(menu, anchor);
}
$('#modelBtn').onclick = (e) => {
  e.stopPropagation();
  const items = settings.profiles.map((p) => menuItem({ v: p.id, provider: p.provider, title: profileLabel(p), sub: `${preset(p).label}${p.model && p.name ? ' · ' + p.model : ''}`, checked: p.id === settings.profileId })).join('');
  toggleMenu($('#modelMenu'), e.currentTarget, `${items}${items ? '<hr>' : ''}${menuItem({ v: '+add', ico: 'plus', title: t('addModel') })}${items ? menuItem({ v: '+manage', ico: 'gear', title: t('manageModels') }) : ''}`, (v) => {
    if (v === '+add') return openProfile(null);
    if (v === '+manage') return openSheet('settings');
    settings.profileId = v;
    saveSettings();
    renderChrome();
  });
};
$('#modeBtn').onclick = (e) => {
  e.stopPropagation();
  toggleMenu($('#modeMenu'), e.currentTarget, MODES.map((m) => menuItem({ v: m, ico: MODE_ICON[m], title: t('mode_' + m), sub: t('modeHint_' + m), checked: settings.mode === m })).join(''), (v) => {
    settings.mode = v; saveSettings(); renderChrome();
  });
};
$('#effortBtn').onclick = (e) => {
  e.stopPropagation();
  toggleMenu($('#effortMenu'), e.currentTarget, EFFORTS.map((m) => menuItem({ v: m, ico: m === 'off' ? 'bolt' : 'brain', title: t('effort_' + m), sub: t('effortHint_' + m), checked: settings.effort === m })).join(''), (v) => {
    settings.effort = v; saveSettings(); renderChrome();
  });
};
$('#followBtn').onclick = () => { settings.followTab = settings.followTab === false; saveSettings(); renderChrome(); };

// header, composer chips, empty state
function renderChrome() {
  const p = activeProfile(settings);
  $('#modelName').textContent = p ? profileLabel(p) : t('noModel');
  $('#modeBtn').innerHTML = `${icon(MODE_ICON[settings.mode] || 'bolt')}<span>${esc(t('mode_' + settings.mode))}</span>`;
  $('#modeBtn').title = t('modeHint_' + settings.mode);
  $('#modeBtn').classList.toggle('accent', settings.mode !== 'fast');
  $('#effortBtn').innerHTML = `${icon('brain')}<span>${esc(t('effort_' + settings.effort))}</span>`;
  $('#effortBtn').title = `${t('think')}: ${t('effortHint_' + settings.effort)}`;
  const f = $('#followBtn');
  const on = settings.followTab !== false;
  f.setAttribute('aria-pressed', String(on));
  f.innerHTML = icon(on ? 'eye' : 'eyeOff');
  f.title = t(on ? 'followOn' : 'followOff');
  f.setAttribute('aria-label', f.title);
  $('#emptyTitle').textContent = settings.mode === 'research' ? t('emptyTitleResearch') : t('emptyTitle');
  $('#examples').innerHTML = (t('examples_' + settings.mode) || []).map((x) => `<button>${esc(x)}</button>`).join('');
  const hasFeed = !!feed.querySelector(':scope > :not(#empty):not(#welcome)');
  app.classList.toggle('no-model', !p && !hasFeed);
  $('#welcome').hidden = hasFeed || !!p;
  $('#empty').hidden = hasFeed || !p;
  if (!p) renderWelcome();
  setRunning(!!agent?.running);
}
function renderWelcome() {
  const order = ['deepseek', 'openrouter', 'openai', 'anthropic', 'gemini', 'ollama', 'lmstudio', 'custom'];
  $('#welcomeProviders').innerHTML = order.map((k) => `<button class="prow" data-p="${k}">${markHtml(k)}<span class="t"><b>${esc(PROVIDERS[k].label)}${k === 'deepseek' ? ` · ${esc(t('recommended'))}` : ''}</b><small>${esc(t('pn_' + k))}</small></span><span class="go">${icon('chevronRight')}</span></button>`).join('');
}
$('#welcomeProviders').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) openProfile(null, b.dataset.p); };

// ---------------------------------------------------------------- skills
async function loadSkills() { userSkills = (await chrome.storage.local.get('skills')).skills || []; }
const saveSkills = () => chrome.storage.local.set({ skills: userSkills });
function upsertSkill(sk) {
  const old = userSkills.find((x) => x.name === sk.name);
  const now = Date.now();
  const rec = { ...old, ...sk, id: old?.id || 's' + now.toString(36), enabled: old ? old.enabled !== false : true, created: old?.created || now, updated: now };
  userSkills = [...userSkills.filter((x) => x !== old), rec];
  saveSkills();
  if (!$('#settings').hidden) renderSkills();
  toast(t('skillSaved', { name: sk.name }));
}
// built-in skills: their description in the UI language (the model reads the English one)
const skillDesc = (k) => (k.builtin ? t('skd_' + k.name.replace(/-/g, '_')) : k.description);
function renderSkills() {
  const rows = skills().map((k) => `<button class="prow${k.enabled ? '' : ' off'}" data-id="${esc(k.id)}"><span class="mark">${icon('wand')}</span><span class="t"><b>${esc(k.name)}${k.builtin ? ` <em>${esc(t('skillBuiltinTag'))}</em>` : ''}</b><small>${esc(k.sites?.length ? k.sites.join(', ') + ' · ' : '')}${esc(skillDesc(k))}</small></span>${k.enabled ? '' : `<span class="badge muted">${esc(t('vision_off'))}</span>`}<span class="go">${icon('chevronRight')}</span></button>`).join('');
  $('#skillList').innerHTML = rows + `<button class="prow add" data-id="+"><span class="mark">${icon('plus')}</span><span class="t"><b>${esc(t('skillNew'))}</b></span></button>`;
}
$('#skillList').onclick = (e) => {
  const b = e.target.closest('.prow');
  if (b) openSkill(b.dataset.id === '+' ? null : skills().find((k) => k.id === b.dataset.id));
};
let editingSkill = null;
function openSkill(k) {
  editingSkill = k;
  const builtin = !!k?.builtin;
  $('#kTitle').textContent = k ? k.name : t('skillNew');
  $('#kBuiltin').hidden = !builtin;
  $('#kName').value = k?.name || '';
  $('#kDesc').value = k ? skillDesc(k) : '';
  $('#kSites').value = (k?.sites || []).join('\n');
  $('#kBody').value = k?.body || '';
  for (const id of ['#kName', '#kDesc', '#kSites', '#kBody']) $(id).readOnly = builtin;
  $('#kDel').hidden = !k || builtin;
  $('#kDel').classList.remove('armed'); $('#kDel').textContent = t('delete');
  $('#kErr').textContent = '';
  const on = k ? k.enabled !== false : true;
  seg($('#kOn'), on ? 'on' : 'off', () => {});
  openSheet('skillSheet');
}
$('#kSave').onclick = () => {
  const k = editingSkill;
  const on = $('#kOn [aria-checked="true"]')?.dataset.v !== 'off';
  if (k?.builtin) {
    settings.skillsOff = on ? (settings.skillsOff || []).filter((x) => x !== k.id) : [...new Set([...(settings.skillsOff || []), k.id])];
    saveSettings();
  } else {
    let sk;
    try { sk = normalizeSkill({ name: $('#kName').value, description: $('#kDesc').value, sites: $('#kSites').value, body: $('#kBody').value }); } catch (e) { $('#kErr').textContent = e.message; return; }
    const clash = userSkills.find((x) => x.name === sk.name && x.id !== k?.id);
    if (clash) { $('#kErr').textContent = t('skillExists', { name: sk.name }); return; }
    const now = Date.now();
    const rec = { ...k, ...sk, id: k?.id || 's' + now.toString(36), enabled: on, created: k?.created || now, updated: now };
    userSkills = [...userSkills.filter((x) => x.id !== rec.id), rec];
    saveSkills();
  }
  renderSkills();
  closeSheet($('#skillSheet'));
};
$('#kDel').onclick = (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = t('sure'); return; }
  b.classList.remove('armed'); b.textContent = t('delete');
  userSkills = userSkills.filter((x) => x.id !== editingSkill?.id);
  saveSkills();
  renderSkills();
  closeSheet($('#skillSheet'));
};
// "/" at the start of the input: pick a skill to use for this message
const slashMenu = $('#slashMenu');
function updateSlash() {
  const m = input.value.match(/^\/([\p{L}\p{N}-]*)$/u);
  const list = m ? skills().filter((k) => k.enabled && k.name.startsWith(m[1].toLowerCase())) : [];
  if (!list.length) { if (isOpen(slashMenu)) closeFloat(slashMenu); return; }
  slashMenu.innerHTML = list.map((k) => menuItem({ v: k.name, ico: 'wand', title: '/' + k.name, sub: skillDesc(k) })).join('');
  slashMenu.onclick = (e) => { const b = e.target.closest('.mi'); if (b) pickSlash(b.dataset.v); };
  openFloat(slashMenu, $('#composer'), false);
}
function pickSlash(name) {
  input.value = `/${name} `;
  closeFloat(slashMenu);
  autosize();
  input.focus();
}
input.addEventListener('input', updateSlash);
input.addEventListener('keydown', (e) => {
  if (!isOpen(slashMenu) || e.isComposing) return;
  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); pickSlash($('.mi', slashMenu).dataset.v); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); $('.mi', slashMenu)?.focus(); }
}, true);

// ---------------------------------------------------------------- attachments
// Files are read right away in the panel (nothing leaves the browser); on send they are stored in
// IndexedDB with the chat, so the agent can read more of them later or upload them to a site.
const MAX_ATTS = 10;
const attBox = $('#atts');
const SIZE_UNITS = { ru: ['Б', 'КБ', 'МБ'], fr: ['o', 'Ko', 'Mo'] };
const sizeLabel = (n) => { const u = SIZE_UNITS[locale().slice(0, 2)]; return u ? fileSize(n).replace(/ B$/, ' ' + u[0]).replace(/ KB$/, ' ' + u[1]).replace(/ MB$/, ' ' + u[2]) : fileSize(n); };
function renderAtts() {
  attBox.hidden = !atts.length;
  attBox.innerHTML = atts.map((a) => {
    const img = a.att?.kind === 'image' && a.att.images?.[0]?.url;
    const bad = a.att?.kind === 'binary';
    const sub = a.busy ? t('attReading') : bad ? t('attNoText') : sizeLabel(a.file.size);
    const tip = [a.file.name, a.att?.info, a.att?.note].filter(Boolean).join(' — ');
    return `<div class="att${a.busy ? ' busy' : ''}${bad ? ' warn' : ''}" title="${esc(tip)}"><span class="att-ico">${img ? `<img src="${img}" alt="">` : icon('file')}</span>`
      + `<span class="att-t"><b>${esc(a.file.name)}</b><small>${esc(sub)}</small></span>`
      + `<button class="ib sm att-x" data-key="${a.key}" title="${esc(t('attRemove'))}" aria-label="${esc(t('attRemove'))}">${icon('x')}</button></div>`;
  }).join('');
  updateSend();
}
function addFiles(list) {
  for (const file of list) {
    if (atts.length >= MAX_ATTS) { toast(t('attMax', { n: MAX_ATTS })); break; }
    const a = { key: Math.random().toString(36).slice(2), file, busy: true, att: null };
    atts.push(a);
    readAttachment(file)
      .catch((e) => ({ name: file.name, type: file.type, size: file.size, kind: 'binary', info: file.type || 'file', note: 'could not read it: ' + e.message }))
      .then((att) => { a.att = att; a.busy = false; if (atts.includes(a)) renderAtts(); });
  }
  renderAtts();
  input.focus();
}
// on send: store the files with the chat → records for the agent (text, images, original for upload)
async function takeFiles() {
  const list = atts.filter((a) => a.att);
  atts = [];
  renderAtts();
  const out = [];
  for (const a of list) {
    const r = { ...a.att, id: store.newId('f'), sid: sess?.id || '', name: a.file.name, type: a.file.type || a.att.type || '', size: a.file.size, lastModified: a.file.lastModified, created: Date.now() };
    try { await store.put('files', { ...r, blob: a.file }); } catch (e) { add(esc(t('saveFailed', { msg: e.message })), 'note'); }
    out.push(r);
  }
  return out;
}
const filesLog = (files) => (files?.length ? { files: files.map((f) => ({ id: f.id, name: f.name, size: f.size })) } : {});
const filesHtml = (files) => (files?.length ? `<div class="msg-files">${files.map((f) => `<span class="msg-file">${icon('paperclip')}${esc(f.name)}</span>`).join('')}</div>` : '');
// a message that can only be text (answer, steering): the files as a note, images via read_file
const withFiles = (text, files) => (files?.length ? `${text || '(files for the task)'}\n\n${filesBlock(files, { vision: settings.llm?.vision !== false, images: false }).text}` : text);

attBox.addEventListener('click', (e) => {
  const b = e.target.closest('.att-x');
  if (!b) return;
  atts = atts.filter((a) => a.key !== b.dataset.key);
  renderAtts();
});
$('#attachBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
// drag & drop anywhere on the panel
let dragDepth = 0;
const dragsFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', (e) => { if (!dragsFiles(e)) return; e.preventDefault(); dragDepth++; app.classList.add('dragging'); });
document.addEventListener('dragover', (e) => { if (dragsFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
document.addEventListener('dragleave', (e) => { if (!dragsFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; app.classList.remove('dragging'); } });
document.addEventListener('drop', (e) => {
  if (!dragsFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  app.classList.remove('dragging');
  addFiles([...e.dataTransfer.files]);
});

// ---------------------------------------------------------------- run
function setRunning(on) {
  sendBtn.classList.toggle('stop', on);
  app.classList.toggle('running', on);
  sendBtn.title = on ? t('stop') : t('send');
  sendBtn.setAttribute('aria-label', sendBtn.title);
  input.placeholder = agent?.pendingAsk ? t('placeholderAnswer') : on ? t('placeholderRun') : t('placeholder');
  updateSend();
}
function updateSend() { sendBtn.disabled = !(sendBtn.classList.contains('stop') || input.value.trim() || atts.length); }

async function targetTabId() {
  const q = new URLSearchParams(location.search).get('tab');
  if (q) return Number(q);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function submit() {
  const text = input.value.trim();
  if (atts.some((a) => a.busy)) { toast(t('attWait')); return; }
  if (agent?.pendingAsk) {
    const files = await takeFiles();
    add(esc(text || (files.length ? '' : '—')) + filesHtml(files), 'msg-user');
    $$('.card.ask:not(.resolved)').forEach((c) => c.classList.add('resolved'));
    logPush({ k: 'answer', text, ...filesLog(files), at: Date.now() });
    input.value = ''; autosize();
    agent.answer(withFiles(text, files));
    setRunning(true);
    return;
  }
  if (agent?.running) {
    if (!text && !atts.length) return;
    const files = await takeFiles();
    const html = esc(text) + filesHtml(files);
    if (ui) add(html, 'msg-user steer', ui.list); else add(html, 'msg-user steer');
    logPush({ k: 'steer', text, ...filesLog(files), at: Date.now() });
    agent.say(withFiles(text, files));
    input.value = ''; autosize();
    return;
  }
  if (!text && !atts.length) return;
  if (!activeProfile(settings)) { toast(t('needModel')); return openProfile(null); }
  const tabId = await targetTabId();
  if (!tabId) return;
  const slash = parseSlash(text, skills());
  const task = (slash ? slash.rest : text) || (atts.length ? t('attTask') : text);
  input.value = ''; autosize();
  closeFloats();
  $$('.answer .next').forEach((n) => n.remove());
  if (!sess) sess = newSession(task);
  const files = await takeFiles();
  add(esc(text) + filesHtml(files), 'msg-user');
  logPush({ k: 'user', text, ...filesLog(files), at: Date.now() });
  if (!agent) agent = makeAgent();
  settings.llm = currentLlm();
  agent.settings = settings;
  agent.skills = skills();
  lastActs = [];
  ui = newRun();
  setTitle(t('reading'));
  setRunning(true);
  runPromise = agent.run(task, tabId, { files, forced: slash ? [slash.skill] : [] }).catch((e) => { onEvent('done', { task, result: t('error', { msg: e.message }), success: false, ms: 0, usd: 0 }); });
}

// events of an agent that was abandoned (see stopAndWait) are dropped: it must not touch the new chat
function makeAgent() {
  const a = new Agent({ settings, t, emit: (type, d) => { if (a === agent) wrapEmit(type, d); }, files: { get: async (id) => { const f = await store.get('files', id); return f && f.sid === (sess?.id || '') ? f : null; } } });
  return a;
}
function wrapEmit(type, d) {
  if (type === 'tool' && d.name === 'act') lastActs = Array.isArray(d.args.actions) ? d.args.actions : [];
  if (!ui && type !== 'done' && type !== 'trustSite') ui = newRun();
  onEvent(type, d);
}

sendBtn.onclick = () => {
  // while running the button is "stop"; typed text is sent only as an answer to ask_user (Enter steers)
  if (agent?.running && !(agent.pendingAsk && (input.value.trim() || atts.length))) agent.stop();
  else submit();
};
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const float = $$('.menu, .pop').find((m) => !m.hidden);
  if (float) return closeFloat(float);
  const sheet = $$('.sheet').filter((s) => !s.hidden).pop();
  if (sheet) return closeSheet(sheet);
  if (agent?.running) agent.stop();
});
function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px'; updateSend(); }
input.addEventListener('input', autosize);
$('#examples').addEventListener('click', (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  input.value = e.target.textContent;
  autosize();
  input.focus();
});

async function stopAndWait() {
  if (agent?.running) {
    agent.stop();
    // let the stopped run finish; bounded so a stuck tool can never freeze the panel
    await Promise.race([runPromise, new Promise((r) => setTimeout(r, 15000))]);
    if (agent.running) {
      // still stuck: abandon it, the next run gets a fresh agent. Its late cleanup must not
      // detach the debugger from a tab the next agent is driving.
      agent.browser.dispose();
      await agent.browser.detachAll(); // release its tabs now; its own late cleanup finds nothing left
      agent = null; ui = null; setRunning(false);
    }
  }
  await savePromise; // its chat/history writes land before anything re-reads them
}
function clearFeed() {
  ui = null;
  feed.querySelectorAll(':scope > :not(#empty):not(#welcome)').forEach((n) => n.remove());
  renderCost(null, 0);
  renderChrome();
}
$('#newBtn').onclick = resetCurrent;

// ---------------------------------------------------------------- sheets
function openSheet(id) {
  closeFloats();
  const el = $('#' + id);
  if (id === 'settings') fillSettings();
  if (id === 'history') renderHistory();
  el.classList.remove('out');
  el.hidden = false;
  app.classList.add('covered');
  $('[data-close]', el).focus({ preventScroll: true });
}
function closeSheet(el) {
  closeFloats(); // a menu opened from the sheet (the model list) must not stay over the panel
  el.classList.add('out');
  setTimeout(() => {
    el.hidden = true; el.classList.remove('out');
    if (!$$('.sheet').some((s) => !s.hidden)) { app.classList.remove('covered'); input.focus({ preventScroll: true }); }
  }, 280);
}
$$('[data-close]').forEach((b) => (b.onclick = () => closeSheet(b.closest('.sheet'))));
$('#setBtn').onclick = () => openSheet('settings');
$('#histBtn').onclick = () => openSheet('history');

function seg(el, value, onPick) {
  $$('button', el).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === value)));
  if (onPick) el.onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { seg(el, b.dataset.v); onPick(b.dataset.v); } };
}

function fillSettings() {
  renderProfiles();
  renderSkills();
  seg($('#safetySeg'), settings.safety, (v) => { settings.safety = v; $('#safetyHint').textContent = t('safetyHint_' + v); saveSettings(); });
  $('#safetyHint').textContent = t('safetyHint_' + settings.safety);
  $('#sMaxUsd').value = settings.maxUsd;
  $('#sBlock').value = settings.blockSites || '';
  $('#sOnly').value = settings.onlySites || '';
  $('#sTrusted').value = (settings.trustedSites || []).join('\n');
  $('#sSteps').value = settings.maxSteps;
  $('#sSpeed').value = settings.humanSpeed;
  $('#sSpeedVal').textContent = '×' + settings.humanSpeed;
  $('#sDetail').value = settings.visionDetail;
  $('#sCompact').value = settings.compactAt;
  renderEngines();
  seg($('#themeSeg'), settings.theme, (v) => { settings.theme = v; applyTheme(); saveSettings(); });
  const ls = $('#langSel');
  ls.innerHTML = [['auto', t('lang_auto')], ...Object.entries(LANGS)].map(([v, name]) => `<option value="${v}">${esc(name)}</option>`).join('');
  ls.value = LANGS[settings.lang] ? settings.lang : 'auto';
  ls.onchange = () => { settings.lang = ls.value; applyLang(); fillSettings(); saveSettings(); };
  $('#verText').textContent = chrome.runtime.getManifest().version;
  $('#repoLink').href = BRAND.repo;
}
const onSet = (sel, fn) => $(sel).addEventListener('change', (e) => { fn(e.target.value); saveSettings(); toast(t('saved')); });
onSet('#sMaxUsd', (v) => { settings.maxUsd = Math.max(0, Number(v) || 0); });
onSet('#sBlock', (v) => { settings.blockSites = v.trim(); });
onSet('#sOnly', (v) => { settings.onlySites = v.trim(); });
onSet('#sTrusted', (v) => { settings.trustedSites = v.split(/\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean); });
onSet('#sSteps', (v) => { settings.maxSteps = Math.max(5, Number(v) || DEFAULTS.maxSteps); });
onSet('#sDetail', (v) => { settings.visionDetail = v; });
onSet('#sCompact', (v) => { settings.compactAt = Math.max(20000, Number(v) || DEFAULTS.compactAt); });
function renderEngines() {
  const on = new Set(settings.engineIds?.length ? settings.engineIds : DEFAULT_ENGINE_IDS);
  const host = (u) => { try { return new URL(u.replace('%s', 'q')).hostname.replace(/^www\./, ''); } catch { return u; } };
  $('#engineList').innerHTML = allEngines(settings.customEngines).map((e) => `<label class="row ebox-row"><span class="e-name">${esc(e.name)}<small>${esc(host(e.url))}</small></span>${e.custom ? `<button class="ib sm e-del" data-del="${esc(e.id)}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">${icon('x')}</button>` : ''}<input type="checkbox" class="ebox" data-id="${esc(e.id)}"${on.has(e.id) ? ' checked' : ''}></label>`).join('')
    + `<form class="row e-add" id="engineAdd"><input id="eName" maxlength="40" placeholder="${esc(t('engineName'))}" aria-label="${esc(t('engineName'))}"><input id="eUrl" placeholder="https://…?q=%s" aria-label="${esc(t('engineUrl'))}" spellcheck="false"><button class="btn small" type="submit">${esc(t('engineAdd'))}</button></form>`;
}
$('#engineList').addEventListener('change', (e) => {
  if (!e.target.classList.contains('ebox')) return;
  const ids = $$('#engineList input.ebox:checked').map((x) => x.dataset.id);
  if (!ids.length) { e.target.checked = true; toast(t('engineNeedOne')); return; }
  settings.engineIds = ids;
  saveSettings();
  toast(t('saved'));
});
$('#engineList').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (!del) return;
  e.preventDefault();
  const id = del.dataset.del;
  settings.customEngines = (settings.customEngines || []).filter((c) => c.id !== id);
  settings.engineIds = (settings.engineIds || []).filter((x) => x !== id);
  if (!settings.engineIds.length) settings.engineIds = [...DEFAULT_ENGINE_IDS];
  saveSettings();
  renderEngines();
});
$('#engineList').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#eName').value.trim(), url = $('#eUrl').value.trim();
  if (!name || !isEngineUrl(url)) { toast(t('engineBad')); return; }
  const list = settings.customEngines || [];
  const id = 'c' + (Math.max(0, ...list.map((c) => Number(String(c.id).slice(1)) || 0)) + 1);
  settings.customEngines = [...list, { id, name, url }];
  settings.engineIds = [...(settings.engineIds?.length ? settings.engineIds : DEFAULT_ENGINE_IDS), id];
  saveSettings();
  renderEngines();
  toast(t('saved'));
});
// the full log of a chat (what was shown, the documents, the raw model conversation) → a file + clipboard
async function copyLog(rec) {
  if (!rec) { toast(t('logNone')); return; }
  const docs = await store.bySession('docs', rec.id).catch(() => []);
  const text = debugLog({ rec, docs, settings: stored(), version: chrome.runtime.getManifest().version, ua: navigator.userAgent });
  download(fileName(rec, 'log.md'), text, 'text/markdown');
  await navigator.clipboard.writeText(text).catch(() => {});
  toast(t('logSaved'));
}
$('#sLogBtn').onclick = async () => {
  // the open chat as it is now (also mid-run), else the latest saved one
  let rec = null;
  if (sess) rec = { ...sess, messages: stripImages(agent?.messages?.length ? agent.messages : sess.messages || []), total: agent?.total || sess.total, usd: agent?.total?.usd ?? sess.usd };
  else { const list = await listSessions(); if (list[0]) rec = await loadSession(list[0].id); }
  copyLog(rec);
};
$('#sSpeed').oninput = (e) => ($('#sSpeedVal').textContent = '×' + e.target.value);
onSet('#sSpeed', (v) => { settings.humanSpeed = Number(v) || 1; });
$('#sReset').onclick = async (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = t('resetSure'); setTimeout(() => { b.classList.remove('armed'); b.textContent = t('resetDefaults'); }, 4000); return; }
  b.classList.remove('armed'); b.textContent = t('resetDefaults');
  settings = { ...DEFAULTS, profiles: settings.profiles, profileId: settings.profileId };
  await saveSettings();
  applyTheme(); applyLang(); fillSettings();
};

function renderProfiles() {
  const rows = settings.profiles.map((p) => {
    const rp = resolve(p);
    const on = p.id === settings.profileId;
    return `<button class="prow" data-id="${esc(p.id)}">${markHtml(p.provider)}<span class="t"><b>${esc(profileLabel(p))}</b><small>${esc(preset(p).label)} · ${esc(rp.model || '—')}${rp.local ? ' · local' : ''}</small></span>${on ? `<span class="badge">${esc(t('active'))}</span>` : ''}<span class="go">${icon('chevronRight')}</span></button>`;
  }).join('');
  $('#profileList').innerHTML = rows + `<button class="prow add" data-id="+"><span class="mark">${icon('plus')}</span><span class="t"><b>${esc(t('addModel'))}</b></span></button>`;
}
$('#profileList').onclick = (e) => {
  const b = e.target.closest('.prow');
  if (!b) return;
  openProfile(b.dataset.id === '+' ? null : settings.profiles.find((p) => p.id === b.dataset.id));
};

// ---------------------------------------------------------------- model profile editor
let editing = null;
function openProfile(p, provider) {
  editing = p ? { ...p } : newProfile(provider || 'deepseek');
  editing._new = !p;
  $('#pTitle').textContent = p ? profileLabel(p) : t('newModel');
  $('#pDelete').hidden = !p;
  $('#pDelete').classList.remove('armed'); $('#pDelete').textContent = t('delete');
  $('#pProviders').innerHTML = Object.entries(PROVIDERS).map(([k, v]) => `<button role="radio" data-v="${k}" aria-checked="false">${markHtml(k)}${esc(v.label)}</button>`).join('');
  $('#pStyle').innerHTML = `<option value="">${esc(t('style_default'))}</option>` + THINKING_STYLES.map((s) => `<option value="${s}">${esc(s === 'none' ? t('style_none') : s)}</option>`).join('');
  fillProfile();
  $('#pTestOut').textContent = ''; $('#pTestOut').className = '';
  $('#pModelsInfo').textContent = '';
  loadedModels = [];
  openSheet('profile');
  if (!editing.apiKey && !preset(editing).keyless) setTimeout(() => $('#pKey').focus(), 300);
}
function fillProfile() {
  const e = editing;
  const pr = preset(e);
  seg($('#pProviders'), e.provider);
  $('#pKey').value = e.apiKey || '';
  $('#pKey').placeholder = pr.keyless ? t('keyOptional') : 'sk-…';
  $('#pKeyLink').hidden = !pr.keyUrl;
  if (pr.keyUrl) $('#pKeyLink').href = pr.keyUrl;
  $('#pModel').value = e.model || '';
  $('#pModel').placeholder = pr.model || 'qwen3-…';
  $('#pBase').value = e.baseUrl || '';
  $('#pBase').placeholder = pr.baseUrl || 'http://192.168.1.10:8000/v1';
  seg($('#pVision'), e.vision === true ? 'on' : e.vision === false ? 'off' : 'auto');
  $('#pName').value = e.name || '';
  $('#pIn').value = e.prices?.in ?? ''; $('#pCached').value = e.prices?.cached ?? ''; $('#pOut').value = e.prices?.out ?? '';
  $('#pStyle').value = e.thinking || '';
  $('#pMax').value = e.maxTokens || ''; $('#pMax').placeholder = String(pr.maxTokens);
  const hint = { ollama: 'hint_ollama', lmstudio: 'hint_lmstudio', custom: 'hint_custom', openrouter: 'hint_openrouter' }[e.provider];
  $('#pHint').hidden = !hint;
  if (hint) $('#pHint').textContent = t(hint);
  renderPriceSrc();
}
function readProfile() {
  const e = editing;
  e.apiKey = $('#pKey').value.trim();
  e.model = $('#pModel').value.trim();
  e.baseUrl = $('#pBase').value.trim() || preset(e).baseUrl;
  e.name = $('#pName').value.trim();
  const v = $('#pVision [aria-checked="true"]')?.dataset.v || 'auto';
  e.vision = v === 'on' ? true : v === 'off' ? false : 'auto';
  const pin = $('#pIn').value, pout = $('#pOut').value, pc = $('#pCached').value;
  e.prices = pin !== '' || pout !== '' ? { in: Number(pin) || 0, cached: pc !== '' ? Number(pc) || 0 : Number(pin) || 0, out: Number(pout) || 0 } : null;
  e.thinking = $('#pStyle').value;
  e.maxTokens = Number($('#pMax').value) || null;
  // detected vision belongs to one model on one server
  if (e.detected && (e.detected.model !== e.model || e.detected.baseUrl !== e.baseUrl)) e.detected = null;
  return e;
}
// look up vision support for this exact model/server; ignore the answer if the profile changed meanwhile
async function detectFor(p) {
  const cfg = { model: p.model, baseUrl: p.baseUrl };
  const v = await detectVision(p).catch(() => undefined);
  if (v === undefined || p.model !== cfg.model || p.baseUrl !== cfg.baseUrl) return false;
  p.detected = { vision: v, ...cfg };
  return true;
}
function renderPriceSrc() {
  const rp = resolve(readProfile());
  const p = priceFor(rp, catalog);
  let src = rp.pricing;
  if (src === 'catalog' && !p) src = 'unknown';
  if (src === 'manual' && !editing.prices) src = rp.local ? 'free' : 'unknown';
  if (editing.prices) src = 'manual';
  $('#pPriceSrc').textContent = t('priceSrc_' + src) + (p && src !== 'manual' && src !== 'free' ? ` · ${+p.in.toFixed(3)} / ${+p.cached.toFixed(4)} / ${+p.out.toFixed(3)}` : '');
  if (!editing.prices && p) { $('#pIn').placeholder = String(+p.in.toFixed(3)); $('#pCached').placeholder = String(+p.cached.toFixed(4)); $('#pOut').placeholder = String(+p.out.toFixed(3)); }
  else { $('#pIn').placeholder = $('#pCached').placeholder = $('#pOut').placeholder = '0'; }
}
$('#pProviders').onclick = (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  readProfile();
  const old = preset(editing);
  const next = PROVIDERS[b.dataset.v];
  if (!editing.baseUrl || editing.baseUrl === old.baseUrl) editing.baseUrl = next.baseUrl;
  if (!editing.model || editing.model === old.model) editing.model = next.model;
  if (b.dataset.v !== editing.provider) editing.apiKey = ''; // never send one provider's key to another
  editing.provider = b.dataset.v;
  editing.detected = null;
  loadedModels = []; // another provider's list
  if (editing.provider === 'openrouter' || old.pricing === 'catalog' || next.pricing === 'catalog') loadCatalog(true).then(renderPriceSrc);
  fillProfile();
};
['#pModel', '#pIn', '#pOut', '#pCached', '#pBase'].forEach((s) => $(s).addEventListener('input', renderPriceSrc));
seg($('#pVision'), 'auto', () => {});
$('#pKeyShow').onclick = () => { const k = $('#pKey'); k.type = k.type === 'password' ? 'text' : 'password'; $('#pKeyShow').innerHTML = icon(k.type === 'password' ? 'eye' : 'eyeOff'); };
$('#pLoad').onclick = async () => {
  const info = $('#pModelsInfo');
  info.textContent = t('testing');
  // a reply for another editor / provider / server (changed while loading) is dropped
  const asked = readProfile();
  const ed = editing, prov = asked.provider, url = asked.baseUrl; // readProfile updates editing in place
  const same = () => editing === ed && editing.provider === prov && ($('#pBase').value.trim() || preset(editing).baseUrl) === url
    && !$('#profile').hidden && !$('#profile').classList.contains('out');
  try {
    await withProfileRules(asked);
    const list = await listModels(asked);
    if (!same()) return;
    loadedModels = list;
    info.textContent = t('modelsLoaded', { n: list.length });
    if (!$('#pModel').value && list[0]) { $('#pModel').value = list[0].id; renderPriceSrc(); }
    if (list.length) openModelList(''); else $('#pModel').focus();
  } catch (e) { if (same()) info.textContent = '✗ ' + e.message; }
};
// Model ids for the profile: the preset's known models and what "Load list" fetched. A native
// <datalist> only shows options matching the text already in the field (the default model), so the
// other models could not be picked: this list always shows all of them, filtered only while typing.
let loadedModels = [];
function modelChoices(filter = '') {
  const ids = [...new Set([...(preset(editing).models || []), ...loadedModels.map((m) => m.id)])];
  const f = filter.trim().toLowerCase();
  return f ? ids.filter((id) => id.toLowerCase().includes(f)) : ids;
}
function openModelList(filter, focus = true) {
  const menu = $('#pModelsMenu');
  const ids = modelChoices(filter);
  if (!ids.length) return closeFloat(menu);
  const cur = $('#pModel').value.trim();
  const vis = new Map(loadedModels.map((m) => [m.id, m.vision]));
  menu.innerHTML = ids.map((id) => menuItem({ v: id, title: id, sub: vis.get(id) ? t('vision') : '', checked: id === cur })).join('');
  $$('.mi', menu).forEach((b) => { b.tabIndex = -1; }); // one tab stop: arrows move inside, Tab leaves
  menu.onclick = (e) => { const b = e.target.closest('.mi'); if (b) pickModel(b.dataset.v); };
  const anchor = $('#pModel').closest('.combo');
  menu.style.minWidth = anchor.getBoundingClientRect().width + 'px';
  openFloat(menu, anchor, focus);
  // the ▾ button is what is "expanded" (closeFloat resets it), not the wrapper the list is placed under
  anchor.removeAttribute('aria-expanded');
  menu._anchor = $('#pModelsBtn');
  menu._anchor.setAttribute('aria-expanded', 'true');
}
function pickModel(id) {
  closeFloat($('#pModelsMenu'));
  $('#pModel').value = id;
  renderPriceSrc();
  $('#pModel').focus();
}
$('#pModelsBtn').onclick = (e) => {
  e.stopPropagation();
  const menu = $('#pModelsMenu');
  if (isOpen(menu)) return closeFloat(menu);
  if (!modelChoices().length) { toast(t('loadModelsFirst')); return; }
  openModelList('');
};
$('#pModel').addEventListener('input', () => { if (modelChoices().length) openModelList($('#pModel').value, false); });
$('#pModel').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown') return;
  e.preventDefault();
  const menu = $('#pModelsMenu');
  if (!isOpen(menu)) openModelList('');
  else $('.mi', menu)?.focus();
});
// arrows move through the list; Enter picks (it is a button); Escape closes (document handler)
$('#pModelsMenu').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = $$('.mi', e.currentTarget);
  const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowUp' && i <= 0) return $('#pModel').focus();
  items[Math.min(items.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
});
$('#profile .sheet-body').addEventListener('scroll', () => closeFloat($('#pModelsMenu')), { passive: true });
for (const el of [$('#pModel'), $('#pModelsBtn'), $('#pModelsMenu')]) {
  el.addEventListener('focusout', (e) => {
    const to = e.relatedTarget;
    if (to && (to.closest('.combo') === $('#pModel').closest('.combo') || $('#pModelsMenu').contains(to))) return;
    closeFloat($('#pModelsMenu'));
  });
}
$('#pTest').onclick = async () => {
  const out = $('#pTestOut');
  out.className = ''; out.textContent = t('testing');
  const p = readProfile();
  await withProfileRules(p);
  const rp = resolve(p);
  const t0 = Date.now();
  try {
    await complete(rp, { messages: [{ role: 'user', content: 'Reply with the single word: ok' }], tools: () => [], effort: 'off' });
    out.className = 'ok'; out.textContent = '✓ ' + t('testOk', { ms: Date.now() - t0 });
    if (p.vision === 'auto') await detectFor(p);
  } catch (e) {
    out.className = 'bad'; out.textContent = '✗ ' + String(e.message).slice(0, 220);
  }
};
// make the Origin-stripping rule cover a profile that is not saved yet
async function withProfileRules(p) {
  const saved = settings.profiles;
  settings.profiles = [...saved.filter((x) => x.id !== p.id), p];
  try { await syncLocalRules(); } finally { settings.profiles = saved; }
}
$('#pSave').onclick = async () => {
  const p = readProfile();
  const pr = preset(p);
  if (!p.model && p.provider !== 'anthropic') { $('#pModel').focus(); toast(t('modelId') + '?'); return; }
  if (!pr.keyless && !p.apiKey) { $('#pKey').focus(); toast(t('apiKey') + '?'); return; }
  if (!p.baseUrl) { $('#pBase').focus(); return; }
  const isNew = p._new;
  delete p._new;
  const i = settings.profiles.findIndex((x) => x.id === p.id);
  if (i >= 0) settings.profiles[i] = p; else settings.profiles.push(p);
  if (isNew || !settings.profileId) settings.profileId = p.id;
  await saveSettings();
  await syncLocalRules();
  loadCatalog();
  if (p.vision === 'auto' && !p.detected) detectFor(p).then((ok) => { if (ok) saveSettings(); });
  closeSheet($('#profile'));
  if (!$('#settings').hidden) renderProfiles();
  renderChrome();
};
$('#pDelete').onclick = async (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = t('sure'); return; }
  settings.profiles = settings.profiles.filter((x) => x.id !== editing.id);
  if (settings.profileId === editing.id) settings.profileId = settings.profiles[0]?.id || '';
  await saveSettings();
  await syncLocalRules();
  closeSheet($('#profile'));
  renderProfiles();
  renderChrome();
};

// ---------------------------------------------------------------- history & chats
function saveHistory(d) {
  // captured before any await: "new chat" / opening a chat may swap sess and settings meanwhile
  const entry = { at: Date.now(), sid: sess?.id, task: d.task, result: String(d.result || '').slice(0, 500), success: d.success, usd: d.usd, ms: d.ms, steps: d.steps, mode: settings.mode, effort: settings.effort, model: settings.llm?.model };
  return editHistory((h) => { h.unshift(entry); return h.slice(0, 1000); });
}
function editHistory(fn) {
  return locked('dsa-history', async () => {
    const { history = [] } = await chrome.storage.local.get('history');
    await chrome.storage.local.set({ history: fn(history) });
  });
}
// a deleted chat must not live on in the per-run list: keep only the $ and time of its runs
function forgetHistoryText(sid) {
  return editHistory((h) => h.map((x) => (x.sid === sid ? { at: x.at, sid: x.sid || 'deleted', usd: x.usd, ms: x.ms, success: x.success, mode: x.mode } : x)));
}
async function resetCurrent() {
  await stopAndWait();
  agent?.reset();
  sess = null;
  clearFeed();
  input.focus();
}
function newSession(task) {
  const now = Date.now();
  return { id: now.toString(36) + Math.random().toString(36).slice(2, 6), title: task.replace(/\s+/g, ' ').slice(0, 120), created: now, updated: now, mode: settings.mode, model: settings.llm?.model || '', usd: 0, ms: 0, runs: 0, steps: 0, total: null, success: true, log: [], messages: [] };
}
async function persistSession(d) {
  if (!sess || !agent) return;
  sess.updated = Date.now();
  sess.mode = settings.mode;
  sess.model = settings.llm?.model || sess.model;
  sess.usd = agent.total?.usd || 0;
  sess.total = agent.total;
  sess.ms += d.ms || 0;
  sess.runs += 1;
  sess.steps = agent.steps;
  sess.success = !!d.success;
  sess.last = String(d.result ?? '').slice(0, 200);
  sess.messages = stripImages(agent.messages);
  try { await saveSession(sess); } catch (e) { add(esc(t('saveFailed', { msg: e.message })), 'note'); }
}
async function openSession(id) {
  await stopAndWait(); // first: a running chat is saved before it is re-read
  const rec = await loadSession(id);
  if (!rec) return;
  if (!agent) agent = makeAgent();
  agent.reset();
  agent.messages = rec.messages || [];
  agent.total = rec.total || null;
  agent.steps = rec.steps || 0;
  sess = rec;
  // continue in the chat's mode (research / human / fast)
  if (rec.mode && rec.mode !== settings.mode && MODES.includes(rec.mode)) { settings.mode = rec.mode; saveSettings(); }
  clearFeed();
  renderLog(rec.log);
  renderCost(agent.total, 0);
  add(esc(t('savedSession', { date: when(rec.created) })), 'note');
  closeSheet($('#history'));
  feed.scrollTop = feed.scrollHeight;
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function renderHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  const sessions = await listSessions();
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const today = history.filter((h) => h.at >= day.getTime());
  const sum = (a) => a.reduce((x, h) => x + (h.usd || 0), 0);
  $('#histTotals').innerHTML = `<div><b>${fmtUsd(sum(today))}</b><span>${esc(t('hToday'))}</span></div><div><b>${fmtUsd(sum(history))}</b><span>${esc(t('hTotal'))}</span></div><div><b>${history.length}</b><span>${esc(t('hTasks'))}</span></div>`;
  const legacy = history.filter((h) => !h.sid); // tasks saved before chats existed (v0.1): read-only
  const items = [
    ...sessions.map((m) => ({ at: m.updated, html: `<li class="sess${m.success === false ? ' fail' : ''}${sess?.id === m.id ? ' cur' : ''}" data-id="${esc(m.id)}" title="${esc(m.last || '')}">
      <div class="t">${esc(m.title)}</div>
      <div class="m"><span>${when(m.updated)}</span><span>${icon(MODE_ICON[m.mode] || 'bolt')} ${m.runs > 1 ? esc(t('hRuns', { n: m.runs })) : secs(m.ms || 0)}</span>${m.model ? `<span>${esc(String(m.model).split('/').pop())}</span>` : ''}${sess?.id === m.id ? `<span class="curtag">${esc(t('hCurrent'))}</span>` : ''}<span class="usd">${fmtUsd(m.usd || 0)}</span></div>
      <div class="ops"><button data-op="md">${esc(t('dlMd'))}</button><button data-op="txt">${esc(t('dlTxt'))}</button><button data-op="copy">${esc(t('copyAll'))}</button><button data-op="log">${esc(t('logOp'))}</button><button data-op="del" class="del">${esc(t('delete'))}</button></div>
    </li>` })),
    ...legacy.map((h) => ({ at: h.at, html: `<li class="old${h.success ? '' : ' fail'}" title="${esc(h.result)}">
      <div class="t">${esc(h.task)}</div>
      <div class="m"><span>${when(h.at)}</span><span>${esc(t('hNoLog'))}</span><span class="usd">${fmtUsd(h.usd || 0)}</span></div>
    </li>` })),
  ].sort((a, b) => b.at - a.at);
  $('#histList').innerHTML = items.map((x) => x.html).join('') || `<li class="empty-li">${esc(t('hEmpty'))}</li>`;
}
$('#histList').addEventListener('click', async (e) => {
  const li = e.target.closest('li.sess');
  if (!li) return;
  const id = li.dataset.id;
  const btn = e.target.closest('button');
  const op = btn?.dataset.op;
  if (!op) return openSession(id);
  e.stopPropagation();
  if (op === 'del') {
    if (!btn.classList.contains('armed')) { btn.classList.add('armed'); btn.textContent = t('sure'); return; }
    if (sess?.id === id) await resetCurrent(); // its context must not be saved again as a new chat
    await deleteSession(id);
    await forgetHistoryText(id);
    return renderHistory();
  }
  const rec = await loadSession(id);
  if (!rec) return;
  const docs = op === 'md' || op === 'txt' || op === 'copy' ? await store.bySession('docs', rec.id).catch(() => []) : [];
  if (op === 'md') download(fileName(rec, 'md'), toMarkdown(rec, docs), 'text/markdown');
  else if (op === 'txt') download(fileName(rec, 'txt'), toText(rec, docs), 'text/plain');
  else if (op === 'copy') { await navigator.clipboard.writeText(toText(rec, docs)); toast(t('copied')); }
  else if (op === 'log') copyLog(rec);
});
$('#histClear').onclick = async (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = t('clearSure'); return; }
  b.classList.remove('armed'); b.textContent = t('clearAll');
  await resetCurrent();
  await chrome.storage.local.set({ history: [] });
  await clearSessions();
  renderHistory();
};

// ---------------------------------------------------------------- init
(async () => {
  await loadSettings();
  await loadSkills();
  applyTheme();
  setLang(settings.lang);
  applyDom();
  fillIcons();
  await loadCatalog();
  settings.llm = currentLlm();
  renderChrome();
  syncLocalRules();
  input.focus();
  closeOrphanTabs(); // research tabs left open when a panel was closed mid-search
})();
