// Browser control: CDP (chrome.debugger) for trusted input + screenshots,
// the injected page script (src/content/page.js) for DOM snapshot and geometry.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class StopError extends Error { constructor(m) { super(m); this.name = 'StopError'; } }
const rand = (a, b) => a + Math.random() * (b - a);

const KEYS = {
  Enter: { code: 'Enter', vk: 13, text: '\r' }, Tab: { code: 'Tab', vk: 9 }, Escape: { code: 'Escape', vk: 27 },
  Backspace: { code: 'Backspace', vk: 8 }, Delete: { code: 'Delete', vk: 46 }, Space: { code: 'Space', vk: 32, key: ' ', text: ' ' },
  ArrowUp: { code: 'ArrowUp', vk: 38 }, ArrowDown: { code: 'ArrowDown', vk: 40 }, ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 }, Home: { code: 'Home', vk: 36 }, End: { code: 'End', vk: 35 },
  PageUp: { code: 'PageUp', vk: 33 }, PageDown: { code: 'PageDown', vk: 34 }, F5: { code: 'F5', vk: 116 },
};
// macOS: Cmd/Ctrl editing shortcuts need explicit editor commands under CDP
const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const MAC_COMMANDS = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo', y: 'redo' };
const MODS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Cmd: 4, Command: 4, Shift: 8 };
const ALIASES = { Esc: 'Escape', Return: 'Enter', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Del: 'Delete', ' ': 'Space' };

function keyDef(name) {
  name = ALIASES[name] || name;
  if (KEYS[name]) return { key: KEYS[name].key || name, ...KEYS[name] };
  if (name.length === 1) {
    const up = name.toUpperCase();
    const isLetter = /[A-Z]/.test(up);
    const isDigit = /[0-9]/.test(name);
    return { key: name, code: isLetter ? 'Key' + up : isDigit ? 'Digit' + name : '', vk: isLetter || isDigit ? up.charCodeAt(0) : 0, text: name };
  }
  return { key: name, code: name, vk: 0 };
}

// Width/height from a base64 JPEG's SOF marker (no decoding of the image itself).
export function jpegSize(b64) {
  try {
    const bin = atob(b64.slice(0, 16384 - (16384 % 4)));
    const at = (i) => bin.charCodeAt(i);
    if (at(0) !== 0xff || at(1) !== 0xd8) return null;
    let i = 2;
    while (i + 9 < bin.length) {
      if (at(i) !== 0xff) { i++; continue; }
      const marker = at(i + 1);
      const len = (at(i + 2) << 8) | at(i + 3);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (at(i + 5) << 8) | at(i + 6), width: (at(i + 7) << 8) | at(i + 8) };
      }
      i += 2 + len;
    }
  } catch (_) {}
  return null;
}

// ---- upload_file: runs inside the page. Self-contained: executeScript / CDP serialize only this function.
// files: [{name, type, lastModified, b64}]. mode 'input': the file input of element [data-dsa=id] (itself,
// inside it, its label, its form, the only one on the page) or `target` (the input a file dialog was for);
// mode 'drop': a drop of the files on the element.
function placeFiles(id, files, mode, target) {
  const transfer = () => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bin = atob(f.b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      dt.items.add(new File([u8], f.name, { type: f.type || '', lastModified: f.lastModified || Date.now() }));
    }
    return dt;
  };
  const fill = (input) => {
    if (!input.multiple && files.length > 1) return { error: 'this field takes one file; upload them one by one' };
    if (input.disabled) return { error: 'the file field is disabled' };
    input.files = transfer().files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { via: target ? 'chooser' : 'input', accept: input.accept || '', field: input.name || input.id || input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim().slice(0, 40) || '' };
  };
  if (target) return fill(target);
  const el = document.querySelector(`[data-dsa="${id}"]`);
  if (!el) return { error: `[${id}] is not on the page any more — read the state again` };
  if (mode === 'drop') {
    const opts = { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer() };
    for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, opts));
    return { via: 'drop' };
  }
  const one = (root) => root?.querySelector?.('input[type=file]');
  let input = el.matches('input[type=file]') ? el : one(el);
  if (!input) {
    const label = el.closest('label');
    if (label) input = label.control?.type === 'file' ? label.control : one(label);
  }
  if (!input && el.htmlFor) { const c = document.getElementById(el.htmlFor); if (c?.type === 'file') input = c; }
  if (!input) { const all = el.closest('form') ? el.closest('form').querySelectorAll('input[type=file]') : []; if (all.length === 1) input = all[0]; }
  return input ? fill(input) : { none: true };
}

