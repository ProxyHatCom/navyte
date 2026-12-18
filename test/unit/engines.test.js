import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES, DEFAULT_ENGINE_IDS, pickEngines, enginesFromText, allEngines, isEngineUrl, DEFAULT_ENGINES } from '../../src/agent/research.js';

test('engines: catalog ids are unique, every url has %s, codes are distinct', () => {
  assert.equal(new Set(ENGINES.map((e) => e.id)).size, ENGINES.length);
  assert.equal(new Set(ENGINES.map((e) => e.code)).size, ENGINES.length);
  for (const e of ENGINES) assert.ok(isEngineUrl(e.url), e.id);
  assert.deepEqual(pickEngines([]).map((e) => e.id), DEFAULT_ENGINE_IDS);
});

test('engines: the old default text maps to the same four engines', () => {
  const r = enginesFromText(DEFAULT_ENGINES);
  assert.deepEqual(r.engineIds, ['google', 'bing', 'duckduckgo', 'yandex']);
  assert.deepEqual(r.customEngines, []);
});

test('engines: unknown lines of the old text become the user\'s own engines, # lines stay off', () => {
  const r = enginesFromText('Bing https://www.bing.com/search?q=%s\nIntra https://search.corp.test/?q=%s\n# Off https://off.test/?q=%s');
  assert.deepEqual(r.engineIds, ['bing', 'c1']);
  assert.deepEqual(r.customEngines, [{ id: 'c1', name: 'Intra', url: 'https://search.corp.test/?q=%s' }]);
  assert.deepEqual(pickEngines(r.engineIds, r.customEngines).map((e) => e.name), ['Bing', 'Intra']);
});

test('engines: broken custom entries are ignored', () => {
  const all = allEngines([{ id: 'c1', name: 'No query', url: 'https://x.test/' }, { id: 'c2', name: 'Bad', url: 'javascript:%s' }, { id: 'c3', name: 'Ok', url: 'http://ok.test/?s=%s' }]);
  assert.deepEqual(all.filter((e) => e.custom).map((e) => e.id), ['c3']);
});
