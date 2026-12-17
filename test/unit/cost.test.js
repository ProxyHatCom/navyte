import test from 'node:test';
import assert from 'node:assert/strict';
import { isPeak, costOf, addCost, fmtUsd, fmtTok, DEEPSEEK_PRICES } from '../../src/agent/cost.js';
const FLASH = DEEPSEEK_PRICES['deepseek-flash'];

test('isPeak: weekday windows in UTC', () => {
  assert.equal(isPeak(new Date('2026-12-17T02:30:00Z')), true); // Thu 02:30
  assert.equal(isPeak(new Date('2026-12-17T05:30:00Z')), false);
  assert.equal(isPeak(new Date('2026-12-17T09:59:00Z')), true);
  assert.equal(isPeak(new Date('2026-12-17T10:00:00Z')), false);
  assert.equal(isPeak(new Date('2026-12-19T02:30:00Z')), false); // Saturday
});

test('costOf: cache hit/miss/out at peak and off-peak', () => {
  const usage = { prompt_tokens: 11000, prompt_cache_hit_tokens: 10000, prompt_cache_miss_tokens: 1000, completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 200 } };
  const peak = costOf(usage, FLASH, { date: new Date('2026-12-17T02:00:00Z') });
  // 10000*0.006 + 1000*0.30 + 500*1.20 = 60 + 300 + 600 = 960 per 1e6
  assert.ok(Math.abs(peak.usd - 0.00096) < 1e-12);
  assert.equal(peak.reasoning, 200);
  assert.ok(Math.abs(peak.cacheRate - 10000 / 11000) < 1e-9);
  const off = costOf(usage, FLASH, { date: new Date('2026-12-17T12:00:00Z') });
  assert.ok(Math.abs(off.usd - 0.00048) < 1e-12);
  assert.equal(off.peak, false);
});

test('costOf: falls back to cached_tokens; unknown price is flagged', () => {
  const c = costOf({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens: 0 }, null, { date: new Date('2026-12-17T02:00:00Z') });
  assert.equal(c.unknown, true);
  assert.equal(c.hit, 40);
  assert.equal(c.miss, 60);
  assert.equal(costOf(null, null).usd, 0);
});

test('addCost and formatting', () => {
  let t = addCost(null, { usd: 0.001, hit: 1, miss: 2, out: 3, reasoning: 1 });
  t = addCost(t, { usd: 0.002, hit: 1, miss: 2, out: 3, reasoning: 1 });
  assert.equal(t.calls, 2);
  assert.equal(t.out, 6);
  assert.equal(fmtUsd(0), '$0');
  assert.equal(fmtUsd(0.00001), '<$0.0001');
  assert.equal(fmtUsd(0.00346), '$0.0035');
  assert.equal(fmtUsd(0.5), '$0.500');
  assert.equal(fmtTok(950), '950');
  assert.equal(fmtTok(1500), '1.5k');
  assert.equal(fmtTok(2500000), '2.50M');
});
