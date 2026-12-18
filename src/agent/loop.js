// The agent loop: model ↔ tools, cost accounting, context economy.
import { complete } from './llm.js';
import { costOf, addCost, fmtUsd } from './cost.js';
import { siteRule, hostOf, actionRisk, maskCards, redactSecrets } from './guard.js';
import { renderDiff, renderFull } from './diff.js';
import { SYSTEM_PROMPT, TOOLS, taskMessage, COMPACT_PROMPT } from './prompt.js';
import { Browser, StopError } from './browser.js';
import { searchAll, readUrls, pickEngines } from './research.js';
import { filesBlock, readFile, size as fileSize } from './attach.js';
import { skillsBlock, findSkill, forSite, normalizeSkill, humanize } from './skills.js';

const b64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const MAX_RESULT = 4000;
const KEEP_IMAGES = 2; // screenshots kept in history; older ones are dropped in batches
const PRUNE_AT = 5;
// add https:// unless the URL already has a real scheme ("localhost:3000" is host:port, not a scheme)
const withScheme = (u) => (/^([a-z][a-z0-9+.-]*:\/\/|(about|data|blob|mailto):)/i.test(u) ? u
  : (/^(localhost|127\.|\[::1\]|\d+\.\d+\.\d+\.\d+)(:|\/|$)/i.test(u) ? 'http://' : 'https://') + u);

function truncate(s, n = MAX_RESULT) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n) + `… [truncated, ${s.length} chars total]` : s;
}

function describeAction(a) {
  const t = a.action;
  if (t === 'type') return `type [${a.id}] ${JSON.stringify(String(a.text ?? '').slice(0, 40))}${a.enter ? ' ⏎' : ''}`;
  if (t === 'key') return `key ${a.key}`;
  if (t === 'navigate') return `navigate ${a.url}`;
  if (t === 'scroll') return `scroll ${a.direction || 'down'}${a.id ? ' [' + a.id + ']' : ''}`;
  if (t === 'wait') return a.text ? `wait for ${JSON.stringify(a.text)}` : `wait ${a.ms}ms`;
  if (t === 'select') return `select [${a.id}] ${JSON.stringify(a.value)}`;
  if (a.id != null) return `${t} [${a.id}]`;
  if (a.x != null) return `${t} (${Math.round(a.x)},${Math.round(a.y)})`;
  return t;
}

