import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, t, setLang } from '../../src/panel/i18n.js';

test('i18n: every language has exactly the English keys, with the same {params}', () => {
  const en = new Set(KEYS.en);
  const params = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  assert.deepEqual(Object.keys(KEYS).sort(), ['en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']);
  for (const [lang, keys] of Object.entries(KEYS)) {
    const has = new Set(keys);
    assert.deepEqual(KEYS.en.filter((k) => !has.has(k)), [], `${lang} misses keys`);
    assert.deepEqual(keys.filter((k) => !en.has(k)), [], `${lang} has extra keys`);
    for (const k of KEYS.en) {
      setLang('en'); const a = t(k); setLang(lang); const b = t(k);
      if (Array.isArray(a)) assert.equal(b.length, a.length, `${lang}.${k} length`);
      else assert.equal(params(b), params(a), `${lang}.${k} params`);
    }
  }
  setLang('en');
});

test('i18n: the browser language picks the dictionary, unknown ones fall back to English', () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const as = (l) => { Object.defineProperty(globalThis, 'navigator', { value: { language: l }, configurable: true }); return setLang('auto'); };
  try {
    assert.equal(as('pt-BR'), 'pt'); assert.equal(as('zh-TW'), 'zh'); assert.equal(as('ja'), 'ja'); assert.equal(as('de-DE'), 'en');
    assert.equal(setLang('fr'), 'fr'); as('es-MX'); assert.equal(setLang('xx'), 'es');
  } finally { if (nav) Object.defineProperty(globalThis, 'navigator', nav); setLang('en'); }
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
  for (const lang of fs.readdirSync(new URL('../../_locales/', import.meta.url))) {
    const m = JSON.parse(fs.readFileSync(new URL(`../../_locales/${lang}/messages.json`, import.meta.url), 'utf8'));
    keys.push(Object.keys(m).sort().join());
    assert.ok(m.name.message.length <= 75, `${lang} name`);
    assert.ok(m.desc.message.length <= 132, `${lang} desc: ${m.desc.message.length}`);
  }
  assert.equal(keys.length, 7);
  assert.ok(keys.every((k) => k === keys[0]));
});
