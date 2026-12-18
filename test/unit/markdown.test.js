import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, toHtml, toText, parseInline, titleOf, preview } from '../../src/panel/markdown.js';

const html = (s) => toHtml(parse(s));

test('markdown: headings, paragraphs, emphasis, code, links', () => {
  const h = html('# Title\n\nSome **bold**, *it*, _it2_, ~~gone~~, `x < y` and [link](https://a.test/?q=1&b=2).\nnext line');
  assert.match(h, /<h1>Title<\/h1>/);
  assert.match(h, /<strong>bold<\/strong>, <em>it<\/em>, <em>it2<\/em>, <del>gone<\/del>, <code>x &lt; y<\/code>/);
  assert.match(h, /<a href="https:\/\/a\.test\/\?q=1&amp;b=2" target="_blank" rel="noopener noreferrer">link<\/a>/);
  assert.match(h, /\.\snext line<\/p>/);
});

test('markdown: unsafe links and raw html stay text', () => {
  const h = html('[x](javascript:alert(1)) <img src=x onerror=alert(1)> ![p](data:image/png;base64,AA)');
  assert.doesNotMatch(h, /href="javascript|<img/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('markdown: snake_case is not emphasis, bare links are linked', () => {
  const h = html('use my_var_name here https://example.com/a_b.');
  assert.match(h, /my_var_name/);
  assert.doesNotMatch(h, /<em>/);
  assert.match(h, /<a href="https:\/\/example\.com\/a_b"/);
});

test('markdown: nested lists, ordered start, task items', () => {
  const tree = parse('- one\n  - one.a\n  - one.b\n- two\n\n3. three\n4. four\n\n- [x] done\n- [ ] todo');
  assert.equal(tree[0].t, 'ul');
  assert.equal(tree[0].items.length, 2);
  assert.equal(tree[0].items[0].blocks[1].t, 'ul');
  assert.equal(tree[1].t, 'ol');
  assert.equal(tree[1].start, 3);
  assert.equal(tree[2].items[0].task, true);
  assert.equal(tree[2].items[1].task, false);
  const h = toHtml(tree);
  assert.match(h, /<ol start="3"><li>three<\/li><li>four<\/li><\/ol>/);
  assert.match(h, /<li>one<ul><li>one\.a<\/li><li>one\.b<\/li><\/ul><\/li>/);
});

test('markdown: tables with alignment and escaped pipes', () => {
  const tree = parse('| Name | Price |\n|:---|---:|\n| A \\| B | $5 |\n| C | $7 |');
  const t = tree[0];
  assert.equal(t.t, 'table');
  assert.deepEqual(t.align, ['left', 'right']);
  assert.equal(t.rows.length, 2);
  assert.match(toHtml(tree), /<td style="text-align:left">A \| B<\/td><td style="text-align:right">\$5<\/td>/);
});

test('markdown: code fences, quotes, hr, setext heading', () => {
  const tree = parse('Intro\n=====\n\n```js\nconst a = "<b>";\n```\n\n> quoted **text**\n> more\n\n---\n\nend');
  assert.deepEqual(tree.map((b) => b.t), ['h', 'code', 'quote', 'hr', 'p']);
  assert.equal(tree[1].lang, 'js');
  assert.equal(tree[1].text, 'const a = "<b>";');
  assert.match(toHtml(tree), /<pre><code class="lang-js">const a = &quot;&lt;b&gt;&quot;;<\/code><\/pre>/);
});

test('markdown: plain text export keeps structure', () => {
  const s = toText(parse('# Report\n\nText with [a link](https://x.test).\n\n- a\n- b\n\n| K | V |\n|---|---|\n| x | 1 |'));
  assert.match(s, /^Report\n=+\n\nText with a link \(https:\/\/x\.test\)\.\n\n• a\n• b\n\nK \| V\n-+-\+-+\nx \| 1\n$/);
});

test('markdown: title and preview', () => {
  assert.equal(titleOf('Some intro\n\n## Prices in Dubai\n\ntext'), 'Prices in Dubai');
  assert.equal(titleOf('No heading at all here.'), 'No heading at all here.');
  const p = preview('# T\n\n' + 'word '.repeat(100), 50);
  assert.ok(p.length <= 51 && p.endsWith('…'));
});

test('markdown: inline edge cases do not hang or drop text', () => {
  for (const s of ['**unclosed', '*', '`', '[x](', 'a * b * c', '~~', '__init__', '\\*lit\\*']) {
    const txt = parseInline(s).map((n) => n.v ?? '').join('');
    assert.ok(typeof txt === 'string');
  }
  assert.deepEqual(parseInline('\\*lit\\*'), [{ t: 'text', v: '*lit*' }]);
  assert.deepEqual(parseInline('a * b * c'), [{ t: 'text', v: 'a * b * c' }]);
});
