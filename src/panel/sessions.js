// Saved sessions: the agent's messages (to continue the dialogue) + a readable log (to show and export).
// Storage: `sessions` = light index (newest first), `sess:<id>` = full record.
//   log entries: {k:'user'|'steer'|'answer'|'ask'|'note', text, at}
//                {k:'tool', name, label, ms?, err?}
//                {k:'result', text, success, usd, ms, at}

import { t, locale } from './i18n.js';
import { BRAND } from '../brand.js';

export const MAX_SESSIONS = 200;

const time = (ts) => new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const hm = (ts) => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
export const fmtUsdPlain = (v) => '$' + (v >= 0.01 ? v.toFixed(3) : v.toFixed(4));
const secs = (ms) => `${Math.round((ms || 0) / 1000)}s`;

// screenshots are not stored (size); the model sees a placeholder when the session is continued
export function stripImages(messages) {
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return m;
    const content = m.content.map((p) => (p.type === 'image_url' ? { type: 'text', text: '[screenshot not kept]' } : p));
    return { ...m, content: content.every((p) => p.type === 'text') ? content.map((p) => p.text).join('\n') : content };
  });
}

export function meta(rec) {
  const { messages, log, ...m } = rec;
  return m;
}

// group consecutive tool entries so exports read like a conversation
function blocks(log) {
  const out = [];
  for (const e of log || []) {
    if (e.k === 'tool') {
      const last = out[out.length - 1];
      if (last?.k === 'tools') last.items.push(e);
      else out.push({ k: 'tools', items: [e] });
    } else out.push(e);
  }
  return out;
}

const toolLine = (x) => `${x.label}${x.ms != null ? ` — ${x.ms < 1000 ? x.ms + ' ms' : (x.ms / 1000).toFixed(1) + 's'}` : ''}${x.err ? ' ✗' : ''}`;
const head = (rec) => [time(rec.created), t('mode_' + rec.mode), rec.model, fmtUsdPlain(rec.usd || 0), t('ex_tasks', { n: rec.runs || 1 })].filter(Boolean).join(' · ');

export function toMarkdown(rec) {
  const L = [`# ${rec.title}`, '', `_${head(rec)}_`, ''];
  for (const b of blocks(rec.log)) {
    if (b.k === 'user') L.push(`### ${t('ex_you')}${b.at ? ' · ' + hm(b.at) : ''}`, '', b.text, '');
    else if (b.k === 'steer') L.push(`> **${t('ex_steer')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'ask') L.push(`> **${t('ex_ask')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'answer') L.push(`> **${t('ex_answer')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'note' || b.k === 'confirm') L.push(`_${b.text}${b.k === 'confirm' ? ' — ' + t(b.ans && b.ans !== 'deny' ? 'allowed' : 'denied') : ''}_`, '');
    else if (b.k === 'tools') L.push(`<details><summary>${t('ex_tools', { n: b.items.length })}</summary>`, '', ...b.items.map((x) => '- ' + toolLine(x).replace(/([\\`*_[\]<>|])/g, '\\$1')), '', '</details>', '');
    else if (b.k === 'result') L.push(`### ${t('ex_agent')} · ${b.success ? '✓ ' + t('ex_done') : '✗ ' + t('ex_failed')} · ${fmtUsdPlain(b.usd || 0)} · ${secs(b.ms)}`, '', b.text, '');
  }
  return L.join('\n').trim() + '\n';
}

export function toText(rec) {
  const L = [rec.title, head(rec), ''];
  for (const b of blocks(rec.log)) {
    if (b.k === 'user') L.push(`[${t('ex_you')}${b.at ? ' ' + hm(b.at) : ''}]`, b.text, '');
    else if (b.k === 'steer') L.push(`[${t('ex_steer')}] ${b.text}`, '');
    else if (b.k === 'ask') L.push(`[${t('ex_ask')}] ${b.text}`, '');
    else if (b.k === 'answer') L.push(`[${t('ex_answer')}] ${b.text}`, '');
    else if (b.k === 'note' || b.k === 'confirm') L.push(`(${b.text}${b.k === 'confirm' ? ' — ' + t(b.ans && b.ans !== 'deny' ? 'allowed' : 'denied') : ''})`, '');
    else if (b.k === 'tools') L.push(`[${t('ex_tools', { n: b.items.length })}]`, ...b.items.map((x) => '  ' + toolLine(x)), '');
    else if (b.k === 'result') L.push(`[${t('ex_agent')} · ${b.success ? t('ex_done') : t('ex_failed')} · ${fmtUsdPlain(b.usd || 0)} · ${secs(b.ms)}]`, b.text, '');
  }
  return L.join('\n').trim() + '\n';
}

export function fileName(rec, ext) {
  const d = new Date(rec.created);
  const p = (n) => String(n).padStart(2, '0');
  const slug = String(rec.title || 'session').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'session';
  return `${BRAND.name.toLowerCase().replace(/\W+/g, '-')}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${slug}.${ext}`;
}

// ---- storage (chrome.storage.local) ---------------------------------------------
export async function listSessions() {
  const { sessions = [] } = await chrome.storage.local.get('sessions');
  return sessions;
}
export async function loadSession(id) {
  const k = 'sess:' + id;
  return (await chrome.storage.local.get(k))[k] || null;
}
// one panel per window: serialize index read-modify-writes across them
export const locked = (name, fn) => (globalThis.navigator?.locks ? navigator.locks.request(name, fn) : fn());

export function saveSession(rec) { return locked('dsa-sessions', () => saveNow(rec)); }
async function saveNow(rec) {
  const list = (await listSessions()).filter((s) => s.id !== rec.id);
  list.unshift(meta(rec));
  const drop = list.splice(MAX_SESSIONS);
  await chrome.storage.local.set({ ['sess:' + rec.id]: rec, sessions: list });
  if (drop.length) await chrome.storage.local.remove(drop.map((s) => 'sess:' + s.id));
}
export function deleteSession(id) {
  return locked('dsa-sessions', async () => {
    const list = (await listSessions()).filter((s) => s.id !== id);
    await chrome.storage.local.set({ sessions: list });
    await chrome.storage.local.remove('sess:' + id);
  });
}
export function clearSessions() {
  return locked('dsa-sessions', async () => {
    const all = await chrome.storage.local.get(null); // also records an older race left out of the index
    await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('sess:')));
    await chrome.storage.local.set({ sessions: [] });
  });
}