// English fallbacks; the panel passes its translator
const EN = {
  stopped: 'Stopped', debugCanceled: 'Debugging was canceled by the user', reading: 'Reading the page…',
  stepLimit: 'Step limit reached ({n}). You can continue with a new message in this session.',
  emptyReply: '(empty reply)', error: 'Error: {msg}', compacting: 'Compacting history…',
  searching: 'Searching {engines}…', readingUrls: 'Reading {n} pages…', budgetStop: 'Stopped: the task budget of {usd} was reached.',
  dialogLeave: 'Leave this page? Changes you made may not be saved.',
};
const enT = (k, p = {}) => String(EN[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => p[x] ?? '');

export class Agent {
  constructor({ settings, emit, t, files }) {
    this.settings = settings;
    this.files = files || null; // attachments: {get(id)} → stored file record (IndexedDB in the panel)
    this.skills = []; // set by the panel before each run (built-ins + the user's)
    this.skillNoted = new Set();
    this.skillHost = '';
    this.humanType = false;
    this.emit = emit || (() => {});
    this.t = t || enT;
    this.allowed = new Set(); // "allow for this task" answers
    this.pendingConfirm = null;
    this.browser = new Browser();
    this.browser.isStopped = () => this.stopped;
    this.browser.onDetach = (reason) => {
      if (this.running && reason === 'canceled_by_user') this.stop(this.t('debugCanceled'));
    };
    this.browser.onDialog = (p, answer, tabId) => this.handleDialog(p, answer, tabId);
    this.browser.onDialogClosed = (p, tabId) => this.dialogClosed(p, tabId);
    this.dialogs = new Map(); // tabId → the page dialog open there
    this.dialogNotes = [];
    this.messages = [];
    this.lastState = null;
    this.shotScale = 1;
    this.total = null; // session cost
    this.steps = 0;
    this.running = false;
    this.inbox = [];
    this.pendingAsk = null;
    this.plan = null;
  }

  reset() {
    this.messages = [];
    this.lastState = null;
    this.total = null;
    this.steps = 0;
    this.plan = null;
    this.inbox = [];
    this.noCompactUntil = 0;
  }

  get human() { return this.settings.mode === 'human'; }
  // follow the agent: tabs it opens or switches to become the user's active tab
  get follow() { return this.settings.followTab !== false; }
  get speed() { return Number(this.settings.humanSpeed) || 1; }

  say(msg) { this.inbox.push(msg); }

  answer(text) {
    if (this.pendingAsk) { const r = this.pendingAsk; this.pendingAsk = null; r(text); }
  }

  stop(reason) {
    if (!this.running) return;
    this.stopReason = reason || this.t('stopped');
    this.stopped = true;
    this.abort?.abort();
    this.browser.terminateScripts();
    this.answer(null);
    this.resolveConfirm(null);
  }

  // ---- safety ----------------------------------------------------------------
  get llm() { return this.settings.llm || {}; }
  get tools() { return this.llm.vision === false ? TOOLS.filter((t) => t.function.name !== 'screenshot') : TOOLS; }
  resolveConfirm(ans) { const p = this.pendingConfirm; if (p) { this.pendingConfirm = null; this.confirmFor = null; p(ans); } }

  // ask the user before a risky step; true = go ahead. `about` tags the card (a page dialog)
  async confirm(kind, host, label, about = null, detail = null) {
    const s = this.settings;
    const key = kind + '|' + host;
    if (kind !== 'budget' && kind !== 'skill') {
      if (s.safety === 'auto') return true;
      if (host && (s.trustedSites || []).includes(host)) return true;
      if (this.allowed.has(key)) return true;
    }
    this.emit('confirm', { kind, host, label, ...(detail ? { detail } : {}) });
    const ans = await new Promise((r) => { this.pendingConfirm = r; this.confirmFor = about; });
    this.checkStop();
    if (ans === 'task') this.allowed.add(key);
    if (ans === 'site' && host) this.emit('trustSite', { host });
    return !!ans && ans !== 'deny' && ans !== 'gone';
  }

  // A page dialog: an alert is accepted; confirm/prompt/"leave page?" ask the user (in Balanced
  // and Strict), because "OK" there often deletes, sends or drops unsaved work. The model is told.
  // Chrome shows its own dialog too: if the user answers there, that answer is what the page got.
  async handleDialog(p, answer, tabId) {
    let msg = maskCards(String(p.message || '').replace(/\s+/g, ' ').trim()).slice(0, 200);
    if (p.type === 'beforeunload' && !msg) msg = this.t('dialogLeave');
    const dlg = { result: null }; // set by dialogClosed
    const closed = new Promise((r) => { dlg.onClose = r; });
    this.dialogs.set(tabId, dlg);
    let accept = true;
    if (p.type !== 'alert') {
      if (!this.running || this.stopped || this.pendingConfirm) accept = false;
      else accept = await this.confirm('dialog', hostOf(p.url || ''), msg, dlg).catch(() => false);
    }
    const sent = dlg.result == null && await answer(accept, p.type === 'prompt' && accept ? p.defaultPrompt || '' : undefined);
    // our answer came too late: the close event carries what the page got (wait a little for it)
    if (!sent && dlg.result == null) await Promise.race([closed, sleep(500)]);
    if (this.dialogs.get(tabId) === dlg) this.dialogs.delete(tabId);
    const ok = sent ? accept : dlg.result; // null: closed, answer unknown
    const what = ok == null ? 'it was closed' : ok ? 'OK was pressed' : 'it was dismissed (Cancel)';
    this.dialogNotes.push(`The page showed a ${p.type} dialog${msg ? ` "${msg}"` : ''}: ${what}${p.type !== 'alert' && ok === false && this.running ? ' — the user declined; do not retry' : ''}.`);
  }

  dialogClosed(p, tabId) {
    const dlg = this.dialogs.get(tabId);
    if (!dlg) return;
    this.dialogs.delete(tabId);
    dlg.result = !!p.result;
    dlg.onClose();
    // answered in Chrome's own dialog while our card waited: the card goes away
    if (this.pendingConfirm && this.confirmFor === dlg) {
      this.emit('confirmGone', { ok: dlg.result });
      this.resolveConfirm('gone');
    }
  }

  // site lists: 'blocked' = never read or act; 'readonly' = may read, not act
  siteError(url, acting) {
    const r = siteRule(this.settings, url);
    if (r === 'blocked') return `ERROR: ${hostOf(url)} is on the user's blocked list — do not open, read or act on it. Tell the user if the task needs it.`;
    if (r === 'readonly' && acting) return `ERROR: the user allows acting only on their listed sites; ${hostOf(url)} is read-only. Do not try other ways to act on it.`;
    return '';
  }

  // opening another site: never a blocked one; in Strict mode the user confirms each new site
  async guardDestination(url, fromHost) {
    const err = this.siteError(url, false);
    if (err) throw new Error(err.replace(/^ERROR: /, ''));
    const to = hostOf(url);
    if (this.settings.safety === 'strict' && to && to !== fromHost && !(await this.confirm('domain', to, url))) throw new Error('the user declined opening ' + to + ' — do not retry; ask_user or choose another way');
  }

  async guardAction(a, url) {
    const host = hostOf(url);
    if (a.action === 'navigate') return this.guardDestination(withScheme(String(a.url || '')), host);
    if (!['click', 'dblclick', 'key', 'type'].includes(a.action)) return;
    let el = null;
    // the element that will get the input: typing without an id goes to the focused field
    if (a.action === 'key' || (a.action === 'type' && a.id == null)) el = await this.browser.page('inspectFocus').catch(() => null);
    else if (a.id != null) el = await this.browser.page('inspect', a.id).catch(() => null);
    else if (a.x != null) el = await this.browser.page('inspectAt', a.x / this.shotScale, a.y / this.shotScale).catch(() => null);
    if ((a.action === 'click' || a.action === 'dblclick') && /^https?:/i.test(el?.href || '')) await this.guardDestination(el.href, host);
    const risk = actionRisk(a, el, { strict: this.settings.safety === 'strict' });
    if (risk && !(await this.confirm(risk.kind, host, risk.label))) {
      throw new Error(`the user declined this step (${risk.label}) — do not retry it or do it another way (also not with run_js); ask_user or continue without it`);
    }
  }

  // before every model request of a run: past the limit, ask before spending more.
  // Counts this run's priced calls only (calls with an unknown price add $0).
  async checkBudget() {
    const max = Number(this.settings.maxUsd) || 0;
    const spent = this.runCost?.usd || 0;
    if (!max || spent < max * (this.budgetX || 1)) return;
    if (await this.confirm('budget', '', fmtUsd(spent))) { this.budgetX = (this.budgetX || 1) + 1; return; }
    this.stop(this.t('budgetStop', { usd: fmtUsd(max * (this.budgetX || 1)) }));
    this.checkStop();
  }

  checkStop() { if (this.stopped) throw new StopError(this.stopReason); }

  // arriving on a site that has skills: tell the model once per skill and run
  siteSkillNote(url) {
    const host = hostOf(url);
    if (!host || host === this.skillHost) return '';
    this.skillHost = host;
    const fresh = forSite(this.skills, host).filter((s) => !this.skillNoted.has(s.name));
    fresh.forEach((s) => this.skillNoted.add(s.name));
    return fresh.length ? `NOTE: ${host} has skill(s): ${fresh.map((s) => `${s.name} — ${s.description}`).join('; ')}. Load with skill before acting here.\n` : '';
  }

  // ---- observation ---------------------------------------------------------
  async observe({ full = false, forceFull = false } = {}) {
    const tab = await this.browser.tab();
    if (siteRule(this.settings, tab.url) === 'blocked') {
      this.lastState = null;
      return `PAGE STATE: ${hostOf(tab.url)} — blocked by the user: the agent may not read or act on this site.`;
    }
    await this.browser.setActive(true, this.human);
    const s = await this.browser.snapshot({ full, maxLines: full ? 1500 : 400 });
    let out;
    if (forceFull || full) out = { text: 'PAGE STATE:\n' + renderFull(s), full: true };
    else out = renderDiff(this.lastState, s);
    this.lastState = s;
    const text = this.siteSkillNote(tab.url) + out.text;
    // after a script has run: a secret it put into the page (title, text) stays cut out
    return this.secretsSeen?.size ? redactSecrets(text, [...this.secretsSeen]) : text;
  }

  // ---- run -------------------------------------------------------------------
  async run(task, tabId, { files = [], forced = [] } = {}) {
    if (this.running) throw new Error('already running');
    this.running = true;
    this.stopped = false;
    this.stopReason = '';
    this.inbox = [];
    this.abort = new AbortController();
    this.allowed = new Set();
    this.budgetX = 1;
    this.runCost = null;
    this.dialogNotes = [];
    const runStart = Date.now();
    const runCostStart = this.total ? this.total.usd : 0;
    let result = null;
    let success = false;
    let report = null, next = null; // done's optional document and follow-up suggestions
    try {
      await this.browser.setTab(tabId);
      this.emit('status', { text: this.t('reading') });
      const first = this.messages.length === 0;
      this.lastState = null; // new task always starts from a full state
      const host = hostOf((await this.browser.tab().catch(() => null))?.url || '');
      const sk = skillsBlock(this.skills, { host, forced });
      this.skillHost = host;
      this.skillNoted = new Set([...sk.loaded, ...forSite(this.skills, host)].map((s) => s.name)); // the block names site skills it could not inline
      this.humanType = sk.loaded.some((s) => s.filter === 'human');
      const stateText = await this.observe({ forceFull: true }).catch((e) => `PAGE STATE: unavailable (${e.message})`);
      if (first) this.messages.push({ role: 'system', content: SYSTEM_PROMPT });
      const att = filesBlock(files, { vision: this.llm.vision !== false, detail: this.settings.visionDetail || 'low' });
      const text = taskMessage({ task, mode: this.settings.mode, stateText, first, extra: [sk.text, att.text].filter(Boolean).join('\n\n') });
      this.messages.push({ role: 'user', content: att.images.length ? [{ type: 'text', text }, ...att.images] : text });
      this.task = task;

      const maxSteps = Number(this.settings.maxSteps) || 150;
      for (let step = 1; step <= maxSteps; step++) {
        this.checkStop();
        if (step > 1) await this.checkBudget();
        const resp = await this.callModel();
        const msg = resp.message;
        this.messages.push(msg);
        const calls = msg.tool_calls || [];
        if (!calls.length) {
          if (resp.finish === 'length') {
            this.messages.push({ role: 'user', content: 'Your reply was cut off. Continue using tools; keep replies short.' });
            continue;
          }
          // a steering message arrived while the model was answering: handle it first
          if (this.inbox.length) {
            this.messages.push({ role: 'user', content: `USER MESSAGE (sent during the run — follow it): ${this.inbox.splice(0).join('\n')}` });
            if (step === maxSteps) result = this.t('stepLimit', { n: maxSteps });
            continue;
          }
          // plain text reply = final answer
          result = msg.content || this.t('emptyReply');
          success = true;
          break;
        }
        let finished = false;
        const results = [];
        // each reply is committed at once, so a stop mid-batch keeps the results of calls that already ran
        const reply = (tc, content) => {
          // after a script has run, secret values it could have put into the page stay cut out of every result
          if (this.secretsSeen?.size) {
            const s = [...this.secretsSeen];
            if (typeof content === 'string') content = redactSecrets(content, s);
            else if (Array.isArray(content)) content = content.map((p) => (p?.type === 'text' ? { ...p, text: redactSecrets(p.text, s) } : p));
          }
          const m = { role: 'tool', tool_call_id: tc.id, content };
          this.messages.push(m);
          results.push({ tc, m });
        };
        let asked = false;
        for (const tc of calls) {
          this.checkStop();
          if (asked) { reply(tc, 'SKIPPED: not run — the user was asked a question first. Decide again based on the answer.'); continue; }
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) {
            reply(tc, `ERROR: arguments are not valid JSON (${e.message}). Resend the call.`);
            continue;
          }
          const name = tc.function.name;
          if (name === 'done') {
            result = args.result || '';
            success = args.success !== false;
            report = typeof args.report === 'string' ? args.report : null;
            next = Array.isArray(args.next) ? args.next : null;
            finished = true;
            reply(tc, 'ok');
            continue;
          }
          this.emit('tool', { id: tc.id, name, args });
          const t0 = Date.now();
          let content;
          try {
            content = await this.execTool(name, args);
          } catch (e) {
            if (e instanceof StopError) throw e;
            content = `ERROR: ${e.message}`;
          }
          if (this.dialogNotes.length) {
            const notes = this.dialogNotes.splice(0).join('\n');
            content = typeof content === 'string' ? notes + '\n' + content : [{ type: 'text', text: notes }, ...content];
          }
          this.emit('toolResult', { id: tc.id, name, ms: Date.now() - t0, content: typeof content === 'string' ? content : content.map((p) => p.text || '[image]').join('\n') });
          reply(tc, content);
          if (name === 'ask_user') asked = true; // the answer may change the plan: don't run the rest of this batch
        }
        // steering messages typed by the user during the run go into the last tool result
        if (this.inbox.length && results.length) {
          if (finished) {
            // don't finish over a fresh user message: reject `done` and let the model handle it
            finished = false;
            result = null;
            success = false;
            report = next = null;
            const d = results.find((r) => r.tc.function.name === 'done');
            if (d) d.m.content = 'NOT finished: the user sent a new message (below). Handle it, then call done again.';
          }
          const extra = `\n\nUSER MESSAGE (sent during the run — follow it): ${this.inbox.splice(0).join('\n')}`;
          const last = results[results.length - 1].m;
          if (typeof last.content === 'string') last.content += extra;
          else last.content.push({ type: 'text', text: extra });
        }
        this.pruneImages();
        if (finished) break;
        if (step === maxSteps) {
          result = this.t('stepLimit', { n: maxSteps });
        }
        await this.maybeCompact(resp.usage);
      }
    } catch (e) {
      if (e instanceof StopError || e.name === 'AbortError') {
        result = this.stopReason || this.t('stopped');
        this.closeDanglingCalls();
      } else {
        result = this.t('error', { msg: e.message });
        this.closeDanglingCalls();
      }
      success = false;
    } finally {
      // stay "running" until cleanup is over, so a new run can't start and get detached by this one
      try {
        await this.browser.setActive(false, false);
        await this.browser.detachAll(); // drops Chrome's "debugging this browser" bar between runs
      } catch { /* ignore */ }
      this.running = false;
    }
    const summary = {
      task, result, success,
      report, next,
      ms: Date.now() - runStart,
      usd: (this.total?.usd || 0) - runCostStart,
      total: this.total,
      steps: this.steps,
    };
    this.emit('done', summary);
    return summary;
  }

  // Make sure every tool_call has a tool response so the session can continue.
  closeDanglingCalls() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role === 'assistant' && m.tool_calls) {
        // only replies after this message count: ids may repeat across turns
        const answered = new Set(this.messages.slice(i + 1).filter((x) => x.role === 'tool').map((x) => x.tool_call_id));
        for (const tc of m.tool_calls) {
          if (!answered.has(tc.id)) this.messages.push({ role: 'tool', tool_call_id: tc.id, content: 'Interrupted by the user.' });
        }
        break;
      }
    }
  }

  async callModel(extraMessages) {
    this.steps++;
    const stepNo = this.steps;
    this.emit('llmStart', { step: stepNo });
    const llm = this.llm;
    if (!llm.model && llm.api !== 'anthropic') throw new Error('no model selected — pick one in Settings → Models');
    const t0 = Date.now();
    const resp = await complete(llm, {
      messages: extraMessages ? [...this.messages, ...extraMessages] : this.messages,
      tools: () => this.tools,
      effort: this.settings.effort,
      signal: this.abort.signal,
      onReasoning: (d) => this.emit('reasoning', { step: stepNo, delta: d }),
      onContent: (d) => this.emit('content', { step: stepNo, delta: d }),
      onNote: (k) => this.emit('note', { key: k }),
      onRetry: () => this.emit('retry', { step: stepNo }),
    });
    const c = costOf(resp.usage, llm.price);
    this.total = addCost(this.total, c);
    this.runCost = addCost(this.runCost, c);
    this.lastPrompt = resp.usage?.prompt_tokens || 0;
    this.emit('llmEnd', { step: stepNo, ms: Date.now() - t0, cost: c, total: this.total, usage: resp.usage, context: this.lastPrompt });
    return resp;
  }

  // Drop old screenshots in batches (each drop invalidates the cache from that point on).
  pruneImages() {
    const withImg = this.messages.filter((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
    if (withImg.length < PRUNE_AT) return;
    for (const m of withImg.slice(0, withImg.length - KEEP_IMAGES)) {
      m.content = m.content.map((p) => (p.type === 'image_url' ? { type: 'text', text: '[old image removed]' } : p));
      if (m.content.every((p) => p.type === 'text')) m.content = m.content.map((p) => p.text).join('\n');
    }
  }

  async maybeCompact(usage) {
    const limit = Number(this.settings.compactAt) || 120000;
    if (!usage || (usage.prompt_tokens || 0) < Math.max(limit, this.noCompactUntil || 0)) return;
    this.checkStop();
    await this.checkBudget(); // compaction is a paid request too
    this.emit('status', { text: this.t('compacting') });
    let resp;
    try {
      resp = await this.callModel([{ role: 'user', content: COMPACT_PROMPT }]);
    } catch (e) {
      if (e instanceof StopError || e.name === 'AbortError' || this.stopped) throw e;
      // compaction is optional: on an API error keep the full history and try again later
      this.noCompactUntil = (usage.prompt_tokens || 0) + 30000;
      return;
    }
    const summary = String(resp.message.content || '').trim();
    // a tool call, a cut-off or an empty reply is no summary: keep the full history, retry later
    if (resp.message.tool_calls?.length || resp.finish === 'length' || summary.length < 40) {
      this.noCompactUntil = (usage.prompt_tokens || 0) + 30000;
      return;
    }
    const stateText = await this.observe({ forceFull: true }).catch(() => '');
    this.messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `TASK: ${this.task}\nMode: ${this.settings.mode}\n\nPROGRESS SUMMARY (history was compacted):\n${summary}\n${this.plan ? '\nPLAN: ' + JSON.stringify(this.plan) : ''}\n\n${stateText}\n\nContinue the task.` },
    ];
    this.emit('compacted', { summary });
  }

  // ---- tools -------------------------------------------------------------------
  async execTool(name, args) {
    switch (name) {
      case 'act': return this.toolAct(args);
      case 'run_js': return this.toolRunJs(args);
      case 'read_page': {
        const pe = this.siteError((await this.browser.tab()).url, false);
        if (pe) return pe;
        // keep the chunk under the output cap so the "offset=" continuation hint is never cut off
        const r = await this.browser.page('readText', { ...args, max_chars: Math.min(Number(args.max_chars) || 3000, 7000) });
        if (r?.error) return 'ERROR: ' + r.error;
        let out = r.text;
        if (r.more) out += `\n… [${r.total - r.offset - r.text.length} more chars — read_page offset=${r.offset + r.text.length}]`;
        if (r.matches != null) out = `${r.matches} matches:\n${out}`;
        return truncate(out, 8000);
      }
      case 'state': return this.observe({ full: !!args.full, forceFull: true }); // observe() honors the block list
      case 'screenshot': return this.toolScreenshot(args);
      case 'tabs': return this.toolTabs(args);
      case 'search': {
        const cur = await this.browser.tab();
        let engines = pickEngines(this.settings.engineIds, this.settings.customEngines);
        if (Array.isArray(args.engines) && args.engines.length) {
          const want = args.engines.map((e) => String(e).toLowerCase());
          const sub = engines.filter((e) => want.some((w) => e.name.toLowerCase().includes(w)));
          if (sub.length) engines = sub;
        }
        // the block list applies to search engines too (after picking the requested ones)
        if (engines.length) {
          engines = engines.filter((e) => siteRule(this.settings, e.url.replace('%s', 'q')) !== 'blocked');
          if (!engines.length) return 'ERROR: the search engines for this query are on the user\'s blocked list';
        }
        this.emit('status', { text: this.t('searching', { engines: engines.map((e) => e.name).join(', ') }) });
        return truncate(await searchAll(String(args.query || '').trim(), engines, { windowId: cur.windowId, isStopped: () => this.stopped }), 9000);
      }
      case 'read_file': return readFile(await this.file(args.file), args, { vision: this.llm.vision !== false, detail: this.settings.visionDetail || 'low' });
      case 'upload_file': return this.toolUpload(args);
      case 'skill': {
        const s = findSkill(this.skills, args.name);
        if (!s || !s.enabled) throw new Error(`no skill "${args.name}"; available: ${this.skills.filter((x) => x.enabled).map((x) => x.name).join(', ') || 'none'}`);
        if (s.filter === 'human') this.humanType = true;
        this.skillNoted.add(s.name);
        return `SKILL ${s.name}:\n${s.body}`;
      }
      case 'save_skill': return this.toolSaveSkill(args);
      case 'read_urls': {
        const cur = await this.browser.tab();
        const all = (Array.isArray(args.urls) ? args.urls : [args.urls]).filter(Boolean).map((u) => withScheme(String(u).trim()));
        const urls = all.filter((u) => siteRule(this.settings, u) !== 'blocked');
        if (!urls.length) return 'ERROR: all these sites are on the user\'s blocked list';
        this.emit('status', { text: this.t('readingUrls', { n: urls.length }) });
        const out = await readUrls(urls, { windowId: cur.windowId, find: args.find, maxChars: args.max_chars, isStopped: () => this.stopped, allow: (u) => siteRule(this.settings, u) !== 'blocked' });
        this.checkStop();
        return truncate(out, 40000);
      }
      case 'plan': {
        this.plan = args.steps;
        if (args.notes) this.planNotes = args.notes;
        this.emit('plan', { steps: args.steps, notes: args.notes });
        return 'ok';
      }
      case 'ask_user': {
        this.emit('ask', { question: args.question });
        const ans = await new Promise((r) => { this.pendingAsk = r; });
        this.checkStop();
        return `User answered: ${ans ?? '(no answer)'}`;
      }
      default: return `ERROR: unknown tool ${name}`;
    }
  }

  async toolAct({ actions }) {
    if (!Array.isArray(actions) || !actions.length) return 'ERROR: actions must be a non-empty array';
    const lines = [];
    const human = this.human;
    const startTab = await this.browser.tab();
    const startUrl = startTab.url;
    const se = this.siteError(startUrl, !actions.every((a) => a && ['navigate', 'wait', 'scroll', 'back', 'forward', 'reload'].includes(a.action)));
    if (se) return se;
    let navigated = false;
    // a click on a target=_blank link: Chrome reports the new tab a moment later (tabs.onCreated)
    const switchToNew = async () => {
      if (!this.browser.newTabs.length) return false;
      const id = this.browser.newTabs.pop();
      this.browser.newTabs = [];
      await sleep(300);
      const t = await chrome.tabs.get(id).catch(() => null);
      if (!t) return false;
      if (this.follow) await chrome.tabs.update(id, { active: true });
      await this.browser.setTab(id);
      this.lastState = null;
      lines.push(`→ a new tab opened (${t.pendingUrl || t.url}); switched to it`);
      return true;
    };
    let i = 0;
    for (; i < actions.length; i++) {
      this.checkStop();
      const a = actions[i] || {};
      const label = describeAction(a);
      this.emit('action', { index: i, total: actions.length, label });
      let note = '';
      this.browser.newTabs = []; // only tabs opened by this action count
      try {
        await this.guardAction(a, startUrl);
        note = (await this.doAction(a)) || '';
        lines.push(`${i + 1}. ${label} ✓${note ? ' ' + note : ''}`);
      } catch (e) {
        if (e instanceof StopError || this.stopped) throw new StopError(this.stopReason);
        lines.push(`${i + 1}. ${label} ✗ ${e.message}`);
        i++;
        break;
      }
      if (human) await sleep(rand(200, 650) / this.speed);
      else if (a.action === 'click' || a.action === 'key') await sleep(60);
      // new tab opened by this action → switch
      if (await switchToNew()) { i++; break; }
      const t = await this.browser.tab();
      if (t.status === 'loading' || t.url !== startUrl) {
        navigated = true;
        i++;
        break;
      }
    }
    if (i < actions.length) lines.push(`(${actions.length - i} remaining actions skipped${navigated ? ' — the page navigated' : ''}; re-plan from the new state)`);
    await this.browser.settle({ human });
    if (await switchToNew()) await this.browser.settle({ human }); // reported late
    const stateText = await this.observe();
    return lines.join('\n') + '\n\n' + stateText;
  }

  async point(a) {
    if (a.id != null) {
      const loc = await this.browser.page('locate', a.id, { smooth: this.human });
      if (loc?.error) throw new Error(loc.error);
      if (loc.covered) throw new Error(`[${a.id}] is covered by ${loc.covered} — close the overlay, scroll, or use run_js el(${a.id}).click()`);
      return loc;
    }
    if (a.x != null && a.y != null) return { x: a.x / this.shotScale, y: a.y / this.shotScale };
    throw new Error('needs id or x,y');
  }

  async doAction(a) {
    const b = this.browser;
    const human = this.human;
    const speed = this.speed;
    switch (a.action) {
      case 'click': case 'dblclick': case 'rightclick': {
        const p = await this.point(a);
        await b.clickAt(p.x, p.y, { human, speed, button: a.action === 'rightclick' ? 'right' : 'left', count: a.action === 'dblclick' ? 2 : 1 });
        return '';
      }
      case 'hover': {
        const p = await this.point(a);
        await b.moveTo(p.x, p.y, human, speed);
        return '';
      }
      case 'type': {
        if (a.text == null) throw new Error('type needs text');
        const raw = String(a.text);
        let typed = raw;
        if (this.humanType && a.id != null && raw.trim().split(/\s+/).length >= 3) {
          const fi = await b.page('focusInfo', a.id).catch(() => null);
          const prose = fi && !fi.error && !fi.secret && (fi.tag === 'textarea' || fi.editable || (fi.tag === 'input' && fi.type === 'text'));
          if (prose) typed = humanize(raw);
        }
        if (a.id != null) {
          const p = await this.point(a);
          await b.clickAt(p.x, p.y, { human, speed });
          if (a.clear !== false) {
            const r = await b.page('clearField', a.id);
            if (r?.error) throw new Error(r.error);
          }
        }
        if (String(a.text) === '') {
          if (a.id != null && a.clear !== false) await b.pressKey('Delete', { human }); // text:"" = clear the field
        } else await b.typeText(typed, { human, speed });
        let note = '';
        if (a.id != null) {
          const info = await b.page('focusInfo', a.id);
          const v = info?.value ?? '';
          const want = typed;
          if (info && !info.error && want && !String(v).includes(want.slice(0, 20)) && info.type !== 'password') {
            note = `(field now shows ${JSON.stringify(String(v).slice(0, 80))})`;
          }
        }
        if (a.enter) { this.checkStop(); await b.pressKey('Enter', { human }); } // a stop must not submit the form
        return note;
      }
      case 'key': {
        if (!a.key) throw new Error('key needs key');
        await b.pressKey(a.key, { human });
        return '';
      }
      case 'select': {
        if (a.id == null) throw new Error('select needs id');
        if (human) { const p = await this.point(a); await b.moveTo(p.x, p.y, true, speed); }
        const r = await b.page('selectOption', a.id, a.value ?? a.text ?? '');
        if (r?.error) throw new Error(r.error);
        return `→ ${JSON.stringify(r.selected)}`;
      }
      case 'scroll': {
        const dir = a.direction || 'down';
        const vh = this.lastState?.vh || 800, vw = this.lastState?.vw || 1200;
        const amt = (a.amount || 0.8) * (dir === 'left' || dir === 'right' ? vw : vh);
        const dx = dir === 'left' ? -amt : dir === 'right' ? amt : 0;
        const dy = dir === 'up' ? -amt : dir === 'down' ? amt : 0;
        if (human) {
          let p;
          if (a.id != null) p = await this.point(a);
          else p = b.mouse || { x: vw / 2, y: vh / 2 };
          await b.moveTo(p.x, p.y, true, speed);
          await b.wheel(p.x, p.y, dx, dy, true);
          await sleep(300);
        } else {
          const r = await b.page('scrollBy', a.id || null, dx, dy, false);
          if (r?.error) throw new Error(r.error);
        }
        const info = await b.page('scrollInfo', a.id || null);
        return info ? `(now at ${info.top}/${info.max}px)` : '';
      }
      case 'wait': {
        if (a.text) {
          const r = await b.page('waitForText', a.text, Math.min(a.ms || 10000, 60000));
          if (!r.ok) throw new Error(r.error);
          return '';
        }
        await sleep(Math.min(a.ms || 1000, 30000));
        return '';
      }
      case 'navigate': {
        if (!a.url) throw new Error('navigate needs url');
        let url = String(a.url).trim();
        url = withScheme(url);
        await chrome.tabs.update(b.tabId, { url });
        this.lastState = null;
        await sleep(200);
        return '';
      }
      case 'back': await chrome.tabs.goBack(b.tabId).catch((e) => { throw new Error('cannot go back: ' + e.message); }); this.lastState = null; await sleep(200); return '';
      case 'forward': await chrome.tabs.goForward(b.tabId).catch((e) => { throw new Error('cannot go forward: ' + e.message); }); this.lastState = null; await sleep(200); return '';
      case 'reload': await chrome.tabs.reload(b.tabId); this.lastState = null; await sleep(200); return '';
      default: throw new Error(`unknown action ${a.action}`);
    }
  }

  async toolRunJs({ code, timeout_ms }) {
    if (!code) return 'ERROR: code is empty';
    const t = await this.browser.tab();
    if (!Browser.isControllable(t.url)) return 'ERROR: this page cannot be scripted';
    const se = this.siteError(t.url, true);
    if (se) return se;
    if (this.settings.safety === 'strict' && !(await this.confirm('script', hostOf(t.url), String(code).replace(/\s+/g, ' ').slice(0, 160)))) {
      return 'ERROR: the user declined running this script — do not retry it; ask_user or continue another way';
    }
    const timeout = Math.min(Math.max(Number(timeout_ms) || 30000, 1000), 300000);
    // password / card / CVC values are cut out of what the script returns and of the page state
    // after it (a script may put a value into the title or the URL): the values seen before this
    // script, after it, and in earlier scripts of this agent (one may stash a value for a later one)
    const secrets = (this.secretsSeen ||= new Set());
    const grab = async () => {
      const v = await this.browser.page('secretValues').catch(() => null);
      if (Array.isArray(v)) for (const s of v) secrets.add(s);
      return Array.isArray(v);
    };
    // without the values the result can't be cleaned: don't run the script at all
    if (!(await grab())) return 'ERROR: could not prepare this page for a script (it may still be loading) — try again or use act';
    let out;
    try {
      const v = await this.browser.evaluate(code, timeout);
      out = v === undefined ? 'undefined' : typeof v === 'string' ? v : JSON.stringify(v);
    } catch (e) {
      if (this.stopped) throw new StopError(this.stopReason);
      out = 'ERROR: ' + e.message;
    }
    await grab();
    out = truncate(redactSecrets(String(out), [...secrets]));
    await this.browser.settle({ human: false });
    const tab = await this.browser.tab();
    if (tab.url !== t.url) this.lastState = null;
    const stateText = await this.observe();
    return redactSecrets(`Result: ${out}\n\n${stateText}`, [...secrets]);
  }

  async toolScreenshot({ marks = true }) {
    const t = await this.browser.tab();
    if (!Browser.isControllable(t.url)) return 'ERROR: cannot capture this page';
    const se = this.siteError(t.url, false);
    if (se) return se;
    // a page the model hasn't seen yet: take its state (assigns the ids shown as marks) and send it
    // along, or later diffs would be against a state the model never got
    const stateText = !this.lastState || this.lastState.url !== t.url ? await this.observe() : '';
    if (marks) await this.browser.page('showMarks').catch(() => {});
    let shot;
    let note = '';
    const take = () => this.browser.screenshot({ maxWidth: Number(this.settings.shotWidth) || 1280 });
    try {
      // card fields and numbers hidden first; no screenshot if that fails
      const hid = await this.browser.page('hideSecrets', true).catch(() => null);
      if (!hid?.ok) return 'ERROR: could not hide card fields on this page before the screenshot (it may still be loading) — try again';
      if (t.active) shot = await take();
      else {
        // background tabs may not paint: try briefly, then bring the tab to the front
        shot = await Promise.race([take(), sleep(4000).then(() => null)]).catch(() => null);
        if (!shot) {
          const [prev] = await chrome.tabs.query({ active: true, windowId: t.windowId });
          await chrome.tabs.update(t.id, { active: true });
          await sleep(300);
          // the page may re-render when it becomes visible: hide card fields and numbers again
          const again = await this.browser.page('hideSecrets', true).catch(() => null);
          try {
            if (!again?.ok) throw new Error('could not hide card fields on this page before the screenshot');
            shot = await take();
          } finally {
            // follow off = don't take over the user's view: give their tab back right away
            if (!this.follow && prev && prev.id !== t.id) await chrome.tabs.update(prev.id, { active: true }).catch(() => {});
          }
          note = this.follow ? ' (the tab was brought to the front to capture it)' : '';
        }
      }
    } finally {
      await this.browser.page('hideSecrets', false).catch(() => {});
      if (marks) await this.browser.page('clearMarks').catch(() => {});
    }
    this.shotScale = shot.scale;
    this.emit('screenshot', { data: shot.data });
    const image = { url: 'data:image/jpeg;base64,' + shot.data };
    if (this.settings.visionDetail && this.settings.visionDetail !== 'auto') image.detail = this.settings.visionDetail;
    return [
      { type: 'text', text: `Screenshot ${shot.width}x${shot.height}px of the viewport${marks ? ' with element ids' : ''}${note}. x,y coordinates for actions are in these pixels.${stateText ? '\n\n' + stateText : ''}` },
      { type: 'image_url', image_url: image },
    ];
  }

  // the user always confirms a new skill: a page must not be able to plant instructions for later
  async toolSaveSkill(args) {
    const s = normalizeSkill(args);
    const old = findSkill(this.skills, s.name);
    const tab = await this.browser.tab().catch(() => null);
    if (!(await this.confirm('skill', hostOf(tab?.url || ''), s.name, null, { ...s, replaces: !!old }))) {
      throw new Error('the user did not save this skill — do not retry; ask_user what to change if needed');
    }
    this.skills = [...this.skills.filter((x) => x.name !== s.name), { ...s, id: old?.id || 's' + Date.now().toString(36), enabled: true }];
    this.emit('saveSkill', s);
    return `Saved skill ${s.name}${s.sites.length ? ` for ${s.sites.join(', ')}` : ''}. Future tasks list it${s.sites.length ? ' and load it on those sites' : ''}.`;
  }

  async file(id) {
    const key = String(id ?? '').trim().replace(/^"|"$/g, '');
    const f = key && this.files ? await this.files.get(key).catch(() => null) : null;
    if (!f) throw new Error(`no attached file "${key}" — use an id from the ATTACHED FILES list`);
    return f;
  }

  // a file the user attached → the page's file field (or drop zone); the user confirms in Balanced
  async toolUpload({ file, id }) {
    const ids = (Array.isArray(file) ? file : String(file ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
    if (!ids.length) throw new Error('file is required');
    if (id == null) throw new Error('id of the file field / upload button / drop zone is required');
    const recs = [];
    for (const x of ids) recs.push(await this.file(x));
    const missing = recs.find((r) => !(r.blob instanceof Blob));
    if (missing) throw new Error(`the original of ${missing.name} is not stored (attach it again)`);
    const total = recs.reduce((s, r) => s + r.blob.size, 0);
    if (total > 30 * 1024 * 1024) throw new Error(`too big to upload this way (${fileSize(total)}; up to 30 MB at once)`);
    const tab = await this.browser.tab();
    const err = this.siteError(tab.url, true);
    if (err) return err;
    const names = recs.map((r) => r.name).join(', ');
    const host = hostOf(tab.url);
    if (!(await this.confirm('upload', host, names))) throw new Error(`the user declined uploading ${names} — do not retry; ask_user or continue without it`);
    const payload = await Promise.all(recs.map(async (r) => ({ name: r.name, type: r.type || r.blob.type || '', lastModified: r.lastModified || Date.now(), b64: await b64(r.blob) })));
    // the run may have been stopped, or the tab may have moved on, while the user decided or the files were read
    const check = async () => {
      this.checkStop();
      const now = await this.browser.tab();
      if (hostOf(now.url) !== host || this.siteError(now.url, true)) throw new Error(`the page changed to ${hostOf(now.url) || now.url} before the upload — check it and try again`);
    };
    const res = await this.browser.uploadFiles(Number(id), payload, async () => { const pt = await this.point({ id: Number(id) }); await this.browser.clickAt(pt.x, pt.y, { human: this.human }); }, check);
    this.lastState = null;
    await this.browser.settle({ human: this.human }).catch(() => {});
    const how = res.via === 'drop' ? 'dropped onto the element (no file field found there)' : `put into the file field${res.field ? ` "${res.field}"` : ''}${res.via === 'chooser' ? ' that its file dialog was for' : ''}`;
    return `${names} ${how}${res.accept ? ` (the field accepts: ${res.accept})` : ''}. Check the page for the result.\n\n${await this.observe()}`;
  }

  async toolTabs({ action, url, tab_id, background }) {
    const cur = await this.browser.tab();
    if (action === 'list') {
      const tabs = await chrome.tabs.query({ windowId: cur.windowId });
      return tabs.map((t) => `${t.id}${t.id === cur.id ? ' (current)' : ''}: ${t.title?.slice(0, 60)} — ${t.url?.slice(0, 100)}`).join('\n');
    }
    if (action === 'open') {
      let u = url || 'about:blank';
      if (url) u = withScheme(u);
      const se = this.siteError(u, false);
      if (se) return se;
      if (url) await this.guardDestination(u, hostOf(cur.url));
      const t = await chrome.tabs.create({ url: u, windowId: cur.windowId, active: this.follow && !background });
      this.browser.newTabs = [];
      if (background) return `Opened tab ${t.id} in the background (current tab unchanged).`;
      await this.browser.setTab(t.id);
      this.lastState = null;
      await this.browser.settle({});
      return `Opened tab ${t.id} and switched to it.\n\n` + await this.observe();
    }
    if (action === 'switch') {
      if (!tab_id) return 'ERROR: tab_id required';
      const tt = await chrome.tabs.get(tab_id).catch(() => null);
      if (tt && siteRule(this.settings, tt.url) === 'blocked') return this.siteError(tt.url, false);
      if (this.follow) await chrome.tabs.update(tab_id, { active: true });
      else await chrome.tabs.get(tab_id); // throws if it does not exist
      await this.browser.setActive(false, false);
      await this.browser.setTab(tab_id);
      this.lastState = null;
      return `Switched to tab ${tab_id}.\n\n` + await this.observe();
    }
    if (action === 'close') {
      const id = tab_id || cur.id;
      await chrome.tabs.remove(id);
      if (id === cur.id) {
        await sleep(100);
        const [t] = await chrome.tabs.query({ active: true, windowId: cur.windowId });
        if (!t) return 'Closed. No tabs left.';
        await this.browser.setTab(t.id);
        this.lastState = null;
        return `Closed. Now on tab ${t.id}.\n\n` + await this.observe();
      }
      return 'Closed.';
    }
    return 'ERROR: unknown tabs action';
  }
}

export { StopError };
