import test from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, toText, scrub } from '../../src/panel/sessions.js';
import { setLang } from '../../src/panel/i18n.js';
import { shapeAnswer } from '../../src/panel/answer.js';
import { toDocx } from '../../src/panel/docx.js';
import { readZip } from '../../src/panel/zip.js';
import { parse } from '../../src/panel/markdown.js';
import { enginesFromText } from '../../src/agent/research.js';

test('answer: a long result next to a report stays whole in the document', () => {
  const result = 'Findings:\n' + Array.from({ length: 12 }, (_, i) => `- finding ${i + 1}`).join('\n');
  const a = shapeAnswer({ result, report: '# Report\n\nbody', next: [] });
  assert.ok(a.text.length <= 241);
  assert.ok(a.doc.startsWith(result));
  assert.ok(a.doc.endsWith('# Report\n\nbody'));
  const b = shapeAnswer({ result: 'Short.', report: '# R\n\nx' });
  assert.equal(b.text, 'Short.');
  assert.equal(b.doc, '# R\n\nx');
});

test('exports: model-call steps do not split tool groups; documents are included in full', () => {
  setLang('en');
  const rec = { title: 'T', created: 0, mode: 'balanced', usd: 0, runs: 1, log: [
    { k: 'user', text: 'go' }, { k: 'step', n: 1, ms: 10 }, { k: 'tool', label: 'a' }, { k: 'step', n: 2, ms: 10 }, { k: 'tool', label: 'b' },
    { k: 'result', text: 'short', success: true, usd: 0, ms: 5, doc: { id: 'd1', title: 'Doc' } },
  ] };
  const docs = [{ id: 'd1', title: 'Doc', md: '# Doc\n\n| a | b |\n|---|---|\n| 1 | 2 |' }];
  const m = toMarkdown(rec, docs);
  assert.equal((m.match(/<details><summary>/g) || []).length, 2); // one tool group + the document
  assert.match(m, /<summary>Steps: 2<\/summary>\n\n- a\n- b\n/);
  assert.match(m, /<summary>📎 Doc<\/summary>\n\n# Doc\n\n\| a \| b \|/);
  const t = toText(rec, docs);
  assert.match(t, /\[Doc\]\nDoc\n/);
  assert.match(toMarkdown(rec), /📎 Doc\n/); // no store → just the title
});

test('log: secrets inside URLs are removed too', () => {
  const s = scrub({ baseUrl: 'https://u:p4ss@llm.corp/v1?api-key=abc&x=1', apiKey: 'sk', engines: [{ url: 'https://s.example/?q=%s&token=zz' }], note: 'plain text' });
  assert.equal(s.apiKey, undefined);
  assert.equal(s.baseUrl, 'https://llm.corp/v1?api-key=…&x=1');
  assert.equal(s.engines[0].url, 'https://s.example/?q=%s&token=…');
  assert.equal(s.note, 'plain text');
});

test('docx: a nested ordered list restarts at its own level', async () => {
  const z = readZip(toDocx(parse('1. A\n   1. x\n   2. y\n2. B\n   1. z')));
  const num = await z.text('word/numbering.xml');
  const doc = await z.text('word/document.xml');
  const ids = [...doc.matchAll(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/>/g)].map((m) => m[1] + ':' + m[2]);
  assert.equal(ids.length, 5);
  const nested = [...new Set(ids.filter((x) => x.startsWith('1:')).map((x) => x.slice(2)))];
  assert.equal(nested.length, 2); // each nested list has its own numbering…
  for (const id of nested) assert.match(num, new RegExp(`<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"/>`)); // …restarted at level 1
});

test('engines: an old entry with its own parameters stays the user\'s own engine', () => {
  const r = enginesFromText('Google https://www.google.com/search?q=%s&hl=ru&gl=ru\nBing https://www.bing.com/search?q=%s');
  assert.deepEqual(r.engineIds, ['c1', 'bing']);
  assert.equal(r.customEngines[0].url, 'https://www.google.com/search?q=%s&hl=ru&gl=ru');
});

test('markdown: a link with balanced parentheses keeps its whole address', async () => {
  const { toHtml, parse: p } = await import('../../src/panel/markdown.js');
  const h = toHtml(p('See [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)) and [x](<https://a.b/c d>).'));
  assert.match(h, /href="https:\/\/en\.wikipedia\.org\/wiki\/Mercury_\(planet\)"[^>]*>Mercury<\/a> and/);
  assert.ok(!h.includes('</a>)'));
});

test('files: UTF-16 without a BOM is not taken for UTF-8; the fallback title is the given one', async () => {
  const { decodeText } = await import('../../src/panel/files.js');
  const le = new Uint8Array([...'hello world, plain ascii'].flatMap((c) => [c.charCodeAt(0), 0]));
  assert.equal(decodeText(le), 'hello world, plain ascii');
  const be = new Uint8Array([...'hello world'].flatMap((c) => [0, c.charCodeAt(0)]));
  assert.equal(decodeText(be), 'hello world');
  assert.equal(shapeAnswer({ result: 'ok', report: '| a |\n|---|\n| 1 |' }, { untitled: 'Без названия' }).docTitle, 'Без названия');
});
