// Attachments: any file the user gives the agent → text it can read or an image it can see, all
// inside the browser (nothing is uploaded anywhere). Plain text in any common encoding, Word / Excel /
// PowerPoint (.docx .xlsx .pptx), OpenDocument (.odt .ods .odp), EPUB, RTF, HTML, PDF (pdf.js; scanned
// pages become images for vision models), legacy .doc (best effort), images. Anything else can still
// be put into a site's upload field.
import { readZip } from './zip.js';

export const LIMITS = { file: 50 * 1024 * 1024, text: 3_000_000, sheetRows: 3000, sheetCols: 40, pdfPages: 1000, scanPages: 8, imageSide: 1568 };

const TEXT_EXT = new Set(('txt text md markdown mdx rst adoc org csv tsv tab json jsonl ndjson geojson xml xsd xsl rss atom yaml yml toml ini cfg conf properties env log srt vtt sub ass '
  + 'js mjs cjs ts tsx jsx vue svelte astro py pyi rb go rs java kt kts scala groovy c h cc cpp hpp cxx m mm cs fs vb swift dart lua pl pm r jl php sh bash zsh fish bat cmd ps1 '
  + 'sql graphql gql proto css scss sass less styl tex bib dockerfile makefile gradle cmake nix tf hcl sol ics vcf eml patch diff gitignore editorconfig').split(' '));
const HTML_EXT = new Set(['html', 'htm', 'xhtml', 'mhtml']);
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico', 'heic', 'heif']);
export const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

// ---- text decoding -------------------------------------------------------------------------
export function decodeText(u8) {
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder('utf-8').decode(u8.subarray(3));
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  // no BOM, many zero bytes at odd / even offsets → UTF-16 (ASCII UTF-16 is also valid UTF-8, so check first)
  let odd = 0, even = 0;
  const n = Math.min(u8.length, 4000);
  for (let i = 0; i < n; i++) if (u8[i] === 0) { if (i % 2) odd++; else even++; }
  if (odd > n / 4 && even < n / 50) return new TextDecoder('utf-16le').decode(u8);
  if (even > n / 4 && odd < n / 50) return new TextDecoder('utf-16be').decode(u8);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { /* not utf-8 */ }
  // single-byte: Cyrillic (windows-1251) if that gives mostly Cyrillic letters, else Western
  const cyr = new TextDecoder('windows-1251').decode(u8);
  const letters = cyr.match(/\p{L}/gu) || [];
  const cyrCount = letters.filter((c) => /[\u0400-\u04ff]/.test(c)).length;
  return cyrCount > letters.length * 0.3 ? cyr : new TextDecoder('windows-1252').decode(u8);
}
function looksText(u8) {
  const n = Math.min(u8.length, 8000);
  if (!n) return true;
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = u8[i]; if (b === 0) return false; if (b < 9 || (b > 13 && b < 32)) bad++; }
  return bad / n < 0.02;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', euro: '€', shy: '' };
