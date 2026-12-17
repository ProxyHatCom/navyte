import test from 'node:test';
import assert from 'node:assert/strict';
import { md } from '../../src/panel/md.js';
import { stripImages, toMarkdown, toText, fileName, meta } from '../../src/panel/sessions.js';
import { setLang } from '../../src/panel/i18n.js';
import { parseEngines, DEFAULT_ENGINES } from '../../src/agent/research.js';

test('md renders pipe tables in a scroll box', () => {
  const h = md('Итог:\n\n| Сервис | Цена |\n|---|---:|\n| **A** | $5 |\n| B | $7 |\n\nГотово');
  assert.match(h, /<p>Итог:<\/p><div class="tbl"><table><thead><tr><th>Сервис<\/th><th>Цена<\/th><\/tr><\/thead>/);
  assert.match(h, /<tr><td><b>A<\/b><\/td><td>\$5<\/td><\/tr><tr><td>B<\/td><td>\$7<\/td><\/tr>/);
  assert.match(h, /<p>Готово<\/p>$/);
});

test('md escapes html and only links http(s)', () => {
  const h = md('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://a.test/?a=1&b="2")');
  assert.doesNotMatch(h, /<img|href="javascript/);
  assert.match(h, /&lt;img/);
  assert.match(h, /<a href="https:\/\/a\.test\/\?a=1&amp;b=&quot;2&quot;" target="_blank" rel="noopener">ok<\/a>/);
});

test('md: bullets, headings, bare links, a lone pipe line is not a table', () => {
  const h = md('## План\n- one\n- two https://example.com/x.\n| not | a table |');
  assert.match(h, /<div class="h">План<\/div>/);
  assert.match(h, /• one<br>• two <a href="https:\/\/example\.com\/x"/);
  assert.match(h, /\| not \| a table \|/);
  assert.doesNotMatch(h, /<table/);
});

test('stripImages replaces screenshots with a text placeholder', () => {
  const msgs = [
    { role: 'user', content: 'go' },
    { role: 'tool', tool_call_id: 'a', content: [{ type: 'text', text: 'shot' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } }] },
  ];
  const out = stripImages(msgs);
  assert.equal(out[0], msgs[0]);
  assert.equal(out[1].content, 'shot\n[screenshot not kept]');
  assert.equal(out[1].tool_call_id, 'a');
  assert.equal(JSON.stringify(out).includes('base64'), false);
});

const rec = {
  id: 'x1', title: 'Найди | лучший * VPN', created: Date.UTC(2026, 11, 17, 13, 5), updated: 0, mode: 'research', usd: 0.0012, runs: 2,
  messages: [{ role: 'user', content: 'x' }],
  log: [
    { k: 'user', text: 'Найди лучший VPN', at: 1 },
    { k: 'tool', name: 'search', label: 'поиск «vpn <b>»', ms: 1500 },
    { k: 'tool', name: 'read_urls', label: 'читаю 3 стр.', ms: 300, err: true },
    { k: 'steer', text: 'только бесплатные' },
    { k: 'result', text: '| A | B |\n|---|---|\n| 1 | 2 |', success: true, usd: 0.0008, ms: 12000, at: 2 },
  ],
};

test('session export to markdown and text (Russian UI)', () => {
  setLang('ru');
  const m = toMarkdown(rec);
  assert.match(m, /^# Найди \| лучший \* VPN\n/);
  assert.match(m, /Исследование · \$0\.0012 · задач: 2/);
  assert.match(m, /<details><summary>Шагов: 2<\/summary>/);
  assert.match(m, /- поиск «vpn \\<b\\>» — 1\.5s/);
  assert.match(m, /✗/);
  assert.match(m, /> \*\*Вы, по ходу:\*\* только бесплатные/);
  assert.match(m, /### Агент · ✓ готово · \$0\.0008 · 12s\n\n\| A \| B \|/);
  const t = toText(rec);
  assert.match(t, /\[Шагов: 2\]\n  поиск «vpn <b>» — 1\.5s/);
  assert.match(t, /\[Агент · готово · \$0\.0008 · 12s\]/);
  assert.doesNotMatch(t, /<details>/);
  assert.match(fileName(rec, 'md'), /^navyte-2026-12-17-\d{4}-Найди-лучший-VPN\.md$/);
  assert.deepEqual(Object.keys(meta(rec)).includes('messages'), false);
  setLang('en');
  assert.match(toText(rec), /\[Agent · done · \$0\.0008 · 12s\]/);
});

test('parseEngines: name + %s url per line, # disables', () => {
  assert.equal(parseEngines('').length, 4);
  assert.equal(parseEngines(DEFAULT_ENGINES)[3].name, 'Яндекс');
  assert.deepEqual(parseEngines('My Search http://localhost:8080/s?q=%s\n# Off https://x.test/?q=%s\nbroken line\nNo https://x.test/'), [
    { name: 'My Search', url: 'http://localhost:8080/s?q=%s' },
  ]);
});

test('md: a link inside a link cannot inject attributes', () => {
  const h = md('[click](https://evil.com/(https://x/style=position:fixed;inset:0)');
  assert.equal((h.match(/<a /g) || []).length, (h.match(/<\/a>/g) || []).length);
  for (const m of h.matchAll(/<a ([^>]*)>/g)) assert.match(m[1], /^href="[^"]*" target="_blank" rel="noopener"$/);
});