export class Browser {
  constructor() {
    this.tabId = null;
    this.attached = new Set();
    this.mouse = null; // last CDP mouse position (CSS px)
    this.newTabs = [];
    this.onDetach = null;
    this.isStopped = () => false; // set by the agent: long input loops (mouse paths, typing) check it
    this._detachListener = (src, reason) => {
      if (!this.attached.has(src.tabId)) return;
      this.attached.delete(src.tabId);
      // a cancel on any tab this run attached to stops the run, not only on the current one
      if ((src.tabId === this.tabId || reason === 'canceled_by_user') && this.onDetach) this.onDetach(reason);
    };
    this._createdListener = (tab) => {
      if (this.tabId != null && tab.openerTabId === this.tabId) this.newTabs.push(tab.id);
    };
    // alert/confirm/prompt/beforeunload block the page (and every script we run in it) until
    // answered: the agent decides (see Agent.handleDialog)
    // Chrome also shows its own dialog, so the user may answer it there: onDialogClosed gets the real result
    this.onDialog = null;
    this.onDialogClosed = null;
    this.onFileChooser = null; // set while upload_file clicks a button that opens the system file dialog
    this._eventListener = (src, method, params) => {
      if (!this.attached.has(src.tabId)) return;
      if (method === 'Page.javascriptDialogOpening') {
        // resolves true if our answer closed the dialog, false if it was already closed
        const answer = (accept, promptText) => chrome.debugger.sendCommand({ tabId: src.tabId }, 'Page.handleJavaScriptDialog', { accept, ...(promptText != null ? { promptText } : {}) }).then(() => true, () => false);
        if (this.onDialog) this.onDialog(params, answer, src.tabId); else answer(params.type !== 'confirm' && params.type !== 'prompt');
      } else if (method === 'Page.javascriptDialogClosed' && this.onDialogClosed) this.onDialogClosed(params, src.tabId);
      else if (method === 'Page.fileChooserOpened' && this.onFileChooser) this.onFileChooser(params, src.tabId);
    };
    chrome.debugger.onDetach.addListener(this._detachListener);
    chrome.tabs.onCreated.addListener(this._createdListener);
    chrome.debugger.onEvent.addListener(this._eventListener);
  }

  // an abandoned run: it may not attach again (its late steps must not take a tab back)
  dispose() {
    this.disposed = true;
    chrome.debugger.onDetach.removeListener(this._detachListener);
    chrome.tabs.onCreated.removeListener(this._createdListener);
    chrome.debugger.onEvent.removeListener(this._eventListener);
  }

  async setTab(tabId) {
    // hide the cursor/glow on the tab we are leaving
    if (this.tabId != null && this.tabId !== tabId) await this.setActive(false, false);
    this.tabId = tabId;
    this.mouse = null;
    this.newTabs = [];
  }

  checkStop() { if (this.isStopped()) throw new StopError('Остановлено'); }

  async tab() { return chrome.tabs.get(this.tabId); }

  static isControllable(url) {
    return !!url && /^(https?|file):/i.test(url) && !/^https:\/\/chromewebstore\.google\.com/.test(url) && !/^https:\/\/chrome\.google\.com\/webstore/.test(url);
  }

  async ensureAttached() {
    if (this.disposed) throw new Error('this run was stopped');
    if (this.attached.has(this.tabId)) return;
    try {
      await chrome.debugger.attach({ tabId: this.tabId }, '1.3');
      await chrome.debugger.sendCommand({ tabId: this.tabId }, 'Page.enable').catch(() => {}); // dialog events
    } catch (e) {
      if (!/already attached/i.test(e.message)) throw e;
      // our own earlier session (still usable) or another extension's debugger on this tab?
      try {
        await chrome.debugger.sendCommand({ tabId: this.tabId }, 'Runtime.evaluate', { expression: '1' });
      } catch (_) {
        throw new Error('another extension is debugging this tab, so the agent can\'t control it — turn that extension off or use another tab');
      }
    }
    this.attached.add(this.tabId);
  }

