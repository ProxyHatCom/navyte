// Skills: saved instructions the agent loads when they fit, as in pi — the task lists only names
// and one-line descriptions; a body comes in when the model asks for it (skill tool), when the user
// forces it (/name in the message), or when the current site is one the skill is for.
// A skill: {id, name, description, sites: [host], body, enabled, builtin?, filter?}
import { hostMatches, parseSites } from './guard.js';

const HUMAN_TYPE = `Write the text the way a real person types it on a keyboard, in the language of the conversation or the site. Nobody should be able to tell it was written by AI.

Punctuation: only . , - + ! ? ( ) and the apostrophe inside words (don't). Never use long dashes (— –), colons, semicolons, quotation marks of any kind, the ellipsis character, bullets or emoji unless the user asks for them. For a pause use a comma, a period or a plain hyphen with spaces around it.
Format: plain text. No headings, bold, lists or tables unless the place clearly expects them. Short paragraphs; a one-line reply is fine.

Voice:
- Say it the simple way: everyday words, contractions, the register of the people around (a forum thread, a chat, a review).
- Vary sentence length. Some very short. Start some with And, But, So (or the equivalent in the language).
- Be specific: a concrete detail, number or personal angle beats a general statement.
- No intro and no wrap-up: don't restate the question, don't sum up at the end, don't offer more help.
- Don't hedge everything and don't sound balanced on purpose. Have an opinion when asked.
- No symmetric patterns: "not only X but also Y", lists of exactly three, "it's not X, it's Y".
- A little informality is fine (a lowercase start in a chat, a skipped comma). Never typos in names, numbers or links.

Words that give AI away — don't use them or their equivalents in any language:
EN: delve, dive into, tapestry, testament, realm, landscape, navigate (figuratively), leverage, utilize, seamless, robust, crucial, pivotal, vibrant, foster, elevate, embark, intricate, multifaceted, moreover, furthermore, additionally, notably, ultimately, it's worth noting, it's important to note, in today's world, when it comes to, at the end of the day, game changer, I hope this helps, feel free to, great question, certainly, absolutely.
RU: стоит отметить, важно отметить, следует подчеркнуть, в современном мире, в наше время, играет ключевую роль, является (where есть / это fits), данный, осуществлять, представляет собой, таким образом, кроме того, более того, в заключение, подводя итог, давайте разберёмся, надеюсь, это поможет, отличный вопрос, безусловно, несомненно, широкий спектр, уникальный, комплексный.

Before typing, reread the text once and rewrite any sentence that sounds like a press release or a textbook. Put the text into fields with act type (not run_js): the extension then also replaces long dashes, quotes, colons and semicolons in it.`;

const SKILL_CREATOR = `Turn what the user wants remembered into a skill and save it with save_skill.
1. Collect the source: the page the user is on (read_page; open the rules / FAQ / guidelines pages if that is what they mean), an attached file, or what the user said. Their words decide what matters.
2. Write the body for yourself, as instructions you will follow later on that site or task: short imperative bullets under a few headings, only what changes behaviour — rules, limits, formats, what gets a post removed or an account banned, how to do the recurring task, useful URLs. Drop greetings, history, legal boilerplate and the obvious. Keep exact values (limits, deadlines, sizes, required tags). Usually 150–600 words; never paste the whole page.
3. name: short kebab-case (forum-x-rules). description: one line saying when to use it. sites: the host(s) where it applies (forum.x.com), or none for a general skill.
4. Call save_skill; the user sees it and confirms. Then say in one line what was saved and when it will be used. Saving under an existing name replaces that skill (also confirmed).`;

export const BUILTIN = [
  { id: 'human-type', name: 'human-type', builtin: true, filter: 'human', sites: [], body: HUMAN_TYPE,
    description: 'Write text that reads as typed by a person, not AI (posts, comments, messages, reviews), in any language.' },
  { id: 'skill-creator', name: 'skill-creator', builtin: true, sites: [], body: SKILL_CREATOR,
    description: 'Create a new skill from a page, a file or the user\'s words (e.g. remember a forum\'s rules for that site) and save it.' },
];

export const LIMITS = { name: 40, description: 200, body: 12000, listed: 40, inline: 6000, inlineTotal: 12000 };
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}-]*$/u;

