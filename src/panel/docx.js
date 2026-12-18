// Markdown tree (markdown.js) → a .docx file (Office Open XML), no library: styles for headings,
// lists (real Word numbering), tables, quotes, code, links. Opens in Word, Google Docs, LibreOffice.
import { zip } from './zip.js';

// XML 1.0 forbids most control characters
const x = (s) => String(s ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function runs(c, ctx, fmt = {}) {
  let out = '';
  for (const n of c || []) {
    if (n.t === 'text') out += run(n.v, fmt);
    else if (n.t === 'code') out += run(n.v, { ...fmt, code: true });
    else if (n.t === 'br') out += '<w:r><w:br/></w:r>';
    else if (n.t === 'b') out += runs(n.c, ctx, { ...fmt, b: true });
    else if (n.t === 'i') out += runs(n.c, ctx, { ...fmt, i: true });
    else if (n.t === 's') out += runs(n.c, ctx, { ...fmt, s: true });
    else if (n.t === 'a') {
      const id = 'rId' + (100 + ctx.links.length);
      ctx.links.push({ id, href: n.href });
      out += `<w:hyperlink r:id="${id}" w:history="1">${runs(n.c, ctx, { ...fmt, link: true })}</w:hyperlink>`;
    }
  }
  return out;
}
function run(text, f) {
  const pr = (f.link ? '<w:rStyle w:val="Hyperlink"/>' : f.code ? '<w:rStyle w:val="CodeChar"/>' : '')
    + (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
}
// paragraphs of a list item's later blocks line up with its text (ind goes last: Word checks the order)
const indentAll = (xml, left) => (xml.includes('<w:tbl>') ? xml : xml.replace(/<w:p>(<w:pPr>(.*?)<\/w:pPr>)?/g, (m, has, inner) => `<w:p><w:pPr>${inner || ''}<w:ind w:left="${left}"/></w:pPr>`));
const para = (inner, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${inner}</w:p>`;

function body(tree, ctx, depth = { list: -1, quote: false }) {
  let out = '';
  for (const b of tree || []) {
    const quote = depth.quote ? '<w:pStyle w:val="Quote"/>' : '';
    switch (b.t) {
      case 'h': out += para(runs(b.c, ctx), `<w:pStyle w:val="Heading${b.level}"/>`); break;
      case 'p': out += para(runs(b.c, ctx), quote); break;
      case 'hr': out += para('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>'); break;
      case 'code': out += para(b.text.split('\n').map((l, k) => (k ? '<w:r><w:br/></w:r>' : '') + run(l, { code: true })).join(''), '<w:pStyle w:val="Code"/>'); break;
      case 'quote': out += body(b.blocks, ctx, { ...depth, quote: true }); break;
      case 'ul': case 'ol': {
        const level = Math.min(depth.list + 1, 8);
        let numId = 1;
        if (b.t === 'ol') { numId = ctx.nums.length + 2; ctx.nums.push({ numId, start: b.start, level }); }
        for (const it of b.items) {
          const [first, ...rest] = it.blocks;
          const box = it.task == null ? '' : run(it.task ? '☑ ' : '☐ ', {});
          const inner = first && first.t === 'p' ? runs(first.c, ctx) : '';
          out += para(box + inner, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`);
          const more = first && first.t !== 'p' ? it.blocks : rest;
          for (const sub of more) {
            if (sub.t === 'ul' || sub.t === 'ol') out += body([sub], ctx, { ...depth, list: level });
            else out += indentAll(body([sub], ctx, depth), 720 * (level + 1));
          }
        }
        break;
      }
      case 'table': {
        const cols = b.head.length || 1;
        const cell = (c, k, head) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(5000 / cols)}" w:type="pct"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${para(runs(c, ctx, head ? { b: true } : {}), b.align[k] ? `<w:jc w:val="${b.align[k] === 'right' ? 'right' : b.align[k] === 'center' ? 'center' : 'left'}"/>` : '')}</w:tc>`;
        out += `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(cols)}</w:tblGrid>`
          + `<w:tr><w:trPr><w:tblHeader/></w:trPr>${b.head.map((c, k) => cell(c, k, true)).join('')}</w:tr>`
          + b.rows.map((r) => `<w:tr>${r.map((c, k) => cell(c, k, false)).join('')}</w:tr>`).join('')
          + '</w:tbl>' + para('');
        break;
      }
    }
  }
  return out;
}

function lvls(ordered) {
  let s = '';
  const bullets = ['•', '◦', '▪'];
  for (let i = 0; i < 9; i++) {
    s += `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? (i % 3 === 1 ? 'lowerLetter' : i % 3 === 2 ? 'lowerRoman' : 'decimal') : 'bullet'}"/>`
      + `<w:lvlText w:val="${ordered ? `%${i + 1}.` : bullets[i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr>`
      + (ordered ? '' : '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr>') + '</w:lvl>';
  }
  return s;
}

const STYLES = `${HEAD}<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[1, 2, 3, 4, 5, 6].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${n <= 2 ? 320 : 240}" w:after="${n <= 2 ? 120 : 80}"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="1F2937"/><w:sz w:val="${[36, 30, 26, 24, 22, 22][n - 1]}"/><w:szCs w:val="${[36, 30, 26, 24, 22, 22][n - 1]}"/></w:rPr></w:style>`).join('\n')}
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="D1D5DB"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="4B5563"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>`).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

// tree → Uint8Array (.docx)
export function toDocx(tree, { title = 'Document', author = 'Navyte', lang = 'en-US' } = {}) {
  const ctx = { links: [], nums: [] };
  const content = body(tree, ctx) || para('');
  const doc = `${HEAD}<w:document ${W}><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const numbering = `${HEAD}<w:numbering ${W}>`
    + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(false)}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(true)}</w:abstractNum>`
    + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    + ctx.nums.map((n) => `<w:num w:numId="${n.numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${n.level | 0}"><w:startOverride w:val="${Math.max(0, n.start | 0)}"/></w:lvlOverride></w:num>`).join('')
    + '</w:numbering>';
  const rels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
    + ctx.links.map((l) => `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(l.href)}" TargetMode="External"/>`).join('')
    + '</Relationships>';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
    + `<dc:title>${x(title)}</dc:title><dc:creator>${x(author)}</dc:creator><dc:language>${x(lang)}</dc:language>`
    + `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const root = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
  return zip([
    { name: '[Content_Types].xml', data: types },
    { name: '_rels/.rels', data: root },
    { name: 'word/document.xml', data: doc },
    { name: 'word/styles.xml', data: STYLES },
    { name: 'word/numbering.xml', data: numbering },
    { name: 'word/_rels/document.xml.rels', data: rels },
    { name: 'docProps/core.xml', data: core },
  ]);
}