  async cdp(method, params = {}) {
    await this.ensureAttached();
    return chrome.debugger.sendCommand({ tabId: this.tabId }, method, params);
  }

  async detachAll() {
    for (const tabId of [...this.attached]) {
      this.attached.delete(tabId);
      await chrome.debugger.detach({ tabId }).catch(() => {});
    }
  }

  // ---- page script -------------------------------------------------------
  async inject() {
    await chrome.scripting.executeScript({ target: { tabId: this.tabId }, files: ['src/content/page.js'] });
  }

  // upload_file: files → the file input of element `id`; failing that, click it with the system
  // file dialog intercepted and fill the input it opened; failing that, drop the files on it
  // check() runs before every step that hands the files to the page: it throws if the run was stopped
  // or the tab is no longer the page the user approved
  async uploadFiles(id, files, click, check = async () => {}) {
    const inPage = async (mode) => {
      await check();
      const [r] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, func: placeFiles, args: [id, files, mode, null], injectImmediately: true });
      const v = r?.result;
      if (!v) throw new Error('could not reach the page to put the file in');
      if (v.error) throw new Error(v.error);
      return v;
    };
    const direct = await inPage('input');
    if (direct.via) return direct;
    await this.ensureAttached();
    let chooser = null, wake = null;
    this.onFileChooser = (p, tabId) => { if (tabId === this.tabId) { chooser = p; wake?.(); } };
    await this.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
    try {
      await check();
      await click();
      if (!chooser) await new Promise((resolve) => { wake = resolve; setTimeout(resolve, 2500); });
      const p = chooser;
      if (p?.backendNodeId) {
        await check();
        const { object } = await this.cdp('DOM.resolveNode', { backendNodeId: p.backendNodeId });
        const fn = `function (files) { return (${placeFiles.toString()})(null, files, 'input', this); }`;
        const out = await this.cdp('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, arguments: [{ value: files }], returnByValue: true });
        const v = out?.result?.value || {};
        if (v.error) throw new Error(v.error);
        return { via: 'chooser', accept: v.accept || '', field: v.field || '' };
      }
    } finally {
      this.onFileChooser = null;
      await this.cdp('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
    }
    return inPage('drop');
  }

  // Call window.__dsa[fn](...args) in the page; injects the script if needed.
  async page(fn, ...args) {
    const run = () => chrome.scripting.executeScript({
      target: { tabId: this.tabId },
      // v must match page.js: an older copy left in the tab by a previous version gets replaced
      func: (fn, args) => (window.__dsa?.v === 4 ? window.__dsa[fn](...args) : { __noscript: true }),
      args: [fn, args],
    });
    let [r] = await run();
    if (r?.result?.__noscript) {
      await this.inject();
      [r] = await run();
    }
    if (r?.result?.__noscript) throw new Error('page script unavailable');
    return r?.result;
  }

  // Wait for navigation/load and DOM quiet after an action.
  async settle({ human = false } = {}) {
    await sleep(human ? 120 : 60);
    const t0 = Date.now();
    for (;;) {
      const t = await this.tab().catch(() => null);
      if (!t) throw new Error('tab was closed');
      if (t.status === 'complete') break;
      if (Date.now() - t0 > 15000) break;
      await sleep(100);
    }
    try { await this.page('waitQuiet', 250, human ? 2500 : 1500); } catch (_) {}
  }

  async snapshot(opts) {
    const t = await this.tab();
    if (!Browser.isControllable(t.url)) {
      return { url: t.url || '', title: t.title || '', vw: 0, vh: 0, scrollY: 0, scrollH: 0, above: 0, below: 0, truncated: 0, dialog: false,
        lines: [{ id: null, t: '(this page cannot be controlled by extensions — navigate to a regular http(s) page)' }] };
    }
    return this.page('snapshot', opts || {});
  }

  async setActive(on, cursor) {
    try {
      const r = await this.page('setActive', on, cursor, this.mouse);
      if (on && cursor && r?.mouse && !this.mouse) this.mouse = r.mouse;
    } catch (_) {}
  }

  // ---- mouse -------------------------------------------------------------
  async mouseEvent(type, x, y, extra = {}) {
    await this.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  }

  // Human-like motion: eased cubic Bézier with slight overshoot and jitter.
  async moveTo(x, y, human, speed = 1) {
    if (!human) {
      await this.mouseEvent('mouseMoved', x, y);
      this.mouse = { x, y };
      return;
    }
    const from = this.mouse || { x: x + rand(-300, 300), y: y + rand(-200, 200) };
    const dx = x - from.x, dy = y - from.y;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(8, Math.min(45, Math.round(dist / 18)));
    const dur = Math.min(900, 180 + dist * 0.9) / speed;
    const nx = -dy / (dist || 1), ny = dx / (dist || 1);
    const bend = rand(-0.25, 0.25) * dist;
    const c1 = { x: from.x + dx * 0.3 + nx * bend, y: from.y + dy * 0.3 + ny * bend };
    const c2 = { x: from.x + dx * 0.75 + nx * bend * 0.4, y: from.y + dy * 0.75 + ny * bend * 0.4 };
    for (let i = 1; i <= steps; i++) {
      let t = i / steps;
      t = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // easeInOutCubic
      const u = 1 - t;
      const px = u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * x;
      const py = u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * y;
      this.checkStop();
      const j = i < steps ? 1.2 : 0;
      await this.mouseEvent('mouseMoved', px + rand(-j, j), py + rand(-j, j));
      await sleep(dur / steps);
    }
    this.mouse = { x, y };
  }

  async clickAt(x, y, { human = false, speed = 1, button = 'left', count = 1 } = {}) {
    await this.moveTo(x, y, human, speed);
    if (human) await sleep(rand(60, 180) / speed);
    for (let i = 1; i <= count; i++) {
      const buttons = button === 'left' ? 1 : button === 'right' ? 2 : 4;
      this.checkStop(); // never between press and release: a stop must not leave the button held
      await this.mouseEvent('mousePressed', x, y, { button, buttons, clickCount: i });
      await sleep(human ? rand(50, 120) / speed : 15);
      await this.mouseEvent('mouseReleased', x, y, { button, buttons: 0, clickCount: i });
      if (i < count) await sleep(human ? rand(70, 120) : 40);
    }
  }

  async wheel(x, y, dx, dy, human) {
    if (!human) {
      await this.mouseEvent('mouseWheel', x, y, { deltaX: dx, deltaY: dy });
      return;
    }
    const n = Math.max(1, Math.round(Math.abs(dy || dx) / 120));
    for (let i = 0; i < n; i++) {
      this.checkStop();
      await this.mouseEvent('mouseWheel', x, y, { deltaX: dx / n, deltaY: dy / n });
      await sleep(rand(40, 110));
    }
  }

  // ---- keyboard ----------------------------------------------------------
  async pressKey(combo, { human = false } = {}) {
    const parts = String(combo).split('+').map((s) => s.trim()).filter(Boolean);
    let mods = 0;
    const keys = [];
    for (const p of parts) {
      const m = MODS[p] || MODS[p[0]?.toUpperCase() + p.slice(1).toLowerCase()];
      if (m && parts.length > 1) mods |= m; else keys.push(p);
    }
    const name = keys.pop() || parts[parts.length - 1];
    const k = keyDef(name);
    const text = mods & ~8 ? undefined : k.text; // no text when Ctrl/Alt/Meta held
    let commands;
    if (IS_MAC && mods & 6 && !(mods & 1)) {
      const c = MAC_COMMANDS[String(k.key).toLowerCase()];
      if (c) { commands = [c === 'redo' || (c === 'undo' && mods & 8) ? 'redo' : c]; mods = (mods & 8) | 4; }
    }
    await this.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: mods, text, unmodifiedText: text, commands });
    await sleep(human ? rand(40, 90) : 5);
    await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: mods });
  }

  async typeText(text, { human = false, speed = 1 } = {}) {
    if (!human) {
      await this.cdp('Input.insertText', { text });
      return;
    }
    for (const ch of text) {
      this.checkStop();
      if (ch === '\n') await this.pressKey('Enter', { human });
      else if (/^[\x20-\x7e]$/.test(ch)) {
        const k = keyDef(ch);
        await this.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code: k.code, windowsVirtualKeyCode: k.vk, text: ch, unmodifiedText: ch });
        await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: k.code, windowsVirtualKeyCode: k.vk });
      } else {
        await this.cdp('Input.insertText', { text: ch });
      }
      let d = rand(35, 140);
      if (ch === ' ' && Math.random() < 0.15) d += rand(120, 380);
      await sleep(d / speed);
    }
  }

  // ---- screenshot --------------------------------------------------------
  // The image is captured at ≤ maxWidth px; `scale` = image px per CSS px (used to map x,y back).
  async screenshot({ maxWidth = 1280, quality = 70 } = {}) {
    const m = await this.cdp('Page.getLayoutMetrics');
    const vp = m.cssVisualViewport || m.visualViewport;
    const w = vp.clientWidth, h = vp.clientHeight;
    // captureScreenshot output is in device pixels (CSS × devicePixelRatio × clip.scale): normalise by DPR
    let dpr = 1;
    try {
      const r = await this.cdp('Runtime.evaluate', { expression: 'devicePixelRatio', returnByValue: true });
      dpr = Number(r.result?.value) || 1;
    } catch (_) {}
    const want = Math.min(1, maxWidth / w);
    const r = await this.cdp('Page.captureScreenshot', {
      format: 'jpeg', quality,
      clip: { x: vp.pageX, y: vp.pageY, width: w, height: h, scale: want / dpr },
    });
    const size = jpegSize(r.data);
    const width = size?.width || Math.round(w * want);
    const height = size?.height || Math.round(h * want);
    return { data: r.data, width, height, scale: width / w };
  }

  // ---- JS ----------------------------------------------------------------
  async evaluate(code, timeoutMs = 30000) {
    // each run gets a token; sleep() rejects once the token changes (timeout/stop/next run),
    // so a long async loop in the page stops at its next await instead of running on
    const wrapped = `(async () => {
      const __tok = window.__dsaRun = (window.__dsaRun || 0) + 1;
      // ids from the page state; the page can see (and copy) these attributes, so an id that
      // matches several elements is refused rather than guessed
      const el = (id) => {
        const sel = '[data-dsa="' + id + '"]';
        const hits = [];
        const find = (root) => {
          hits.push(...root.querySelectorAll(sel));
          for (const f of root.querySelectorAll('iframe,frame')) {
            try { if (f.contentDocument) find(f.contentDocument); } catch (_) {}
          }
          for (const h of root.querySelectorAll('*')) if (h.shadowRoot) find(h.shadowRoot);
        };
        find(document);
        if (hits.length > 1) throw new Error('id ' + id + ' matches ' + hits.length + ' elements on this page — use act with the id instead of el()');
        return hits[0] || null;
      };
      const sleep = (ms) => new Promise((r, j) => setTimeout(() => (window.__dsaRun === __tok ? r() : j(new Error('cancelled'))), ms));
      ${code}
    })()`;
    const p = this.cdp('Runtime.evaluate', { expression: wrapped, awaitPromise: true, returnByValue: true, userGesture: true, timeout: timeoutMs });
    this.evalPending = p;
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`script timed out after ${timeoutMs}ms`)), timeoutMs + 500); });
    try {
      const r = await Promise.race([p, timeout]);
      if (r.exceptionDetails) {
        const ex = r.exceptionDetails;
        throw new Error('script error: ' + (ex.exception?.description || ex.text || 'unknown').split('\n').slice(0, 3).join(' | '));
      }
      return r.result?.value;
    } catch (e) {
      if (/timed out/.test(e.message)) await this.cancelScripts();
      throw e;
    } finally {
      clearTimeout(timer);
      if (this.evalPending === p) this.evalPending = null;
    }
  }

  // Stop our run_js: a new token makes its next sleep() throw. Only a script that is still busy
  // after that (a synchronous loop) is terminated — terminateExecution with nothing running
  // would kill the page's own next handler instead.
  async cancelScripts() {
    const pending = this.evalPending;
    const bump = this.cdp('Runtime.evaluate', { expression: 'window.__dsaRun = (window.__dsaRun || 0) + 1' }).catch(() => {});
    if (pending) {
      const settled = await Promise.race([pending.then(() => true, () => true), sleep(400).then(() => false)]);
      if (!settled) await this.cdp('Runtime.terminateExecution').catch(() => {});
    }
    await Promise.race([bump, sleep(2000)]);
  }

  async terminateScripts() {
    if (this.attached.has(this.tabId)) await this.cancelScripts();
  }
}
