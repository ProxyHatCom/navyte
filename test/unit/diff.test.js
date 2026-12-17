import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDiff, renderFull } from '../../src/agent/diff.js';

const base = (lines, extra = {}) => ({ url: 'https://a.test/', title: 'A', vw: 1000, vh: 800, scrollY: 0, scrollH: 2400, above: 0, below: 5, truncated: 0, dialog: false, lines, ...extra });
const L = (id, t) => ({ id, t: id ? `[${id}]${t}` : t });
const many = Array.from({ length: 30 }, (_, i) => L(i + 1, `button "b${i}"`));

test('first state and url change send a full state', () => {
  assert.equal(renderDiff(null, base(many)).full, true);
  assert.equal(renderDiff(base(many), base(many, { url: 'https://a.test/x' })).full, true);
  assert.match(renderFull(base(many)), /5 elements below/);
});

test('no change', () => {
  assert.deepEqual(renderDiff(base(many), base(many)), { text: 'PAGE: no visible change.', full: false });
});

test('small change is a diff with + and - lines', () => {
  const next = many.slice(0, 29).concat([L(31, 'input:text value="hi"')]);
  next[2] = L(3, 'button "changed"');
  const r = renderDiff(base(many), base(next));
  assert.equal(r.full, false);
  assert.match(r.text, /^PAGE CHANGES/);
  assert.match(r.text, /\+ \[31\]input:text value="hi"/);
  assert.match(r.text, /\+ \[3\]button "changed"/);
  assert.match(r.text, /- \[30\]/);
  assert.doesNotMatch(r.text, /- .*\[3\]/); // changed id is not reported as removed
});

test('big change falls back to a full state', () => {
  const next = many.map((l) => ({ ...l, t: l.t + ' x' }));
  assert.equal(renderDiff(base(many), base(next)).full, true);
});

test('scroll is reported in the header part', () => {
  const r = renderDiff(base(many), base(many, { scrollY: 800, above: 3, below: 2 }));
  assert.match(r.text, /scroll 50% of 3 screens/);
  assert.match(r.text, /3 elements above/);
});
