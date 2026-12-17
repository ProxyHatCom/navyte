// Tiny safe markdown for the narrow side panel: everything is escaped first, then a small
// subset is turned into HTML — **bold**, `code`, [text](http link), bare links, "- " bullets,
// "#" headings and pipe tables (wrapped in a horizontally scrollable box).

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(s) {
  // finished HTML pieces go into placeholders so later passes (bare links, bold) never run inside them
  const keep = [];
  const put = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  const a = (href, text) => put(`<a href="${href}" target="_blank" rel="noopener">${text}</a>`);
  return esc(String(s ?? '').replace(/\u0000/g, ''))
    .replace(/`([^`\n]+)`/g, (m, c) => put(`<code>${c}</code>`))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^()\s]+)\)/g, (m, t, url) => a(url, t))
    .replace(/(^|[\s(])(https?:\/\/[^\s<()\u0000]+[^\s<().,;:!?'"\u0000])/g, (m, pre, url) => pre + a(url, url.length > 60 ? url.slice(0, 57) + '…' : url))
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/\u0000(\d+)\u0000/g, (m, i) => keep[i]);
}

const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function table(rows) {
  const head = cells(rows[0]);
  const body = rows.slice(2).map(cells);
  const th = head.map((c) => `<th>${inline(c)}</th>`).join('');
  const tr = body.map((r) => `<tr>${head.map((_, i) => `<td>${inline(r[i] ?? '')}</td>`).join('')}</tr>`).join('');
  return `<div class="tbl"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

export function md(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flush = () => { if (para.length) { out.push(para.join('<br>')); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      flush();
      const rows = [l, lines[i + 1]];
      i += 2;
      while (i < lines.length && isRow(lines[i])) rows.push(lines[i++]);
      i--;
      out.push(table(rows));
      continue;
    }
    const h = l.match(/^\s*#{1,6}\s+(.+)$/);
    if (h) { flush(); out.push(`<div class="h">${inline(h[1])}</div>`); continue; }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { flush(); continue; }
    if (!l.trim()) { flush(); continue; }
    para.push(inline(l.replace(/^(\s*)[-*] /, '$1• ')));
  }
  flush();
  return out.map((b) => (b.startsWith('<div') ? b : `<p>${b}</p>`)).join('');
}
