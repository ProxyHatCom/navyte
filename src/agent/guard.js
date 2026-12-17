// Safety rules enforced in code (not only in the prompt): site lists, risky-action confirmation,
// secret fields. Pure functions — the loop asks the user when they say so.

// card numbers (13–19 digits passing Luhn) → "•••• 1234", as page.js does for page text
function luhn(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
}
export function maskCards(s) {
  return String(s ?? '').replace(/(?<!\d)\d(?:[ \u00a0\u2009\u202f-]?\d){12,18}(?!\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d) ? '•••• ' + d.slice(-4) : m;
  });
}

// card numbers broken up by markup in HTML a script returns: <span>4111</span> <span>1111</span>…
const SPLIT_DIGITS = /\d(?:(?:[\s-]|&nbsp;|\\[nrt]|<[^<>]{0,300}>)*\d)*/g;
function maskSplitCards(s) {
  return s.replace(SPLIT_DIGITS, (m) => {
    if (!m.includes('<')) return m; // plain "4111 1111 …" is maskCards' job; lists of numbers stay intact
    const d = m.replace(/<[^<>]*>|&nbsp;|\\[nrt]/g, '').replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d) ? '•••• ' + d.slice(-4) : m;
  });
}

// run_js output: card numbers masked (also split by markup), and the current values of password /
// card / CVC fields cut out (also as they look inside JSON strings)
export function redactSecrets(s, secrets = []) {
  let out = maskSplitCards(maskCards(s));
  const forms = new Set();
  for (const v of secrets) {
    if (typeof v !== 'string' || v.length < 3) continue;
    forms.add(v);
    forms.add(JSON.stringify(v).slice(1, -1));
  }
  for (const v of [...forms].sort((a, b) => b.length - a.length)) {
    // a CVC "123" must not eat the digits of "Order 1234"
    out = /^\d+$/.test(v) ? out.replace(new RegExp(`(?<!\\d)${v}(?!\\d)`, 'g'), '••••') : out.split(v).join('••••');
  }
  return out;
}

export function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '').toLowerCase() : '';
  } catch (_) { return ''; }
}

// "example.com", "*.example.com", "https://example.com/path" -> host pattern; one per line, # = comment
export function parseSites(text) {
  return String(text || '').split(/[\n,]+/).map((l) => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean)
    .map((l) => l.replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '').replace(/^www\./, ''));
}

// a pattern matches the host itself and its subdomains
export const hostMatches = (host, pat) => !!host && !!pat && (host === pat || host.endsWith('.' + pat));

// 'blocked' — never read or act; 'readonly' — not on the "act only on" list; null — allowed
export function siteRule(settings, url) {
  const host = hostOf(url);
  if (!host) return null;
  if (parseSites(settings.blockSites).some((p) => hostMatches(host, p))) return 'blocked';
  const only = parseSites(settings.onlySites);
  if (only.length && !only.some((p) => hostMatches(host, p))) return 'readonly';
  return null;
}

// labels of buttons/links whose click spends money, deletes, sends or publishes
const RISKY = [
  /\b(pay|buy|purchase|checkout|check out|place (my )?order|order now|confirm (order|purchase|payment)|subscribe|upgrade|donate|transfer|send money|withdraw|top up)\b/i,
  /\b(delete|remove( account)?|erase|destroy|deactivate|close account|cancel (subscription|order|account)|unsubscribe)\b/i,
  /\b(send|post|publish|tweet|reply all|share now|submit (payment|application|order))\b/i,
  /\b(book now|reserve|confirm booking|sign( the)? contract|accept offer)\b/i,
  /(оплат|купить|покупк|оформить|заказать|подтвердить заказ|подписат|перевест|перевод средств|пополнит|вывест|списат|удалит|удалени|стереть|отписат|опубликов|отправит|отправка|запостит|забронир|подписать договор)/i,
];

export function riskyLabel(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return t && RISKY.some((r) => r.test(t)) ? t : '';
}

// el: page.describe() → { text, name, tag, type, submit, password, card, inForm, formSubmit }
// returns { kind, label } when the user must confirm, else null
export function actionRisk(a, el, { strict = false } = {}) {
  if (!a) return null;
  const what = el ? (el.text || el.name || el.tag || '').slice(0, 80) : '';
  if (a.action === 'type' && el && (el.password || el.card)) return { kind: 'secret', label: el.password ? 'password field' : 'card field' };
  if (['click', 'dblclick', 'key', 'type'].includes(a.action)) {
    const pressing = a.action !== 'key' || /^(enter|space| )$/i.test(String(a.key || ''));
    const submitting = (a.action === 'type' && a.enter) || (a.action === 'key' && /^enter$/i.test(String(a.key || '')));
    if (!pressing && !submitting) return null;
    if (a.action === 'type' && !a.enter) return null;
    const r = el && riskyLabel([el.text, el.name].filter(Boolean).join(' '));
    if (r && a.action !== 'type') return { kind: 'risky', label: r };
    const fr = el?.formSubmit && riskyLabel(el.formSubmit); // Enter in a checkout form = its "Pay" button
    if (fr && (submitting || el.submit)) return { kind: 'risky', label: fr };
    if (strict && (el?.submit || submitting) && (el?.inForm || el?.submit)) return { kind: 'submit', label: what || 'form' };
  }
  return null;
}
