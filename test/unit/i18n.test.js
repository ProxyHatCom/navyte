import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, t, setLang } from '../../src/panel/i18n.js';

test('i18n: every English key has a Russian translation and vice versa', () => {
  const ru = new Set(KEYS.ru);
  assert.deepEqual(KEYS.en.filter((k) => !ru.has(k)), []);
  const en = new Set(KEYS.en);
  assert.deepEqual(KEYS.ru.filter((k) => !en.has(k)), []);
});

test('i18n: params and fallbacks', () => {
  setLang('ru');
  assert.equal(t('stepLimit', { n: 5 }).includes('5'), true);
  assert.ok(Array.isArray(t('examples_fast')));
  setLang('en');
  assert.equal(t('allowSite', { host: 'a.com' }), 'Always on a.com');
  assert.equal(t('no_such_key'), 'no_such_key');
});

test('i18n: _locales fit the Chrome Web Store limits (name ≤ 75, description ≤ 132)', async () => {
  const fs = await import('node:fs');
  const keys = [];
  for (const lang of ['en', 'ru']) {
    const m = JSON.parse(fs.readFileSync(new URL(`../../_locales/${lang}/messages.json`, import.meta.url), 'utf8'));
    keys.push(Object.keys(m).sort().join());
    assert.ok(m.name.message.length <= 75, `${lang} name`);
    assert.ok(m.desc.message.length <= 132, `${lang} desc: ${m.desc.message.length}`);
  }
  assert.equal(keys[0], keys[1]);
});
