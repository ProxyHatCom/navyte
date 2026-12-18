import test from 'node:test';
import assert from 'node:assert/strict';
import { allSkills, findSkill, forSite, normalizeSkill, parseSlash, skillsBlock, humanize, BUILTIN, LIMITS } from '../../src/agent/skills.js';

const forum = { id: 's1', name: 'forum-rules', description: 'Rules for posting on forum.example.com', sites: ['forum.example.com'], body: '- No links in the first post\n- Max 2 images' };

test('skills: built-ins can be switched off; user skills keep their state; a user skill cannot shadow a built-in', () => {
  const all = allSkills([forum, { ...forum, id: 's2', name: 'human-type' }, { ...forum, id: 's3', name: 'off-one', enabled: false }], ['skill-creator']);
  assert.deepEqual(all.map((s) => [s.name, s.enabled]), [['human-type', true], ['skill-creator', false], ['forum-rules', true], ['off-one', false]]);
  assert.equal(findSkill(all, '/Forum-Rules').id, 's1');
  assert.deepEqual(forSite(all, 'sub.forum.example.com').map((s) => s.name), ['forum-rules']);
  assert.deepEqual(forSite(all, 'example.com'), []);
});

test('skills: normalize names, sites and limits; built-in names are taken', () => {
  const s = normalizeSkill({ name: ' Форум Правила ', description: ' When  posting\non the forum ', sites: ['https://www.forum.example.com/rules', 'forum.example.com'], body: ' rules ' });
  assert.deepEqual(s, { name: 'форум-правила', description: 'When posting on the forum', sites: ['forum.example.com'], body: 'rules' });
  assert.deepEqual(normalizeSkill({ name: 'a', description: 'd', sites: 'x.com, y.org', body: 'b' }).sites, ['x.com', 'y.org']);
  assert.throws(() => normalizeSkill({ name: 'bad name!', description: 'd', body: 'b' }), /kebab-case/);
  assert.throws(() => normalizeSkill({ name: 'human-type', description: 'd', body: 'b' }), /built-in/);
  assert.throws(() => normalizeSkill({ name: 'x', description: '', body: 'b' }), /description is required/);
  assert.throws(() => normalizeSkill({ name: 'x', description: 'd', body: 'y'.repeat(LIMITS.body + 1) }), /too long/);
});

test('skills: /name forces a skill; unknown or disabled names are plain text', () => {
  const all = allSkills([forum, { ...forum, id: 's3', name: 'off-one', enabled: false }]);
  assert.deepEqual(parseSlash('/human-type напиши отзыв', all).rest, 'напиши отзыв');
  assert.equal(parseSlash('/human-type', all).skill.name, 'human-type');
  assert.equal(parseSlash('/nope hi', all), null);
  assert.equal(parseSlash('/off-one hi', all), null);
  assert.equal(parseSlash('see /human-type', all), null);
});

test('skills: the task lists names + descriptions; forced and site skills come in full', () => {
  const all = allSkills([forum]);
  const plain = skillsBlock(all, { host: 'other.com' });
  assert.match(plain.text, /^SKILLS \(saved instructions; load one with skill/);
  assert.match(plain.text, /- forum-rules \[forum\.example\.com\]: Rules for posting/);
  assert.ok(!plain.text.includes('No links in the first post'));
  assert.equal(plain.loaded.length, 0);
  const site = skillsBlock(all, { host: 'forum.example.com', forced: [all[0]] });
  assert.match(site.text, /SKILL human-type \(the user asked for it — follow it\):\nWrite the text the way a real person types/);
  assert.match(site.text, /SKILL forum-rules \(for forum\.example\.com — follow it here\):\n- No links in the first post/);
  assert.deepEqual(site.loaded.map((s) => s.name), ['human-type', 'forum-rules']);
  assert.equal(skillsBlock(allSkills([], BUILTIN.map((b) => b.id))).text, '');
});

test('humanize: plain punctuation in typed prose; links, e-mails, code and times untouched', () => {
  assert.equal(humanize('Итак — главное: цена; доставка… «быстро» — 2–3 дня'), 'Итак - главное - цена, доставка... быстро - 2-3 дня');
  assert.equal(humanize('Note: it’s “great” at 10:30 — see https://x.com/a:b?q=1;2 or mail me@x.com'), 'Note - it\'s great at 10:30 - see https://x.com/a:b?q=1;2 or mail me@x.com');
  assert.equal(humanize('— Привет!\n• one\n• two'), '- Привет!\n- one\n- two');
  assert.equal(humanize('run `a:b; c` now'), 'run `a:b; c` now');
});

test('skills: site skills that do not fit are named so the model can load them', () => {
  const big = (n) => ({ id: n, name: n, description: 'd', sites: ['x.com'], body: 'b'.repeat(7000) });
  const r = skillsBlock(allSkills([big('one'), big('two'), big('three')]), { host: 'x.com' });
  assert.deepEqual(r.loaded.map((s) => s.name), ['one', 'two']);
  assert.match(r.text, /not shown to save space — load with skill: three\.$/);
});
