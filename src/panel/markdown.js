// Markdown for documents (the doc page and DOCX export): source → a small tree → HTML / plain text.
// Safe by construction: text is escaped when rendered, links are http(s)/mailto only, no raw HTML.
//
// blocks: {t:'h', level, c} {t:'p', c} {t:'ul'|'ol', start, items:[{task: null|bool, blocks}]}
//         {t:'quote', blocks} {t:'code', lang, text} {t:'table', align, head:[c], rows:[[c]]} {t:'hr'}
// inline (c): {t:'text', v} {t:'b'|'i'|'s', c} {t:'code', v} {t:'a', href, c} {t:'br'}

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

// ---- inline ----------------------------------------------------------------------------
export function parseInline(src) {
  const s = String(src ?? '');
  const out = [];
  let buf = '';
  const text = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length && /[\\`*_~[\]()#+\-.!|<>]/.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
    if (ch === '`') {
      const m = s.slice(i).match(/^(`+)([\s\S]*?[^`])\1(?!`)/);
      if (m) { text(); out.push({ t: 'code', v: m[2].replace(/^ (.*) $/, '$1') }); i += m[0].length; continue; }
    }
    if (ch === '\n') {
      // two trailing spaces or a backslash before the newline = hard break; otherwise a space
      if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ''); text(); out.push({ t: 'br' }); } else buf += ' ';
      i++;
      continue;
    }
    if (ch === '[') {
      const m = s.slice(i).match(/^\[((?:\\.|[^\]\\])*)\]\(\s*(?:<([^\s>]+)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+"[^"]*")?\s*\)/);
      if (m) {
        text();
        const href = m[2] || m[3];
        if (SAFE_URL.test(href)) out.push({ t: 'a', href, c: parseInline(m[1]) });
        else out.push(...parseInline(m[1]));
        i += m[0].length;
        continue;
      }
    }
    if (ch === '!' && s[i + 1] === '[') { // images become links (no remote loads in documents)
      const m = s.slice(i).match(/^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/);
      if (m) { text(); const href = m[2]; out.push(SAFE_URL.test(href) ? { t: 'a', href, c: [{ t: 'text', v: m[1] || href }] } : { t: 'text', v: m[1] }); i += m[0].length; continue; }
    }
    if (ch === '<') {
      const m = s.slice(i).match(/^<((?:https?:\/\/|mailto:)[^\s>]+)>/i);
      if (m) { text(); out.push({ t: 'a', href: m[1], c: [{ t: 'text', v: m[1].replace(/^mailto:/i, '') }] }); i += m[0].length; continue; }
    }
    if (ch === 'h' && /^https?:\/\//.test(s.slice(i, i + 8)) && (i === 0 || /[\s(]/.test(s[i - 1]))) {
      const m = s.slice(i).match(/^https?:\/\/[^\s<]*[^\s<.,;:!?'")\]]/);
      if (m) { text(); out.push({ t: 'a', href: m[0], c: [{ t: 'text', v: m[0] }] }); i += m[0].length; continue; }
    }
    if (ch === '*' || ch === '_' || ch === '~') {
      if (ch === '~' && s[i + 1] !== '~') { buf += ch; i++; continue; }
      const run = s.slice(i).match(/^(\*\*|__|~~|\*|_)/)[1];
      // "_" inside a word (snake_case) is not emphasis
      if (ch === '_' && i > 0 && /[\p{L}\p{N}]/u.test(s[i - 1])) { buf += run; i += run.length; continue; }
      const close = findClose(s, i + run.length, run);
      if (close > i + run.length && !/\s/.test(s[i + run.length])) {
        text();
        out.push({ t: run === '~~' ? 's' : run.length === 2 ? 'b' : 'i', c: parseInline(s.slice(i + run.length, close)) });
        i = close + run.length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  text();
  return out;
}

function findClose(s, from, run) {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '`') { const k = s.indexOf('`', j + 1); if (k > 0) { j = k; continue; } }
    if (s.startsWith(run, j) && !/\s/.test(s[j - 1])) {
      // "**" must not be the start of a longer run when we look for "*"
      if (run.length === 1 && s[j + 1] === run && s[j - 1] !== run) { j++; continue; }
      if (run === '_' && /[\p{L}\p{N}]/u.test(s[j + 1] || '')) continue;
      return j;
    }
  }
  return -1;
}

// ---- blocks ----------------------------------------------------------------------------
const isRow = (l) => /^\s*\|.*\|\s*$/.test(l) || (/\|/.test(l) && !/^\s*$/.test(l));
const isSep = (l) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(l) || /^\s*\|\s*:?-{2,}:?\s*\|\s*$/.test(l);
const cells = (l) => {
  const out = [];
  let cur = '';
  const s = l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (s[i] === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += s[i];
  }
  out.push(cur.trim());
  return out;
};
const LIST = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const indentOf = (l) => l.match(/^ */)[0].length;

export function parse(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  return blocks(lines);
}

function blocks(lines) {
  const out = [];
  let para = [];
  const flush = () => { if (para.length) { out.push({ t: 'p', c: parseInline(para.join('\n').trim()) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { flush(); continue; }
    const fence = l.match(/^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/);
    if (fence) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$').test(lines[i])) body.push(lines[i++]);
      out.push({ t: 'code', lang: fence[2] || '', text: body.join('\n') });
      continue;
    }
    const h = l.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { flush(); out.push({ t: 'h', level: h[1].length, c: parseInline(h[2]) }); continue; }
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push({ t: 'hr' }); continue; }
    // setext headings: "Title" followed by === or ---
    if (para.length === 0 && i + 1 < lines.length && /^ {0,3}(=+|-{2,})\s*$/.test(lines[i + 1]) && !LIST.test(l) && !isRow(l)) {
      out.push({ t: 'h', level: lines[i + 1].trim()[0] === '=' ? 1 : 2, c: parseInline(l.trim()) });
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(l)) {
      flush();
      const body = [];
      while (i < lines.length && lines[i].trim() && (/^ {0,3}>/.test(lines[i]) || body.length)) {
        if (!/^ {0,3}>/.test(lines[i]) && (LIST.test(lines[i]) || /^ {0,3}#/.test(lines[i]))) break;
        body.push(lines[i].replace(/^ {0,3}> ?/, ''));
        i++;
      }
      i--;
      out.push({ t: 'quote', blocks: blocks(body) });
      continue;
    }
    if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1]) && l.includes('|')) {
      flush();
      const head = cells(l);
      const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : /^:-+/.test(c) ? 'left' : ''));
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]));
      i--;
      out.push({ t: 'table', align: head.map((_, k) => align[k] || ''), head: head.map(parseInline), rows: rows.map((r) => head.map((_, k) => parseInline(r[k] ?? ''))) });
      continue;
    }
    const li = l.match(LIST);
    if (li && (para.length === 0 || indentOf(l) < 4)) {
      flush();
      const base = indentOf(l);
      const ordered = /\d/.test(li[2]);
      const list = { t: ordered ? 'ol' : 'ul', start: ordered ? parseInt(li[2], 10) : 1, items: [] };
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (!m || indentOf(lines[i]) !== base || /\d/.test(m[2]) !== ordered) break;
        const contentIndent = m[1].length + m[2].length + 1;
        const body = [m[3]];
        i++;
        // the item's continuation: deeper-indented lines, or lazy lines of its paragraph
        while (i < lines.length) {
          const x = lines[i];
          if (!x.trim()) {
            // a blank line continues the item only if the next text line is indented into it
            let k = i + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && indentOf(lines[k]) >= Math.min(contentIndent, base + 2)) { body.push(''); i++; continue; }
            break;
          }
          if (indentOf(x) > base) { body.push(x.slice(Math.min(indentOf(x), contentIndent))); i++; continue; }
          if (LIST.test(x) || /^ {0,3}(#|>|```|~~~)/.test(x) || /^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(x)) break;
          if (body[body.length - 1] === '') break;
          body.push(x.trim()); // lazy continuation
          i++;
        }
        let task = null;
        const tm = body[0].match(/^\[([ xX])\]\s+(.*)$/);
        if (tm) { task = tm[1] !== ' '; body[0] = tm[2]; }
        list.items.push({ task, blocks: blocks(body) });
      }
      i--;
      out.push(list);
      continue;
    }
    para.push(l);
  }
  flush();
  return out;
}