export const unent = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return m; } }
  return ENT[e.toLowerCase()] ?? m;
});
const tidy = (s) => s.replace(/[ \t\u00a0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const cell = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
function mdTable(rows) {
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const pad = (r) => Array.from({ length: w }, (_, i) => cell(r[i]));
  return [`| ${pad(rows[0]).join(' | ')} |`, `|${' --- |'.repeat(w)}`, ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`)].join('\n');
}

// ---- HTML ----------------------------------------------------------------------------------
export function htmlToText(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h([1-6])\b[^>]*>/gi, (m, n) => '\n\n' + '#'.repeat(+n) + ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<\/(p|div|section|article|header|footer|blockquote|pre|tr|table|ul|ol|h[1-6]|dd|dt|figure|figcaption|main|nav|aside)>/gi, '\n')
    .replace(/<(p|div|section|article|blockquote|pre|tr|table|ul|ol|dl|figure|main)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = unent(s).replace(/[ \t]+/g, ' ').replace(/\n /g, '\n');
  return tidy(s);
}

// ---- Word (.docx) --------------------------------------------------------------------------
function styleNames(stylesXml) {
  const map = {};
  for (const m of String(stylesXml || '').matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = m[2].match(/<w:name w:val="([^"]+)"/);
    if (name) map[m[1]] = name[1];
  }
  return map;
}
export function docxToText(xml, stylesXml = '') {
  const names = styleNames(stylesXml);
  const out = [];
  const tables = []; // stack: {rows, row, cell}
  let para = '', style = '', list = false, lvl = 0;
  const re = /<w:tbl[ >]|<\/w:tbl>|<w:tr[ >]|<\/w:tr>|<w:tc[ >]|<\/w:tc>|<w:p[ >]|<w:p\/>|<\/w:p>|<w:pStyle w:val="([^"]*)"|<w:numPr>|<w:ilvl w:val="(\d+)"|<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:cr\/>|<w:noBreakHyphen\/>/g;
  for (const m of xml.matchAll(re)) {
    const tag = m[0];
    const tb = tables[tables.length - 1];
    if (tag.startsWith('<w:tbl')) tables.push({ rows: [], row: null, cell: null });
    else if (tag === '</w:tbl>') {
      const t = tables.pop();
      const md = mdTable(t.rows);
      const parent = tables[tables.length - 1];
      if (parent?.cell != null) parent.cell += ' ' + t.rows.map((r) => r.join(' / ')).join('; ');
      else if (md) out.push(md);
    } else if (tag.startsWith('<w:tr')) { if (tb) tb.row = []; }
    else if (tag === '</w:tr>') { if (tb?.row) { tb.rows.push(tb.row); tb.row = null; } }
    else if (tag.startsWith('<w:tc')) { if (tb) tb.cell = ''; }
    else if (tag === '</w:tc>') { if (tb && tb.row && tb.cell != null) { tb.row.push(tb.cell.trim()); tb.cell = null; } }
    else if (tag.startsWith('<w:p ') || tag === '<w:p>' || tag === '<w:p/>') { para = ''; style = ''; list = false; lvl = 0; }
    else if (m[1] != null) style = names[m[1]] || m[1];
    else if (tag === '<w:numPr>') list = true;
    else if (m[2] != null) lvl = +m[2];
    else if (m[3] != null) para += unent(m[3]);
    else if (tag === '<w:tab/>') para += '\t';
    else if (tag.startsWith('<w:br') || tag === '<w:cr/>') para += '\n';
    else if (tag === '<w:noBreakHyphen/>') para += '-';
    else if (tag === '</w:p>') {
      const text = para.trim();
      if (tb && tb.cell != null) { tb.cell += (tb.cell ? ' ' : '') + text; continue; }
      if (!text) continue;
      const h = style.match(/^(?:heading|заголовок)\s*(\d)$/i) || (/^title$|^название$/i.test(style) ? [0, '1'] : null) || style.match(/^(\d)$/);
      if (h) out.push('#'.repeat(Math.min(6, +h[1] || 1)) + ' ' + text);
      else if (list || /list/i.test(style)) out.push('  '.repeat(lvl) + '- ' + text);
      else out.push(text);
    }
  }
  // consecutive list items stay together; other blocks are separated by a blank line
  return tidy(out.reduce((acc, b, i) => acc + (i === 0 ? '' : /^\s*- /.test(b) && /^\s*- /.test(out[i - 1]) ? '\n' : '\n\n') + b, ''));
}

// ---- Excel (.xlsx) -------------------------------------------------------------------------
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const tText = (xml) => [...String(xml).matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map((m) => unent(m[1])).join('');
export async function xlsxToText(z) {
  const shared = [...String(await z.text('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => tText(m[1]));
  const wb = await z.text('xl/workbook.xml') || '';
  const rels = await z.text('xl/_rels/workbook.xml.rels') || '';
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/Id="([^"]+)"/)?.[1], t = m[0].match(/Target="([^"]+)"/)?.[1];
    if (id && t) target[id] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
  }
  const out = [];
  let n = 0;
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unent(m[0].match(/name="([^"]*)"/)?.[1] || `Sheet${n + 1}`);
    const rid = m[0].match(/r:id="([^"]+)"/)?.[1];
    const path = target[rid] || `xl/worksheets/sheet${++n}.xml`;
    const xml = await z.text(path);
    if (!xml) continue;
    const rows = [];
    let more = 0;
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= LIMITS.sheetRows) { more++; continue; }
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] || '';
        const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
        const idx = ref ? colIndex(ref) : row.length;
        if (idx >= LIMITS.sheetCols) continue;
        const type = attrs.match(/t="(\w+)"/)?.[1];
        const v = body.match(/<v>([^<]*)<\/v>/)?.[1];
        let val = '';
        if (type === 's') val = shared[+v] ?? '';
        else if (type === 'inlineStr') val = tText(body);
        else if (type === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else val = unent(v ?? '');
        row[idx] = val;
      }
      if (row.some((x) => x !== undefined && x !== '')) rows.push(Array.from(row, (x) => x ?? ''));
    }
    out.push(`## ${name}\n\n${rows.length ? mdTable(rows) : '(empty)'}${more ? `\n\n(${more} more rows not shown)` : ''}`);
  }
  return out.join('\n\n');
}

// ---- PowerPoint (.pptx) --------------------------------------------------------------------
const aParas = (xml) => [...String(xml).matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((p) => [...p[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((t) => unent(t[1])).join('')).filter((s) => s.trim());
export async function pptxToText(z) {
  const num = (s) => +s.match(/(\d+)\.xml$/)[1];
  const slides = z.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const out = [];
  for (const s of slides) {
    const lines = aParas(await z.text(s));
    const notes = aParas(await z.text(`ppt/notesSlides/notesSlide${num(s)}.xml`) || '').filter((l) => !/^\d+$/.test(l.trim()));
    out.push(`## Slide ${num(s)}\n\n${lines.join('\n') || '(no text)'}${notes.length ? `\n\nNotes: ${notes.join(' ')}` : ''}`);
  }
  return out.join('\n\n');
}

// ---- OpenDocument (.odt .ods .odp) ---------------------------------------------------------
export function odfToText(xml) {
  const out = [];
  let buf = null, kind = '', level = 1, list = 0;
  let table = null, row = null, cellText = null, repeat = 1;
  const re = /<text:h\b([^>]*)>|<\/text:h>|<text:p\b[^>]*\/>|<text:p\b[^>]*>|<\/text:p>|<text:list(?=[\s>])[^>]*>|<\/text:list>|<text:s(?: text:c="(\d+)")?\/>|<text:tab\/>|<text:line-break\/>|<table:table(?=[\s>])([^>]*)>|<\/table:table>|<table:table-row\b[^>]*>|<\/table:table-row>|<table:table-cell\b([^>]*?)(\/?)>|<\/table:table-cell>|<draw:page(?=[\s>])([^>]*)>|<[^>]+>|([^<]+)/g;
  for (const m of xml.matchAll(re)) {
    const tag = m[0];
    if (m[7] != null) { if (buf != null) buf += unent(m[7]); continue; }
    if (/^<text:h[\s>]/.test(tag)) { buf = ''; kind = 'h'; level = +(m[1].match(/outline-level="(\d)"/)?.[1] || 1); }
    else if (/^<text:p[\s/]/.test(tag) && tag.endsWith('/>')) { /* empty paragraph */ }
    else if (/^<text:p[\s>]/.test(tag)) { if (buf == null) { buf = ''; kind = 'p'; } else buf += ' '; }
    else if (tag === '</text:h>' || tag === '</text:p>') {
      if (buf == null) continue;
      const text = buf.trim();
      if (cellText != null) cellText += (cellText ? ' ' : '') + text;
      else if (text) out.push(kind === 'h' ? '#'.repeat(Math.min(6, level)) + ' ' + text : list ? '  '.repeat(list - 1) + '- ' + text : text);
      buf = null;
    } else if (tag.startsWith('<text:list ') || tag === '<text:list>') list++;
    else if (tag === '</text:list>') list = Math.max(0, list - 1);
    else if (/^<text:s[\s/]/.test(tag)) { if (buf != null) buf += ' '.repeat(+(m[2] || 1)); }
    else if (tag === '<text:tab/>') { if (buf != null) buf += '\t'; }
    else if (tag === '<text:line-break/>') { if (buf != null) buf += '\n'; }
    else if (tag.startsWith('<table:table ') || tag === '<table:table>') { table = { name: unent(m[3].match(/table:name="([^"]*)"/)?.[1] || ''), rows: [] }; }
    else if (tag === '</table:table>') {
      if (table) {
        while (table.rows.length && table.rows[table.rows.length - 1].every((c) => !c)) table.rows.pop();
        const w = Math.max(0, ...table.rows.map((r) => { let n = r.length; while (n && !r[n - 1]) n--; return n; }));
        const rows = table.rows.slice(0, LIMITS.sheetRows).map((r) => r.slice(0, Math.min(w, LIMITS.sheetCols)));
        if (rows.length) out.push((table.name ? `## ${table.name}\n\n` : '') + mdTable(rows));
      }
      table = null;
    } else if (/^<table:table-row[\s>]/.test(tag)) { row = []; }
    else if (tag === '</table:table-row>') { if (table && row) table.rows.push(row); row = null; }
    else if (/^<table:table-cell[\s>/]/.test(tag)) {
      repeat = Math.min(+(m[4].match(/number-columns-repeated="(\d+)"/)?.[1] || 1), LIMITS.sheetCols);
      if (m[5] === '/') { if (row) for (let i = 0; i < repeat; i++) row.push(''); }
      else cellText = '';
    } else if (tag === '</table:table-cell>') { if (row && cellText != null) for (let i = 0; i < repeat; i++) row.push(cellText.trim()); cellText = null; }
    else if (/^<draw:page[\s>]/.test(tag)) out.push(`## ${unent(m[6].match(/draw:name="([^"]*)"/)?.[1] || 'Slide')}`);
  }
  return tidy(out.join('\n\n'));
}

// ---- EPUB ----------------------------------------------------------------------------------
async function epubToText(z) {
  const container = await z.text('META-INF/container.xml') || '';
  const opfPath = container.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await z.text(opfPath) : null;
  if (!opf) throw new Error('not an EPUB book');
  const dir = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : '';
  const items = {};
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = m[0].match(/\bid="([^"]+)"/)?.[1], href = m[0].match(/href="([^"]+)"/)?.[1];
    if (id && href) items[id] = dir + decodeURIComponent(href);
  }
  const parts = [];
  for (const m of opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)) {
    const html = items[m[1]] ? await z.text(items[m[1]]) : null;
    if (html) parts.push(htmlToText(html));
  }
  return tidy(parts.join('\n\n'));
}

// ---- RTF -----------------------------------------------------------------------------------
const RTF_SKIP = new Set('fonttbl colortbl stylesheet info pict object themedata colorschememapping datastore latentstyles listtable listoverridetable rsidtbl generator xmlnstbl mmathPr header headerl headerr headerf footer footerl footerr footerf fldinst filetbl revtbl'.split(' '));
export function rtfToText(src) {
  const s = String(src);
  let out = '', bytes = [], cp = 1252, uc = 1, skipN = 0;
  const stack = [];
  let skip = false;
  const flush = () => { if (bytes.length) { try { out += new TextDecoder('windows-' + cp).decode(new Uint8Array(bytes)); } catch { out += new TextDecoder('windows-1252').decode(new Uint8Array(bytes)); } bytes = []; } };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{') { flush(); stack.push({ skip, uc }); continue; }
    if (ch === '}') { flush(); const st = stack.pop(); if (st) { skip = st.skip; uc = st.uc; } continue; }
    if (ch === '\\') {
      const next = s[i + 1];
      if (next === '\\' || next === '{' || next === '}') { flush(); if (!skip) out += next; i++; continue; }
      if (next === "'") { const hex = s.substr(i + 2, 2); i += 3; if (skipN > 0) { skipN--; continue; } if (!skip) bytes.push(parseInt(hex, 16)); continue; }
      if (next === '*') { skip = true; i++; continue; }
      if (next === '~') { flush(); if (!skip) out += '\u00a0'; i++; continue; }
      if (next === '-' || next === '_') { flush(); if (!skip && next === '_') out += '-'; i++; continue; }
      const m = s.slice(i + 1).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (!m) { i++; continue; }
      i += m[0].length;
      const word = m[1], arg = m[2] != null ? +m[2] : null;
      flush();
      if (RTF_SKIP.has(word)) { skip = true; continue; }
      if (word === 'ansicpg' && arg) cp = arg;
      else if (word === 'uc' && arg != null) uc = arg;
      else if (word === 'u' && arg != null) { if (!skip) out += String.fromCharCode(arg < 0 ? arg + 65536 : arg); skipN = uc; }
      else if (!skip && (word === 'par' || word === 'line' || word === 'sect' || word === 'page')) out += '\n';
      else if (!skip && word === 'tab') out += '\t';
      else if (!skip && word === 'cell') out += ' | ';
      else if (!skip && word === 'row') out += '\n';
      else if (!skip && (word === 'emdash' || word === 'endash')) out += word === 'emdash' ? '—' : '–';
      else if (!skip && (word === 'lquote' || word === 'rquote')) out += "'";
      else if (!skip && (word === 'ldblquote' || word === 'rdblquote')) out += '"';
      else if (!skip && word === 'bullet') out += '•';
      continue;
    }
    if (ch === '\r' || ch === '\n') continue;
    if (skipN > 0) { skipN--; continue; }
    if (!skip) { flush(); out += ch; }
  }
  flush();
  return tidy(out);
}

// ---- legacy Word (.doc): text runs, best effort ---------------------------------------------
export function docBinaryText(u8) {
  const runs16 = [];
  let cur = '';
  for (let i = 0; i + 1 < u8.length; i += 2) {
    const c = u8[i] | (u8[i + 1] << 8);
    const ok = (c >= 0x20 && c < 0x7f) || (c >= 0xa0 && c < 0x2000) || c === 0x0d || c === 0x09 || (c >= 0x2010 && c <= 0x2026) || c === 0x20ac;
    if (ok) cur += c === 0x0d ? '\n' : String.fromCharCode(c);
    else { if (cur.replace(/\s/g, '').length >= 12) runs16.push(cur); cur = ''; }
  }
  if (cur.replace(/\s/g, '').length >= 12) runs16.push(cur);
  const t16 = runs16.join('\n');
  const t8 = (new TextDecoder('windows-1252').decode(u8).match(/[\x20-\x7e\r\t\u00a0-\u00ff]{20,}/g) || []).join('\n').replace(/\r/g, '\n');
  return tidy((t16.length >= t8.length * 0.5 ? t16 : t8).replace(/[^\S\n]+/g, ' '));
}

// ---- zip-based formats ---------------------------------------------------------------------
async function zipped(u8, ext) {
  const z = readZip(u8);
  const has = (n) => z.has(n);
  if (has('word/document.xml')) return { text: docxToText(await z.text('word/document.xml'), await z.text('word/styles.xml')), info: 'Word document' };
  if (has('xl/workbook.xml')) return { text: await xlsxToText(z), info: 'Excel workbook' };
  if (has('ppt/presentation.xml')) return { text: await pptxToText(z), info: 'PowerPoint presentation' };
  if (has('content.xml') && has('mimetype')) {
    const mt = (await z.text('mimetype') || '').trim();
    const info = /spreadsheet/.test(mt) ? 'OpenDocument spreadsheet' : /presentation/.test(mt) ? 'OpenDocument presentation' : 'OpenDocument text';
    if (/epub/.test(mt)) return { text: await epubToText(z), info: 'EPUB book' };
    return { text: odfToText(await z.text('content.xml')), info };
  }
  if (has('META-INF/container.xml')) return { text: await epubToText(z), info: 'EPUB book' };
  // a plain .zip: list what is inside
  if (ext === 'zip') return { text: z.names.slice(0, 500).join('\n'), info: `ZIP archive, ${z.names.length} files (names only)` };
  throw new Error('unknown archive format');
}

// ---- PDF (pdf.js, loaded on first use) -----------------------------------------------------
let pdfjs = null;
async function pdfLib() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}
async function readPdf(u8, { scans = true } = {}) {
  const lib = await pdfLib();
  let doc, task;
  try {
    task = lib.getDocument({
      data: u8, isEvalSupported: false, useSystemFonts: true,
      cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href, cMapPacked: true,
      wasmUrl: new URL('../vendor/pdfjs/wasm/', import.meta.url).href,
    });
    doc = await task.promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('the PDF is password-protected');
    throw e;
  }
  const n = Math.min(doc.numPages, LIMITS.pdfPages);
  const parts = [], blank = [];
  let total = 0;
  for (let p = 1; p <= n && total < LIMITS.text; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let s = '', lastY = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const y = it.transform?.[5];
      if (lastY != null && y != null && Math.abs(y - lastY) > (it.height || 8) * 0.6 && !s.endsWith('\n')) s += '\n';
      s += it.str;
      if (it.hasEOL) s += '\n';
      lastY = y;
    }
    s = tidy(s);
    if (s.replace(/\s/g, '').length < 20) blank.push(p);
    parts.push(`--- page ${p} ---\n${s}`);
    total += s.length;
  }
  // scanned pages carry no text: render them as images for a model that can see
  const images = [];
  if (scans && typeof document !== 'undefined') {
    for (const p of blank.slice(0, LIMITS.scanPages)) {
      const page = await doc.getPage(p);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 1400 / Math.max(v1.width, v1.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
      images.push({ page: p, url: canvas.toDataURL('image/jpeg', 0.82), w: canvas.width, h: canvas.height });
    }
  }
  const pages = doc.numPages;
  await task.destroy();
  const scanned = blank.length ? `, ${blank.length} page(s) without text (scans)` : '';
  // only scans: no text at all (the page images are the content)
  const anyText = parts.some((p) => p.replace(/^--- page \d+ ---\n?/, '').trim());
  return { kind: 'text', text: anyText ? parts.join('\n\n') : '', info: `PDF, ${pages} page${pages === 1 ? '' : 's'}${scanned}`, pages, images };
}

// ---- images --------------------------------------------------------------------------------
async function readImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, LIMITS.imageSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const size = `${bmp.width}×${bmp.height}`;
  bmp.close?.();
  return { info: `image ${size}`, images: [{ url: canvas.toDataURL('image/jpeg', 0.85), w, h }] };
}

// ---- entry ---------------------------------------------------------------------------------
// File → { name, type, size, kind: 'text' | 'image' | 'binary', text?, info, images?: [{url,w,h,page?}], note? }
export async function readAttachment(file) {
  const ext = extOf(file.name);
  const base = { name: file.name || 'file', type: file.type || '', size: file.size };
  if (file.size > LIMITS.file) return { ...base, kind: 'binary', info: 'file', note: 'too large to read (over 50 MB); it can still be uploaded to a site' };
  const u8 = new Uint8Array(await file.arrayBuffer());
  const head = (n) => String.fromCharCode(...u8.subarray(0, n));
  try {
    let r = null;
    if (IMG_EXT.has(ext) || /^image\/(?!svg)/.test(base.type)) r = await readImage(file);
    else if (ext === 'pdf' || head(5) === '%PDF-') r = await readPdf(u8);
    else if (head(2) === 'PK') r = await zipped(u8, ext);
    else if (ext === 'rtf' || head(5) === '{\\rtf') r = { text: rtfToText(decodeText(u8)), info: 'RTF document' };
    else if (u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) {
      if (ext === 'doc' || ext === 'dot' || ext === 'wps') r = { text: docBinaryText(u8), info: 'Word 97–2003 document', note: 'old .doc format: text read on a best-effort basis (save as .docx for exact text)' };
      else throw new Error(`old Office format (.${ext || 'bin'}): save it as .xlsx / .pptx / .docx`);
    } else if (HTML_EXT.has(ext) || /html/.test(base.type)) r = { text: htmlToText(decodeText(u8)), info: 'web page' };
    else if (TEXT_EXT.has(ext) || /^text\/|json|xml|javascript|yaml|csv|svg/.test(base.type) || ext === 'svg' || looksText(u8)) r = { text: decodeText(u8), info: ext ? `.${ext} text` : 'text' };
    if (!r) return { ...base, kind: 'binary', info: base.type || (ext ? `.${ext} file` : 'file'), note: 'not a readable document; it can still be uploaded to a site' };
    const text = r.text != null ? String(r.text).slice(0, LIMITS.text) : undefined;
    const kind = r.kind || (r.images?.length && !text ? 'image' : 'text');
    return { ...base, kind, ...r, text, ...(r.text && r.text.length > LIMITS.text ? { note: `only the first ${LIMITS.text} characters are kept` } : {}) };
  } catch (e) {
    return { ...base, kind: 'binary', info: base.type || (ext ? `.${ext} file` : 'file'), note: 'could not read it: ' + (e?.message || e) };
  }
}
