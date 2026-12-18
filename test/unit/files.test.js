import test from 'node:test';
import assert from 'node:assert/strict';
import { readAttachment, decodeText, htmlToText, rtfToText, odfToText, docBinaryText, extOf } from '../../src/panel/files.js';
import { zip } from '../../src/panel/zip.js';
import { toDocx } from '../../src/panel/docx.js';
import { parse } from '../../src/panel/markdown.js';

const file = (data, name, type = '') => new File([data], name, { type });
const cp1251 = (s) => new Uint8Array([...s].map((c) => { const k = c.charCodeAt(0); return k >= 0x410 && k <= 0x44f ? k - 0x410 + 0xc0 : k === 0x451 ? 0xb8 : k === 0x401 ? 0xa8 : k; }));

test('files: text in utf-8, utf-16 (BOM) and windows-1251 is decoded', () => {
  assert.equal(decodeText(new TextEncoder().encode('Привет, мир')), 'Привет, мир');
  const u16 = new Uint8Array([0xff, 0xfe, ...[...'Hi Ж'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
  assert.equal(decodeText(u16), 'Hi Ж');
  assert.equal(decodeText(cp1251('Привет, мир! Это проверка кодировки.')), 'Привет, мир! Это проверка кодировки.');
  assert.equal(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');
});

test('files: .md / .csv / code are read as text, unknown binary is not', async () => {
  const md = await readAttachment(file('# Title\n\ntext', 'notes.md'));
  assert.equal(md.kind, 'text');
  assert.equal(md.text, '# Title\n\ntext');
  const csv = await readAttachment(file('a,b\n1,2', 'data.csv', 'text/csv'));
  assert.equal(csv.text, 'a,b\n1,2');
  const bin = await readAttachment(file(new Uint8Array([0, 1, 2, 3, 0, 255, 0, 9]), 'blob.bin'));
  assert.equal(bin.kind, 'binary');
  assert.match(bin.note, /uploaded/);
  assert.equal(extOf('Report.DOCX'), 'docx');
});

test('files: .docx → headings, lists, tables', async () => {
  const bytes = toDocx(parse('# Отчёт\n\nПервый абзац.\n\n- пункт один\n- пункт два\n\n| Модель | Цена |\n|---|---|\n| A | $5 |'));
  const r = await readAttachment(file(bytes, 'r.docx'));
  assert.equal(r.kind, 'text');
  assert.equal(r.info, 'Word document');
  assert.match(r.text, /^# Отчёт\n\nПервый абзац\.\n\n- пункт один\n- пункт два\n\n\| Модель \| Цена \|\n\| --- \| --- \|\n\| A \| \$5 \|$/);
});

test('files: .xlsx → one markdown table per sheet (shared, inline, numbers, sparse cells)', async () => {
  const bytes = zip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Цены" sheetId="1" r:id="rId1"/><sheet name="B&amp;C" sheetId="2" r:id="rId2"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Name</t></si><si><t>Price</t></si><si><r><t>Air </t></r><r><t>13</t></r></si></sst>' },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>1149</v></c></row></sheetData></worksheet>' },
    { name: 'xl/worksheets/sheet2.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x|y</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>' },
  ]);
  const r = await readAttachment(file(bytes, 'p.xlsx'));
  assert.equal(r.info, 'Excel workbook');
  assert.match(r.text, /## Цены\n\n\| Name \| Price \|  \|\n\| --- \| --- \| --- \|\n\| Air 13 \|  \| 1149 \|/);
  assert.match(r.text, /## B&C\n\n\| x\\\|y \| TRUE \|/);
});

test('files: .pptx → slides in order with notes', async () => {
  const slide = (t) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p><a:p><a:r><a:t>line 2</a:t></a:r></a:p></p:sld>`;
  const bytes = zip([
    { name: 'ppt/presentation.xml', data: '<p:presentation/>' },
    { name: 'ppt/slides/slide10.xml', data: slide('Ten') },
    { name: 'ppt/slides/slide2.xml', data: slide('Two') },
    { name: 'ppt/notesSlides/notesSlide2.xml', data: '<p:notes><a:p><a:r><a:t>speaker note</a:t></a:r></a:p><a:p><a:r><a:t>2</a:t></a:r></a:p></p:notes>' },
  ]);
  const r = await readAttachment(file(bytes, 'deck.pptx'));
  assert.equal(r.text, '## Slide 2\n\nTwo\nline 2\n\nNotes: speaker note\n\n## Slide 10\n\nTen\nline 2');
});

test('files: OpenDocument text with headings, lists, spaces and a table', () => {
  const xml = '<office:text><text:h text:outline-level="2">Глава &amp; 1</text:h><text:p>A<text:s text:c="2"/>B<text:tab/>C</text:p>'
    + '<text:list><text:list-item><text:p>one</text:p></text:list-item><text:list-item><text:p>two</text:p></text:list-item></text:list>'
    + '<table:table table:name="T"><table:table-column/><table:table-row><table:table-cell><text:p>k</text:p></table:table-cell><table:table-cell><text:p>v</text:p></table:table-cell><table:table-cell table:number-columns-repeated="500"/></table:table-row>'
    + '<table:table-row><table:table-cell><text:p>x</text:p></table:table-cell><table:table-cell><text:p>1</text:p></table:table-cell></table:table-row></table:table>'
    + '<text:p text:style-name="P1"/><text:hidden-paragraph text:condition="x"/></office:text>';
  assert.equal(odfToText(xml), '## Глава & 1\n\nA  B\tC\n\n- one\n\n- two\n\n## T\n\n| k | v |\n| --- | --- |\n| x | 1 |');
});

test('files: EPUB chapters in spine order', async () => {
  const bytes = zip([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>' },
    { name: 'OEBPS/content.opf', data: '<package><manifest><item id="c2" href="ch%202.xhtml"/><item id="c1" href="ch1.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>' },
    { name: 'OEBPS/ch1.xhtml', data: '<html><head><title>x</title><style>p{}</style></head><body><h1>One</h1><p>First &laquo;chapter&raquo;.</p></body></html>' },
    { name: 'OEBPS/ch 2.xhtml', data: '<html><body><h1>Two</h1><ul><li>a</li><li>b</li></ul></body></html>' },
  ]);
  const r = await readAttachment(file(bytes, 'book.epub'));
  assert.equal(r.info, 'EPUB book');
  assert.equal(r.text, '# One\n\nFirst «chapter».\n\n# Two\n\n- a\n- b');
});

test('files: RTF with a codepage, \\u escapes and skipped groups', () => {
  const rtf = "{\\rtf1\\ansi\\ansicpg1251{\\fonttbl{\\f0 Arial;}}{\\*\\generator X;}\\f0 \\'cf\\'f0\\'e8\\'e2\\'e5\\'f2\\par Smile \\u9786? ok\\tab end\\par}";
  assert.equal(rtfToText(rtf), 'Привет\nSmile ☺ ok\tend');
});

test('files: html to text keeps structure, drops scripts', () => {
  assert.equal(htmlToText('<html><head><title>t</title></head><body><script>x()</script><h2>Hi</h2><p>a&nbsp;b<br>c</p><table><tr><td>1</td><td>2</td></tr></table></body></html>'), '## Hi\n\na\u00a0b\nc\n\n| 1 | 2');
});

test('files: legacy .doc text runs (best effort)', async () => {
  const text = 'Договор поставки номер 15 от 18 декабря';
  const u16 = new Uint8Array([...text].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]));
  const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(64).fill(0), ...u16, 0, 0, 1, 2]);
  assert.match(docBinaryText(bytes), /Договор поставки номер 15 от 18 декабря/);
  const r = await readAttachment(file(bytes, 'old.doc'));
  assert.match(r.text, /Договор поставки/);
  assert.match(r.note, /best-effort/);
  const xls = await readAttachment(file(bytes, 'old.xls'));
  assert.equal(xls.kind, 'binary');
  assert.match(xls.note, /\.xlsx/);
});
