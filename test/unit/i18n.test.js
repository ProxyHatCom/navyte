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