// the user's skills + built-ins (each can be switched off: settings.skillsOff = [id])
export function allSkills(user = [], off = []) {
  const builtins = BUILTIN.map((s) => ({ ...s, enabled: !off.includes(s.id) }));
  return [...builtins, ...user.filter((s) => s && !BUILTIN.some((b) => b.name === s.name)).map((s) => ({ ...s, enabled: s.enabled !== false }))];
}
export const findSkill = (skills, name) => skills.find((s) => s.name === String(name || '').trim().replace(/^\//, '').toLowerCase());
export const forSite = (skills, host) => skills.filter((s) => s.enabled && host && (s.sites || []).some((p) => hostMatches(host, p)));

// what save_skill / the editor accept → a clean skill (throws with a reason the model can act on)
export function normalizeSkill({ name, description, sites, body } = {}) {
  const n = String(name || '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^\/+/, '');
  if (!n || n.length > LIMITS.name || !NAME.test(n)) throw new Error(`name must be short kebab-case (letters, digits, hyphens; up to ${LIMITS.name})`);
  if (BUILTIN.some((b) => b.name === n)) throw new Error(`"${n}" is a built-in skill; choose another name`);
  const d = String(description || '').replace(/\s+/g, ' ').trim();
  if (!d) throw new Error('description is required: one line saying when to use the skill');
  const b = String(body || '').trim();
  if (!b) throw new Error('body is required');
  if (b.length > LIMITS.body) throw new Error(`body is too long (${b.length} characters; keep it under ${LIMITS.body} — only what changes behaviour)`);
  const s = parseSites(Array.isArray(sites) ? sites.join('\n') : sites || '').map((h) => h.replace(/:\d+$/, '')).filter(Boolean);
  return { name: n, description: d.slice(0, LIMITS.description), sites: [...new Set(s)], body: b };
}

// "/name rest" at the start of a message forces that skill
export function parseSlash(text, skills) {
  const m = String(text || '').match(/^\/([\p{L}\p{N}-]+)(?:\s+|$)([\s\S]*)$/u);
  const s = m && findSkill(skills, m[1]);
  return s && s.enabled ? { skill: s, rest: m[2].trim() } : null;
}

// the task's SKILLS part: the list, plus bodies of forced and site skills (capped)
export function skillsBlock(skills, { host = '', forced = [] } = {}) {
  const on = skills.filter((s) => s.enabled);
  if (!on.length) return { text: '', loaded: [] };
  const lines = ['SKILLS (saved instructions; load one with skill when it fits the task or the site, then follow it):'];
  for (const s of on.slice(0, LIMITS.listed)) lines.push(`- ${s.name}${s.sites?.length ? ` [${s.sites.join(', ')}]` : ''}: ${s.description}`);
  const loaded = [];
  let budget = LIMITS.inlineTotal;
  const skipped = [];
  const inline = (s, why) => {
    if (loaded.includes(s)) return;
    if (budget <= 0) { skipped.push(s); return; }
    const body = s.body.length > Math.min(LIMITS.inline, budget) ? s.body.slice(0, Math.min(LIMITS.inline, budget)) + '\n…(cut; skill loads it whole)' : s.body;
    lines.push('', `SKILL ${s.name} (${why}):`, body);
    budget -= body.length;
    loaded.push(s);
  };
  for (const s of forced) inline(s, 'the user asked for it — follow it');
  for (const s of forSite(on, host)) inline(s, `for ${host} — follow it here`);
  if (skipped.length) lines.push('', `Also for this task or ${host || 'this site'}, not shown to save space — load with skill: ${skipped.map((s) => s.name).join(', ')}.`);
  return { text: lines.join('\n'), loaded };
}

// human-type, enforced on what the agent types: long dashes, quotes, colons, semicolons, ellipsis and
// bullets become plain punctuation. Links, e-mails, `code` and times (10:30) stay as they are.
export function humanize(text) {
  const keep = [];
  let s = String(text ?? '').replace(/https?:\/\/\S+|[\w.+-]+@[\w-]+\.[\w.-]+|`[^`]*`/g, (m) => { keep.push(m); return `\u0000${keep.length - 1}\u0000`; });
  s = s
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2') // ranges: 10–20
    .replace(/[ \t]*[—―–][ \t]*/g, ' - ')
    .replace(/^ - /gm, '- ')
    .replace(/…/g, '...')
    .replace(/[“”„‟«»‹›"]/g, '')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/;/g, ',')
    .replace(/([^\d\s:])[ \t]*:(?=\s|$)/gu, '$1 -')
    .replace(/^[ \t]*[•·▪●◦][ \t]*/gm, '- ')
    .replace(/[ \t]{2,}/g, ' ');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
}
