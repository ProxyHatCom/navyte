import test from 'node:test';
import assert from 'node:assert/strict';
import { zip, readZip, crc32 } from '../../src/panel/zip.js';
import { toDocx } from '../../src/panel/docx.js';
import { parse } from '../../src/panel/markdown.js';

test('zip: crc32 and a stored round trip with unicode names', async () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  const z = zip([{ name: 'a.txt', data: 'привет' }, { name: 'dir/б.xml', data: new Uint8Array([1, 2, 3]) }]);
  const r = readZip(z);
  assert.deepEqual(r.names, ['a.txt', 'dir/б.xml']);
  assert.equal(await r.text('a.txt'), 'привет');
  assert.deepEqual([...(await r.bytes('dir/б.xml'))], [1, 2, 3]);
  assert.equal(await r.text('missing'), null);
});

test('zip: reads deflated entries', async () => {
  const raw = new TextEncoder().encode('deflate me '.repeat(50));
  const comp = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const z = zip([{ name: 'x.txt', data: comp }]);
  // turn the stored entry into a deflated one (method 8, real size)
  const dv = new DataView(z.buffer);
  dv.setUint16(8, 8, true); dv.setUint32(22, raw.length, true);
  const cd = z.length - 22 - 46 - 5;
  dv.setUint16(cd + 10, 8, true); dv.setUint32(cd + 24, raw.length, true);
  assert.equal(await readZip(z).text('x.txt'), 'deflate me '.repeat(50));
});

test('zip: not a zip throws', () => {
  assert.throws(() => readZip(new TextEncoder().encode('plain text')), /not a zip/);
});

test('docx: parts, headings, lists, tables, links, escaping', async () => {
  const src = '# Отчёт <1>\n\nText **bold** & [link](https://a.test/?a=1&b=2)\n\n- one\n  - two\n\n2. first\n3. second\n\n| A | B |\n|---|--:|\n| x | 1 |\n\n```\ncode <x>\n```\n\n> quote';
  const bytes = toDocx(parse(src), { title: 'Отчёт' });
  const z = readZip(bytes);
  for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) assert.ok(z.has(p), p);
  const doc = await z.text('word/document.xml');
  assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Отчёт &lt;1&gt;<\/w:t>/);
  assert.match(doc, /<w:b\/><\/w:rPr><w:t xml:space="preserve">bold<\/w:t>/);
  assert.match(doc, /<w:hyperlink r:id="rId100"/);
  assert.match(doc, /<w:ilvl w:val="1"\/><w:numId w:val="1"\/>/);
  assert.match(doc, /<w:numId w:val="2"\/>/);
  assert.match(doc, /<w:tbl>.*<w:jc w:val="right"\/>.*<\/w:tbl>/s);
  assert.match(doc, /code &lt;x&gt;/);
  assert.match(doc, /<w:pStyle w:val="Quote"\/>/);
  const rels = await z.text('word/_rels/document.xml.rels');
  assert.match(rels, /Target="https:\/\/a\.test\/\?a=1&amp;b=2" TargetMode="External"/);
  const num = await z.text('word/numbering.xml');
  assert.match(num, /<w:num w:numId="2"><w:abstractNumId w:val="1"\/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="2"\/>/);
  assert.match(await z.text('docProps/core.xml'), /<dc:title>Отчёт<\/dc:title>/);
});

test('docx: control characters are dropped (XML 1.0)', async () => {
  const doc = await readZip(toDocx(parse('bad\u0001char\u0008s'))).text('word/document.xml');
  assert.match(doc, />badchars</);
});