// ---- rendering -------------------------------------------------------------------------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function inlineHtml(c) {
  return (c || []).map((n) => {
    switch (n.t) {
      case 'text': return esc(n.v);
      case 'b': return `<strong>${inlineHtml(n.c)}</strong>`;
      case 'i': return `<em>${inlineHtml(n.c)}</em>`;
      case 's': return `<del>${inlineHtml(n.c)}</del>`;
      case 'code': return `<code>${esc(n.v)}</code>`;
      case 'a': return `<a href="${esc(n.href)}" target="_blank" rel="noopener noreferrer">${inlineHtml(n.c)}</a>`;
      case 'br': return '<br>';
      default: return '';
    }
  }).join('');
}

export function toHtml(tree) {
  return (tree || []).map((b) => {
    switch (b.t) {
      case 'h': return `<h${b.level}>${inlineHtml(b.c)}</h${b.level}>`;
      case 'p': return `<p>${inlineHtml(b.c)}</p>`;
      case 'hr': return '<hr>';
      case 'code': return `<pre><code${b.lang ? ` class="lang-${esc(b.lang)}"` : ''}>${esc(b.text)}</code></pre>`;
      case 'quote': return `<blockquote>${toHtml(b.blocks)}</blockquote>`;
      case 'ul': case 'ol': {
        const tight = b.items.every((it) => it.blocks.length <= 1 || it.blocks.slice(1).every((x) => x.t === 'ul' || x.t === 'ol'));
        const items = b.items.map((it) => {
          const inner = tight ? it.blocks.map((x) => (x.t === 'p' ? inlineHtml(x.c) : toHtml([x]))).join('') : toHtml(it.blocks);
          const box = it.task == null ? '' : `<input type="checkbox" disabled${it.task ? ' checked' : ''}> `;
          return `<li${it.task == null ? '' : ' class="task"'}>${box}${inner}</li>`;
        }).join('');
        return b.t === 'ol' ? `<ol${b.start !== 1 ? ` start="${b.start}"` : ''}>${items}</ol>` : `<ul>${items}</ul>`;
      }
      case 'table': {
        const al = (k) => (b.align[k] ? ` style="text-align:${b.align[k]}"` : '');
        const th = b.head.map((c, k) => `<th${al(k)}>${inlineHtml(c)}</th>`).join('');
        const tr = b.rows.map((r) => `<tr>${r.map((c, k) => `<td${al(k)}>${inlineHtml(c)}</td>`).join('')}</tr>`).join('');
        return `<div class="tbl"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
      }
      default: return '';
    }
  }).join('\n');
}

export const inlineText = (c) => (c || []).map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'br' ? '\n' : n.t === 'a' ? (inlineText(n.c) === n.href ? n.href : `${inlineText(n.c)} (${n.href})`) : inlineText(n.c))).join('');

export function toText(tree, indent = '') {
  const out = [];
  for (const b of tree || []) {
    switch (b.t) {
      case 'h': { const s = inlineText(b.c); out.push(indent + s, indent + (b.level <= 2 ? (b.level === 1 ? '=' : '-').repeat(Math.min(60, [...s].length)) : '')); break; }
      case 'p': out.push(indent + inlineText(b.c).replace(/\n/g, '\n' + indent)); break;
      case 'hr': out.push(indent + '—'.repeat(20)); break;
      case 'code': out.push(b.text.split('\n').map((x) => indent + '    ' + x).join('\n')); break;
      case 'quote': out.push(toText(b.blocks, indent + '> ')); break;
      case 'ul': case 'ol': b.items.forEach((it, k) => {
        const mark = (b.t === 'ol' ? `${b.start + k}.` : '•') + (it.task == null ? '' : it.task ? ' [x]' : ' [ ]');
        const inner = toText(it.blocks, indent + '   ').replace(new RegExp('^' + indent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '   '), '');
        out.push(indent + mark + ' ' + inner);
      }); break;
      case 'table': {
        const rows = [b.head, ...b.rows].map((r) => r.map(inlineText));
        const w = rows[0].map((_, k) => Math.min(40, Math.max(...rows.map((r) => [...(r[k] || '')].length))));
        const line = (r) => indent + r.map((x, k) => (x || '').padEnd(w[k])).join(' | ').trimEnd();
        out.push([line(rows[0]), indent + w.map((n) => '-'.repeat(n)).join('-+-'), ...rows.slice(1).map(line)].join('\n'));
        break;
      }
    }
    if (b.t !== 'h' || b.level > 2) out.push('');
    else out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '') + (indent ? '' : '\n');
}

// first heading, or the first words — a document's title
export function titleOf(src, fallback = 'Document') {
  const tree = parse(src);
  const h = tree.find((b) => b.t === 'h');
  const s = h ? inlineText(h.c) : inlineText(tree.find((b) => b.t === 'p')?.c || []);
  return (s || fallback).replace(/\s+/g, ' ').trim().slice(0, 100) || fallback;
}

// a short plain-text preview of a long answer (for the side panel)
export function preview(src, max = 220) {
  const tree = parse(src);
  const parts = [];
  for (const b of tree) {
    if (b.t === 'p') parts.push(inlineText(b.c));
    else if (b.t === 'ul' || b.t === 'ol') parts.push(b.items.map((it) => inlineText(it.blocks[0]?.c || [])).filter(Boolean).join('; '));
    if (parts.join(' ').length > max) break;
  }
  const s = parts.join(' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') + '…' : s;
}
