// Saved sessions: the agent's messages (to continue the dialogue) + a readable log (to show and export).
// Storage: `sessions` = light index (newest first), `sess:<id>` = full record.
//   log entries: {k:'user'|'steer'|'answer'|'ask'|'note', text, at}
//                {k:'tool', name, label, ms?, err?}
//                {k:'result', text, success, usd, ms, at, doc?: {id, title, words}, next?: [..]}
//                {k:'step', n, ms, usd, in, cached, out, reasoning, context}  (model call costs, for the log)

import { t, locale } from './i18n.js';
import { BRAND } from '../brand.js';
import { delSession as delStored, clear as clearStored } from './store.js';
import { parse, toText as mdToText } from './markdown.js';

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
    if (e.k === 'step') continue;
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

// docs: the chat's documents from the store — a long answer lives there, the export carries it in full
const docBody = (b, docs) => (b.doc && docs.find((d) => d.id === b.doc.id)?.md) || '';

export function toMarkdown(rec, docs = []) {
  const L = [`# ${rec.title}`, '', `_${head(rec)}_`, ''];
  for (const b of blocks(rec.log)) {
    if (b.k === 'user') L.push(`### ${t('ex_you')}${b.at ? ' · ' + hm(b.at) : ''}`, '', ...(b.text ? [b.text] : []), ...(b.files || []).map((f) => `📎 ${f.name}`), '');
    else if (b.k === 'steer') L.push(`> **${t('ex_steer')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'ask') L.push(`> **${t('ex_ask')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'answer') L.push(`> **${t('ex_answer')}:** ${b.text.replace(/\n/g, '\n> ')}`, '');
    else if (b.k === 'note' || b.k === 'confirm') L.push(`_${b.text}${b.k === 'confirm' ? ' — ' + t(b.ans && b.ans !== 'deny' ? 'allowed' : 'denied') : ''}_`, '');
    else if (b.k === 'tools') L.push(`<details><summary>${t('ex_tools', { n: b.items.length })}</summary>`, '', ...b.items.map((x) => '- ' + toolLine(x).replace(/([\\`*_[\]<>|])/g, '\\$1')), '', '</details>', '');
    else if (b.k === 'result') L.push(`### ${t('ex_agent')} · ${b.success ? '✓ ' + t('ex_done') : '✗ ' + t('ex_failed')} · ${fmtUsdPlain(b.usd || 0)} · ${secs(b.ms)}`, '', b.text, ...(b.doc ? ['', docBody(b, docs) ? `<details><summary>📎 ${b.doc.title}</summary>\n\n${docBody(b, docs)}\n\n</details>` : `📎 ${b.doc.title}`] : []), '');
  }
  return L.join('\n').trim() + '\n';
}

export function toText(rec, docs = []) {
  const L = [rec.title, head(rec), ''];
  for (const b of blocks(rec.log)) {
    if (b.k === 'user') L.push(`[${t('ex_you')}${b.at ? ' ' + hm(b.at) : ''}]`, ...(b.text ? [b.text] : []), ...(b.files || []).map((f) => `[${t('ex_file')}: ${f.name}]`), '');
    else if (b.k === 'steer') L.push(`[${t('ex_steer')}] ${b.text}`, '');
    else if (b.k === 'ask') L.push(`[${t('ex_ask')}] ${b.text}`, '');
    else if (b.k === 'answer') L.push(`[${t('ex_answer')}] ${b.text}`, '');
    else if (b.k === 'note' || b.k === 'confirm') L.push(`(${b.text}${b.k === 'confirm' ? ' — ' + t(b.ans && b.ans !== 'deny' ? 'allowed' : 'denied') : ''})`, '');
    else if (b.k === 'tools') L.push(`[${t('ex_tools', { n: b.items.length })}]`, ...b.items.map((x) => '  ' + toolLine(x)), '');
    else if (b.k === 'result') L.push(`[${t('ex_agent')} · ${b.success ? t('ex_done') : t('ex_failed')} · ${fmtUsdPlain(b.usd || 0)} · ${secs(b.ms)}]`, b.text, ...(b.doc ? [`[${b.doc.title}]`, ...(docBody(b, docs) ? [mdToText(parse(docBody(b, docs))), `[/${b.doc.title}]`] : [])] : []), '');
  }
  return L.join('\n').trim() + '\n';
}

export function fileName(rec, ext) {
  const d = new Date(rec.created);
  const p = (n) => String(n).padStart(2, '0');
  const slug = String(rec.title || 'session').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'session';
  return `${BRAND.name.toLowerCase().replace(/\W+/g, '-')}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${slug}.${ext}`;
}

// ---- full log for debugging ("Copy chat log") -------------------------------------
// Everything: what the user saw (with step costs), the documents, the raw model conversation and
// the settings — with every key / token removed.
const SECRET = /key|token|secret|passw|authoriz/i;
const scrubUrl = (s) => s.replace(/\b(https?:\/\/)[^\s/@]+@/gi, '$1')
  .replace(/([?&])([^=&\s#]*)=([^&\s#]*)/g, (m, sep, k) => (SECRET.test(k) || /^(sig|signature|auth|code|sid|session)$/i.test(k) ? `${sep}${k}=…` : m));
export function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(k)).map(([k, x]) => [k, scrub(x)]));
  if (typeof v === 'string' && /https?:\/\//i.test(v)) return scrubUrl(v);
  return v;
}
const fence = (s, lang = '') => {
  const text = String(s ?? '');
  const n = Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1));
  return '`'.repeat(n) + lang + '\n' + text + '\n' + '`'.repeat(n);
};
const pretty = (a) => { try { return JSON.stringify(JSON.parse(a), null, 2); } catch { return String(a ?? ''); } };
const iso = (ts) => (ts ? new Date(ts).toISOString() : '—');
const kTok = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n || 0));

export function debugLog({ rec, docs = [], settings = {}, version = '', ua = '' }) {
  const L = [`# ${BRAND.name} chat log`, ''];
  L.push(`- Exported: ${new Date().toISOString()} · ${BRAND.name} ${version}`, `- Browser: ${ua}`,
    `- Chat: ${rec.title} (id ${rec.id}), created ${iso(rec.created)}, updated ${iso(rec.updated)}`,
    `- Mode: ${rec.mode} · model: ${rec.model || '—'} · tasks: ${rec.runs || 0} · steps: ${rec.steps || 0} · cost: ${fmtUsdPlain(rec.usd || 0)}`, '');
  L.push('## Settings (keys removed)', '', fence(JSON.stringify(scrub(settings), null, 2), 'json'), '');
  L.push('## What the user saw', '');
  for (const e of rec.log || []) {
    const at = e.at ? `[${new Date(e.at).toISOString().slice(11, 19)}] ` : '';
    if (e.k === 'user') L.push(`${at}**User:** ${e.text}${e.files?.length ? ` (files: ${e.files.map((f) => `${f.name} ${f.id}`).join(', ')})` : ''}`, '');
    else if (e.k === 'steer') L.push(`${at}**User (during the run):** ${e.text}`, '');
    else if (e.k === 'answer') L.push(`${at}**User answered:** ${e.text}`, '');
    else if (e.k === 'ask') L.push(`${at}**Agent asked:** ${e.text}`, '');
    else if (e.k === 'note') L.push(`_${e.text}_`, '');
    else if (e.k === 'confirm') L.push(`**Confirmation:** ${e.text} → ${e.ans || '(no answer)'}`, '');
    else if (e.k === 'tool') L.push(`- tool \`${e.name}\`: ${e.label}${e.ms != null ? ` — ${e.ms} ms` : ''}${e.err ? ' ✗' : ''}`);
    else if (e.k === 'step') L.push(`  · model call ${e.n}: ${(e.ms / 1000).toFixed(1)} s, in ${kTok(e.in)} (cached ${kTok(e.cached)}), out ${kTok(e.out)}${e.reasoning ? ` (reasoning ${kTok(e.reasoning)})` : ''}, ${fmtUsdPlain(e.usd || 0)}, context ${kTok(e.context)}`);
    else if (e.k === 'result') {
      L.push('', `${at}**Agent ${e.success ? '✓' : '✗'}** (${fmtUsdPlain(e.usd || 0)}, ${secs(e.ms)}): ${e.text}`);
      if (e.doc) L.push(`📎 Document: ${e.doc.title} (${e.doc.id})`);
      if (e.next?.length) L.push(`Suggestions: ${e.next.join(' | ')}`);
      L.push('');
    }
  }
  if (docs.length) {
    L.push('## Documents', '');
    for (const d of docs) L.push(`### ${d.title} (${d.id})`, '', fence(d.md, 'markdown'), '');
  }
  L.push('## Model conversation (raw; screenshots not kept)', '');
  (rec.messages || []).forEach((m, i) => {
    L.push(`### ${i + 1}. ${m.role}${m.tool_call_id ? ` ← ${m.tool_call_id}` : ''}`, '');
    if (m.reasoning_content) L.push('Reasoning:', '', fence(m.reasoning_content), '');
    const content = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p) => p.text ?? `[${p.type}]`).join('\n') : '';
    if (content) L.push(fence(content), '');
    for (const tc of m.tool_calls || []) L.push(`→ **${tc.function?.name}** (${tc.id})`, '', fence(pretty(tc.function?.arguments), 'json'), '');
    const extra = Object.keys(m).filter((k) => !['role', 'content', 'tool_calls', 'tool_call_id', 'reasoning_content'].includes(k));
    if (extra.length) L.push(fence(JSON.stringify(scrub(Object.fromEntries(extra.map((k) => [k, m[k]]))), null, 2), 'json'), '');
  });
  return L.join('\n').trim() + '\n';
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
  for (const d of drop) await delStored(d.id).catch(() => {}); // its documents and attachments
}
export function deleteSession(id) {
  return locked('dsa-sessions', async () => {
    const list = (await listSessions()).filter((s) => s.id !== id);
    await chrome.storage.local.set({ sessions: list });
    await chrome.storage.local.remove('sess:' + id);
    await delStored(id).catch(() => {});
  });
}
export function clearSessions() {
  return locked('dsa-sessions', async () => {
    const all = await chrome.storage.local.get(null); // also records an older race left out of the index
    await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('sess:')));
    await chrome.storage.local.set({ sessions: [] });
    await clearStored('docs').catch(() => {});
    await clearStored('files').catch(() => {});
  });
}
