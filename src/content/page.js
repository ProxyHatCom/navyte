// Injected into the page (isolated world) by the agent. Idempotent.
// Provides: compact DOM snapshot with stable element ids, element geometry for clicks,
// text reading, set-of-marks overlay for screenshots, visible cursor + "agent working" frame.
(() => {
  if (window.__dsa && window.__dsa.v === 4) return; // keep in sync with browser.js page()

  const ATTR = 'data-dsa';
  const ids = new WeakMap();
  const byId = new Map(); // id -> WeakRef<Element>
  let nextId = 1;
  let hostEl = null; // our overlay host, excluded from snapshots

  const INTERACTIVE_TAGS = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'option', 'video', 'audio']);
  const INTERACTIVE_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox',
    'menuitemradio', 'option', 'switch', 'textbox', 'combobox', 'searchbox', 'slider', 'spinbutton', 'treeitem']);
  const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'path', 'meta', 'link', 'head', 'br', 'hr']);
  const TEXT_MAX = 100;

  function idOf(el) {
    let id = ids.get(el);
    if (!id) {
      id = nextId++;
      ids.set(el, id);
      try { el.setAttribute(ATTR, String(id)); } catch (_) {}
    }
    byId.set(id, new WeakRef(el));
    return id;
  }

  function getEl(id) {
    const el = byId.get(id)?.deref();
    if (!el || !el.isConnected) return null;
    return el;
  }

  // card numbers never leave the page: 13–19 digits that pass the Luhn check -> "•••• 1234"
  function luhn(d) {
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
      let n = +d[d.length - 1 - i];
      if (i % 2) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
    }
    return sum % 10 === 0;
  }
  const maskCards = (s) => (/\d{4}/.test(s) ? s.replace(/(?<!\d)\d(?:[ \u00a0\u2009\u202f-]?\d){12,18}(?!\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d) ? '•••• ' + d.slice(-4) : m;
  }) : s);
  const CARD_RE = /card.?num|cc.?num|cardnumber|creditcard|cvv|cvc|csc|security.?code|номер.?карты|cvv2/i;
  // a card number keeps its last 4 digits; CVV, expiry and anything shorter are hidden completely
  function maskCardValue(v) {
    const d = String(v || '').replace(/\D/g, '');
    return !v ? '' : d.length >= 12 ? '•••• ' + d.slice(-4) : '••••';
  }
  // autocomplete is a token list: "section-pay billing cc-csc"
  const acTokens = (el) => (el.getAttribute?.('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
  const CC_NAME = /^cc-(name|given-name|additional-name|family-name)$/;
  function isCardField(el) {
    if (acTokens(el).some((t) => t.startsWith('cc-') && !CC_NAME.test(t))) return true;
    return CARD_RE.test([el.name, el.id, el.getAttribute?.('placeholder'), el.getAttribute?.('aria-label')].filter(Boolean).join(' '));
  }
  const clean = (s, max = TEXT_MAX) => {
    s = maskCards((s || '').replace(/\s+/g, ' ').trim());
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  };
  const q = (s) => JSON.stringify(s);

  function isInteractive(el, style, parentPointer) {
    const tag = el.localName;
    if (INTERACTIVE_TAGS.has(tag)) {
      if (tag === 'a' && !el.hasAttribute('href') && !el.hasAttribute('onclick') && style.cursor !== 'pointer') return false;
      if (tag === 'input' && el.type === 'hidden') return false;
      if (tag === 'option') return false; // shown via its <select>
      return true;
    }
    const role = el.getAttribute('role');
    if (role && INTERACTIVE_ROLES.has(role)) return true;
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return true;
    if (el.hasAttribute('onclick')) return true;
    const ti = el.getAttribute('tabindex');
    if (ti !== null && +ti >= 0 && tag !== 'body' && tag !== 'html') return true;
    if (style.cursor === 'pointer' && !parentPointer && tag !== 'body' && tag !== 'html' && tag !== 'label') return true;
    if (tag === 'label' && el.control && el.control.type !== 'hidden') {
      // label wrapping a visually hidden checkbox/radio
      const cs = getComputedStyle(el.control);
      if (cs.opacity === '0' || cs.display === 'none' || el.control.getBoundingClientRect().width < 2) return true;
    }
    return false;
  }

  function labelOf(el) {
    const al = el.getAttribute('aria-label');
    if (al) return clean(al);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((i) => el.ownerDocument.getElementById(i)?.innerText || '').join(' ');
      if (t.trim()) return clean(t);
    }
    if (el.labels && el.labels.length) {
      const t = Array.from(el.labels).map((l) => l.innerText).join(' ');
      if (t.trim()) return clean(t);
    }
    const tag = el.localName;
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '');
    }
    let t = el.innerText;
    if (!t || !t.trim()) {
      const img = el.querySelector?.('img[alt]');
      t = el.getAttribute('title') || img?.alt || el.getAttribute('alt') || el.querySelector?.('svg title')?.textContent || '';
    }
    return clean(t);
  }

  function describe(el, id) {
    const tag = el.localName;
    const role = el.getAttribute('role');
    let kind = role || tag;
    let extra = '';
    const label = labelOf(el);
    if (tag === 'a') {
      kind = 'link';
      const href = el.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:') && href !== '#') {
        let h = href;
        try {
          const u = new URL(href, location.href);
          h = u.origin === location.origin ? u.pathname + u.search : u.host + u.pathname;
        } catch (_) {}
        extra += ' →' + clean(h, 60);
      }
    } else if (tag === 'input') {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        kind = type;
        if (el.checked) extra += ' checked';
      } else if (type === 'submit' || type === 'button' || type === 'reset') {
        kind = 'button';
        return `[${id}]button ${q(clean(el.value || label))}${el.disabled ? ' disabled' : ''}`;
      } else {
        kind = 'input' + (type !== 'text' ? ':' + type : '');
        const v = type === 'password' ? (el.value ? '••••' : '') : isCardField(el) ? maskCardValue(el.value) : el.value;
        if (el.placeholder && el.placeholder !== label) extra += ' placeholder=' + q(clean(el.placeholder, 40));
        extra += ' value=' + q(clean(v, 60));
      }
    } else if (tag === 'textarea') {
      kind = 'textarea';
      extra += ' value=' + q(clean(el.value, 80));
    } else if (tag === 'select') {
      kind = 'select';
      const opts = Array.from(el.options);
      const sel = opts.filter((o) => o.selected).map((o) => clean(o.text, 40));
      extra += ' =' + q(sel.join(', '));
      const shown = opts.slice(0, 12).map((o) => clean(o.text, 30));
      extra += ' options:' + q(shown.join('|')) + (opts.length > 12 ? `(+${opts.length - 12})` : '');
    } else if (el.isContentEditable) {
      kind = 'editable';
    } else if (role === 'checkbox' || role === 'switch' || role === 'radio' || role === 'menuitemcheckbox') {
      if (el.getAttribute('aria-checked') === 'true') extra += ' checked';
    }
    if (el.getAttribute('aria-expanded') === 'true') extra += ' expanded';
    if (el.getAttribute('aria-selected') === 'true') extra += ' selected';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') extra += ' disabled';
    if (el.ownerDocument.activeElement === el) extra += ' focused';
    const lab = label && !(tag === 'select') ? ' ' + q(label) : (tag === 'select' && label ? ' ' + q(label) : '');
    return `[${id}]${kind}${lab}${extra}`;
  }

  function frameOffset(doc) {
    let x = 0, y = 0;
    let win = doc.defaultView;
    while (win && win !== window.top && win.frameElement) {
      const r = win.frameElement.getBoundingClientRect();
      x += r.left + (win.frameElement.clientLeft || 0);
      y += r.top + (win.frameElement.clientTop || 0);
      win = win.parent;
    }
    return { x, y };
  }

  // ---- snapshot -------------------------------------------------------------
  function snapshot(opts = {}) {
    const full = !!opts.full;
    const maxLines = opts.maxLines || 400;
    const vw = window.innerWidth, vh = window.innerHeight;
    const margin = full ? Infinity : vh * (opts.margin ?? 0.5);
    const lines = [];
    let above = 0, below = 0, truncated = 0;

    function inRange(r, off) {
      const top = r.top + off.y, bottom = r.bottom + off.y;
      if (bottom < -margin) { above++; return false; }
      if (top > vh + margin) { below++; return false; }
      return true;
    }

    function walk(root, parentPointer, off) {
      for (let node = root.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 3) {
          const t = node.nodeValue;
          if (t && t.trim().length > 1) {
            const p = node.parentElement;
            if (p && !p.__dsaInteractiveAncestor) textNode(node, p, off);
          }
          continue;
        }
        if (node.nodeType !== 1) continue;
        const el = node;
        if (el === hostEl || SKIP_TAGS.has(el.localName)) continue;
        let style;
        try { style = getComputedStyle(el); } catch (_) { continue; }
        if (style.display === 'none' || style.visibility === 'hidden' && !el.childElementCount) continue;
        if (el.localName === 'iframe' || el.localName === 'frame') {
          let d = null;
          try { d = el.contentDocument; } catch (_) {}
          if (d && d.body) {
            const r = el.getBoundingClientRect();
            if (r.width > 1 && r.height > 1) {
              const o2 = { x: off.x + r.left + el.clientLeft, y: off.y + r.top + el.clientTop };
              walk(d.body, false, o2);
            }
          } else if (el.getBoundingClientRect().width > 20) {
            lines.push({ id: null, t: `(iframe ${clean(el.src || el.title || '', 50)} — cross-origin, use screenshot+coordinates)` });
          }
          continue;
        }
        const pointer = style.cursor === 'pointer';
        let interactive = false;
        if (style.visibility !== 'hidden' && style.pointerEvents !== 'none') {
          interactive = isInteractive(el, style, parentPointer);
        }
        if (interactive) {
          const r = el.getBoundingClientRect();
          if (r.width >= 1 && r.height >= 1 && style.opacity !== '0' || (el.localName === 'input' && (el.type === 'checkbox' || el.type === 'radio'))) {
            if (r.width >= 1 && r.height >= 1 && inRange(r, off)) {
              if (lines.length < maxLines) {
                const id = idOf(el);
                lines.push({ id, t: describe(el, id) });
              } else truncated++;
            }
          }
          // children of an interactive element are part of its label, except nested interactives
          el.__dsaInteractiveAncestor = true;
          walkInteractiveChildren(el, off);
          continue;
        }
        // scrollable containers
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 100) {
          const r = el.getBoundingClientRect();
          if (inRange(r, off) && lines.length < maxLines) {
            const id = idOf(el);
            const pct = Math.round((el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)) * 100);
            lines.push({ id, t: `[${id}]scrollable ${pct}% (${Math.round(el.scrollHeight / el.clientHeight * 10) / 10} screens)` });
          }
        }
        const h = /^h[1-6]$/.test(el.localName);
        if (h) {
          const r = el.getBoundingClientRect();
          if (r.height > 0 && inRange(r, off)) {
            const t = clean(el.innerText, 120);
            if (t) {
              if (lines.length < maxLines) lines.push({ id: null, t: '#'.repeat(+el.localName[1]) + ' ' + t }); else truncated++;
              walkInteractiveChildren(el, off); // e.g. <h2><a href>…</a></h2> must stay clickable
              continue;
            }
          }
        }
        if (el.shadowRoot) walk(el.shadowRoot, pointer, off);
        walk(el, pointer, off);
      }
    }

    function walkInteractiveChildren(el, off) {
      // find nested interactive descendants (e.g. a button inside a clickable card)
      const all = el.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[contenteditable=true]');
      for (const c of all) {
        if (lines.length >= maxLines) { truncated++; continue; }
        const r = c.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const cs = getComputedStyle(c);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (c.localName === 'input' && c.type === 'hidden') continue;
        if (!inRange(r, off)) continue;
        const id = idOf(c);
        lines.push({ id, t: describe(c, id) });
      }
      delete el.__dsaInteractiveAncestor;
    }

    const seenText = new Set();
    function textNode(node, p, off) {
      // skip text inside interactive ancestors
      for (let a = p; a; a = a.parentElement) if (a.__dsaInteractiveAncestor) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      if (!inRangeText(r, off)) return;
      const t = clean(node.nodeValue);
      if (!t || seenText.has(t)) return;
      seenText.add(t);
      if (lines.length < maxLines) lines.push({ id: null, t });
      else truncated++;
    }
    function inRangeText(r, off) {
      const top = r.top + off.y, bottom = r.bottom + off.y;
      return !(bottom < -margin || top > vh + margin);
    }

    if (document.body) walk(document.body, false, { x: 0, y: 0 });

    // merge consecutive short text lines to save tokens
    const merged = [];
    for (const l of lines) {
      const prev = merged[merged.length - 1];
      if (l.id === null && prev && prev.id === null && !prev.t.startsWith('#') && !l.t.startsWith('#') && !prev.t.startsWith('(') &&
          prev.t.length + l.t.length < 160) {
        prev.t += ' · ' + l.t;
      } else merged.push({ ...l });
    }

    const se = document.scrollingElement || document.documentElement;
    const dialogs = document.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]');
    return {
      url: location.href,
      title: document.title,
      vw, vh,
      scrollY: Math.round(se.scrollTop),
      scrollH: Math.round(se.scrollHeight),
      above, below, truncated,
      dialog: dialogs.length > 0,
      lines: merged,
    };
  }

  // ---- geometry --------------------------------------------------------------
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // elementFromPoint stops at a shadow host: descend into open shadow roots
  function deepHit(doc, x, y) {
    let h = doc.elementFromPoint(x, y);
    while (h && h.shadowRoot) {
      const inner = h.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === h) break;
      h = inner;
    }
    return h;
  }
  // a contains b across shadow boundaries
  function holds(a, b) {
    for (let n = b; n; n = n.parentNode || n.host) if (n === a) return true;
    return false;
  }

  async function locate(id, opts = {}) {
    const el = getEl(id);
    if (!el) return { error: `element [${id}] not found (page changed) — use the ids from the latest state` };
    const doc = el.ownerDocument;
    let r = el.getBoundingClientRect();
    const off = frameOffset(doc);
    const vw = window.innerWidth, vh = window.innerHeight;
    const fully = r.top + off.y >= 0 && r.left + off.x >= 0 && r.bottom + off.y <= vh && r.right + off.x <= vw;
    if (!fully) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: opts.smooth ? 'smooth' : 'instant' });
      await sleep(opts.smooth ? 450 : 30);
      r = el.getBoundingClientRect();
    }
    const o2 = frameOffset(doc);
    const pts = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7], [0.15, 0.5]];
    let covered = null;
    for (const [fx, fy] of pts) {
      const lx = r.left + r.width * fx, ly = r.top + r.height * fy;
      const hit = deepHit(doc, lx, ly);
      if (!hit) continue;
      if (holds(el, hit) || holds(hit, el) || (el.labels && Array.from(el.labels).some((l) => holds(l, hit)))) {
        return { x: Math.round(lx + o2.x), y: Math.round(ly + o2.y), w: r.width, h: r.height, tag: el.localName };
      }
      if (!covered) covered = hit;
    }
    const cx = Math.round(r.left + r.width / 2 + o2.x), cy = Math.round(r.top + r.height / 2 + o2.y);
    const desc = covered ? clean((covered.localName + ' ' + (covered.id ? '#' + covered.id : '') + ' ' + (covered.innerText || '')), 60) : '';
    return { x: cx, y: cy, w: r.width, h: r.height, tag: el.localName, covered: desc || 'unknown', offscreen: cy < 0 || cy > vh };
  }

  function focusInfo(id) {
    const el = getEl(id);
    if (!el) return { error: `element [${id}] not found` };
    const secret = el.type === 'password' || isCardField(el);
    return { tag: el.localName, type: el.type || '', editable: el.isContentEditable, secret, value: secret ? '' : 'value' in el ? String(el.value).slice(0, 200) : el.innerText?.slice(0, 200) };
  }

  // what an action would touch — for the safety check before risky clicks / typing
  const CLICKABLE = 'a,button,input,select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[onclick]';
  function closestDeep(el, sel) {
    for (let n = el; n; n = n.parentElement || n.getRootNode?.().host) if (n.matches?.(sel)) return n;
    return el;
  }
  function inspectEl(el) {
    if (!el || el.nodeType !== 1) return null;
    const tag = el.localName;
    const type = (el.type || '').toLowerCase();
    const form = el.form || el.closest?.('form');
    const submit = (tag === 'button' && (type === 'submit' || (!el.getAttribute('type') && !!form))) || (tag === 'input' && (type === 'submit' || type === 'image'));
    let formSubmit = '';
    if (form) {
      const b = form.querySelector('button[type=submit],input[type=submit],button:not([type])');
      formSubmit = b ? clean(b.innerText || b.value || b.getAttribute('aria-label') || '', 80) : '';
    }
    const text = tag === 'input' && /^(submit|button|reset)$/.test(type) ? clean(el.value || labelOf(el), 120) : clean(labelOf(el), 120);
    return { tag, type, text, name: clean(el.getAttribute('aria-label') || el.getAttribute('title') || el.name || '', 80), submit, inForm: !!form,
      formSubmit, password: type === 'password', card: isCardField(el), href: tag === 'a' ? el.href : '' };
  }
  function inspect(id) { const el = getEl(id); return el ? inspectEl(closestDeep(el, CLICKABLE)) : null; }
  function inspectAt(x, y) { const h = deepHit(document, x, y); return h ? inspectEl(closestDeep(h, CLICKABLE)) : null; }
  function inspectFocus() {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a && a !== document.body ? inspectEl(a) : null;
  }

  function selectOption(id, value) {
    const el = getEl(id);
    if (!el) return { error: `element [${id}] not found` };
    if (el.localName !== 'select') return { error: `[${id}] is not a <select>; click it and choose the option instead` };
    const want = String(value).toLowerCase().trim();
    const opts = Array.from(el.options);
    const opt = opts.find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want) ||
      opts.find((o) => o.text.toLowerCase().includes(want));
    if (!opt) return { error: `no option matching ${q(value)}; options: ${opts.slice(0, 30).map((o) => o.text.trim()).join(' | ')}` };
    el.focus();
    el.value = opt.value;
    opt.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, selected: opt.text.trim() };
  }

  function clearField(id) {
    const el = getEl(id);
    if (!el) return { error: `element [${id}] not found` };
    el.focus();
    if ('value' in el && (el.localName === 'input' || el.localName === 'textarea')) {
      if (el.select) el.select();
    } else if (el.isContentEditable) {
      const sel = el.ownerDocument.getSelection();
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return { ok: true };
  }

  function scrollBy(id, dx, dy, smooth) {
    let target = id ? getEl(id) : null;
    if (id && !target) return { error: `element [${id}] not found` };
    const se = document.scrollingElement || document.documentElement;
    const t = target || se;
    const before = t === se ? se.scrollTop : t.scrollTop;
    t.scrollBy({ left: dx, top: dy, behavior: smooth ? 'smooth' : 'instant' });
    return { ok: true, before };
  }

  function scrollInfo(id) {
    const se = document.scrollingElement || document.documentElement;
    const t = id ? getEl(id) : se;
    if (!t) return null;
    return { top: Math.round(t.scrollTop), max: Math.round(t.scrollHeight - t.clientHeight) };
  }

  // ---- read ----------------------------------------------------------------
  function readText(opts = {}) {
    let root = document.body;
    if (opts.selector) {
      root = document.querySelector(opts.selector);
      if (!root) return { error: `selector ${q(opts.selector)} matched nothing` };
    }
    if (opts.id) {
      root = getEl(opts.id);
      if (!root) return { error: `element [${opts.id}] not found` };
    }
    let text = maskCards((root.innerText || root.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim());
    if (opts.find) {
      const needle = String(opts.find).toLowerCase();
      const ls = text.split('\n');
      const hits = [];
      for (let i = 0; i < ls.length && hits.length < 40; i++) {
        if (ls[i].toLowerCase().includes(needle)) {
          hits.push(ls.slice(Math.max(0, i - 1), i + 2).join(' ⏎ ').slice(0, 300));
        }
      }
      return { total: text.length, matches: hits.length, text: hits.join('\n---\n') || '(no matches)' };
    }
    const offset = opts.offset || 0;
    const max = opts.max_chars || 3000;
    const part = text.slice(offset, offset + max);
    return { total: text.length, offset, text: part, more: offset + max < text.length };
  }

  function waitForText(text, timeout) {
    const needle = String(text).toLowerCase();
    const has = () => (document.body?.innerText || '').toLowerCase().includes(needle);
    if (has()) return Promise.resolve({ ok: true });
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (has()) { clearInterval(iv); resolve({ ok: true, ms: Date.now() - t0 }); }
        else if (Date.now() - t0 > timeout) { clearInterval(iv); resolve({ ok: false, error: `text ${q(text)} did not appear in ${timeout}ms` }); }
      }, 100);
    });
  }

  // resolve when the DOM has been quiet for `quiet` ms (or after `max` ms)
  function waitQuiet(quiet = 300, max = 2500) {
    return new Promise((resolve) => {
      if (!document.body) return resolve(false);
      let timer = null;
      const t0 = Date.now();
      const done = (v) => { obs.disconnect(); clearTimeout(timer); clearTimeout(hard); resolve(v); };
      const obs = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(() => done(true), quiet);
      });
      obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      timer = setTimeout(() => done(true), quiet);
      const hard = setTimeout(() => done(Date.now() - t0 >= max ? 'timeout' : true), max);
    });
  }

  // ---- overlay: cursor, frame, marks --------------------------------------
  let shadow = null, cursorEl = null, frameEl = null, marksEl = null, coversEl = null, lastMouse = null;
  function ensureOverlay() {
    if (hostEl && hostEl.isConnected) return;
    document.querySelectorAll('dsa-overlay').forEach((n) => n.remove()); // left by an older copy of this script
    hostEl = document.createElement('dsa-overlay');
    hostEl.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    shadow = hostEl.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .frame{position:fixed;inset:0;pointer-events:none;overflow:hidden;padding:3px;opacity:0;transition:opacity .45s cubic-bezier(.22,1,.36,1);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
      .frame::before{content:'';position:absolute;left:50%;top:50%;width:150vmax;height:150vmax;margin:-75vmax 0 0 -75vmax;background:conic-gradient(#4f8bff,#8b6bff,#e46bc0,#ff9f5a,#4f8bff);animation:spin 4s linear infinite paused}
      .frame.on{opacity:1}
      .frame.on::before{animation-play-state:running}
      @keyframes spin{to{transform:rotate(360deg)}}
      @media (prefers-reduced-motion:reduce){.frame::before{animation:none}}
      .cursor{position:fixed;left:0;top:0;width:24px;height:24px;transform:translate(-100px,-100px);opacity:0;transition:opacity .2s;filter:drop-shadow(0 2px 4px rgba(20,10,60,.35))}
      .cursor.on{opacity:1}
      .ripple{position:fixed;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid #7b5cff;animation:rip .5s cubic-bezier(.22,1,.36,1) forwards}
      @keyframes rip{from{transform:scale(.3);opacity:1}to{transform:scale(1.7);opacity:0}}
      .mark{position:fixed;font:600 11px/13px ui-monospace,Menlo,monospace;color:#fff;background:#e5484d;padding:0 3px;border-radius:3px;white-space:nowrap}
      .box{position:fixed;border:1.5px solid rgba(229,72,77,.8);border-radius:2px}
      .cover{position:fixed;background:#8e8e96;border-radius:3px}
      .typing{position:fixed;font:500 12px system-ui;color:#fff;background:#7b5cff;padding:2px 7px;border-radius:7px;transform:translate(14px,18px);white-space:nowrap}
    </style>
    <div class="frame"></div><div class="marks"></div><div class="covers"></div>
    <svg class="cursor" viewBox="0 0 24 24"><defs><linearGradient id="nvg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f8bff"/><stop offset=".6" stop-color="#7b5cff"/><stop offset="1" stop-color="#c25ad8"/></linearGradient></defs><path d="M4 2.5l15.5 9.2-6.6 1.5 3.9 7.3-3 1.6-3.9-7.4-5 4.6z" fill="url(#nvg)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    frameEl = shadow.querySelector('.frame');
    cursorEl = shadow.querySelector('.cursor');
    marksEl = shadow.querySelector('.marks');
    coversEl = shadow.querySelector('.covers');
    (document.body || document.documentElement).appendChild(hostEl);
  }

  function moveCursor(x, y) {
    lastMouse = { x, y };
    if (cursorEl) cursorEl.style.transform = `translate(${x - 3}px,${y - 2}px)`;
  }
  // The visible cursor follows the real (CDP-dispatched) mouse events.
  window.addEventListener('mousemove', (e) => { if (cursorEl?.classList.contains('on')) moveCursor(e.clientX, e.clientY); }, { capture: true, passive: true });
  window.addEventListener('mousedown', (e) => {
    if (!cursorEl?.classList.contains('on')) return;
    const r = document.createElement('div');
    r.className = 'ripple';
    r.style.left = e.clientX + 'px';
    r.style.top = e.clientY + 'px';
    shadow.appendChild(r);
    setTimeout(() => r.remove(), 500);
  }, { capture: true, passive: true });

  function setActive(on, cursor, pos) {
    ensureOverlay();
    if (pos && typeof pos.x === 'number') moveCursor(pos.x, pos.y);
    frameEl.classList.toggle('on', !!on);
    cursorEl.classList.toggle('on', !!(on && cursor));
    if (on && cursor && !lastMouse) moveCursor(window.innerWidth / 2, window.innerHeight / 2);
    if (!on) clearMarks();
    return { ok: true, mouse: lastMouse };
  }

  function showMarks() {
    ensureOverlay();
    marksEl.innerHTML = '';
    const vw = window.innerWidth, vh = window.innerHeight;
    let n = 0;
    for (const [id, ref] of byId) {
      const el = ref.deref();
      if (!el || !el.isConnected) continue;
      const off = frameOffset(el.ownerDocument);
      const r = el.getBoundingClientRect();
      const x = r.left + off.x, y = r.top + off.y;
      if (r.width < 1 || y + r.height < 0 || y > vh || x + r.width < 0 || x > vw) continue;
      const b = document.createElement('div');
      b.className = 'box';
      b.style.cssText = `left:${x}px;top:${y}px;width:${r.width}px;height:${r.height}px`;
      const m = document.createElement('div');
      m.className = 'mark';
      m.textContent = id;
      m.style.cssText = `left:${Math.max(0, x)}px;top:${Math.max(0, y - 12)}px`;
      marksEl.append(b, m);
      if (++n > 250) break;
    }
    return { ok: true, n };
  }
  function clearMarks() { if (marksEl) marksEl.innerHTML = ''; return { ok: true }; }

  // password and card fields, also in open shadow roots and same-origin frames
  function secretFields() {
    const out = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('input,textarea')) if (el.type === 'password' || isCardField(el)) out.push(el);
      for (const f of root.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) walk(f.contentDocument); } catch (_) {} }
      for (const h of root.querySelectorAll('*')) if (h.shadowRoot) walk(h.shadowRoot);
    };
    walk(document);
    return out;
  }
  // fields whose values are cut out of run_js results: passwords, card numbers, CVC
  // (not expiry, card type or holder name: those are ordinary words and dates)
  function isSecretValueField(el) {
    if (el.type === 'password') return true;
    const ac = acTokens(el);
    if (ac.includes('cc-number') || ac.includes('cc-csc')) return true;
    if (ac.some((t) => t.startsWith('cc-'))) return false;
    return CARD_RE.test([el.name, el.id, el.getAttribute?.('placeholder'), el.getAttribute?.('aria-label')].filter(Boolean).join(' '));
  }
  function secretValues() {
    const vals = new Set();
    for (const el of secretFields()) {
      if (!isSecretValueField(el)) continue;
      const v = String(el.value || '').trim();
      if (v.length < 3) continue;
      vals.add(v);
      const d = v.replace(/\D/g, '');
      if (d.length >= 12 && d !== v) vals.add(d); // a card number typed with spaces
    }
    return [...vals];
  }
  // While a screenshot is taken: card fields are drawn as dots (password fields already are) and
  // card numbers in the page text are covered by boxes in our overlay (the page DOM is not touched)
  const hiddenSecrets = new Map();
  // every rendered text node of a root, joined, so a number split over several spans
  // ("4111" "1111" …) is still found; covers sit in the top viewport (frame offsets added)
  const NO_TEXT = new Set(['script', 'style', 'noscript', 'template', 'textarea']);
  function coverRoot(root, off, vw, vh) {
    const nodes = [], starts = [];
    let text = '';
    const walker = (root.ownerDocument || root).createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (NO_TEXT.has(n.parentElement?.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let t = walker.nextNode(); t; t = walker.nextNode()) { nodes.push(t); starts.push(text.length); text += t.nodeValue; }
    if (!/\d{4}/.test(text)) return 0;
    // offset in the joined text -> [node, offset in it]
    const at = (pos, end) => {
      let lo = 0, hi = nodes.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] < pos || (!end && starts[mid] === pos)) lo = mid; else hi = mid - 1; }
      return [nodes[lo], pos - starts[lo]];
    };
    // numbers inside one text node ("Card" + "4111 1111 …" in the next element must not hide it),
    // and in the joined text for numbers split over spans
    const CARD = /(?<!\d)\d(?:[\s\u00a0\u2009\u202f-]{0,8}\d){12,18}(?!\d)/g;
    const found = new Map();
    const take = (s, base) => {
      for (const m of s.matchAll(CARD)) {
        const d = m[0].replace(/\D/g, '');
        if (d.length >= 13 && d.length <= 19 && luhn(d)) found.set(base + m.index + ':' + m[0].length, [base + m.index, base + m.index + m[0].length]);
      }
    };
    nodes.forEach((t, i) => { if (/\d{4}/.test(t.nodeValue)) take(t.nodeValue, starts[i]); });
    take(text, 0);
    let n = 0;
    for (const [a, b] of found.values()) {
      const range = (root.ownerDocument || root).createRange();
      range.setStart(...at(a, false));
      range.setEnd(...at(b, true));
      for (const r of range.getClientRects()) {
        const x = r.left + off.x, y = r.top + off.y;
        if (r.width < 1 || y + r.height < 0 || y > vh || x + r.width < 0 || x > vw) continue;
        const c = document.createElement('div');
        c.className = 'cover';
        c.style.cssText = `left:${x - 1}px;top:${y - 1}px;width:${r.width + 2}px;height:${r.height + 2}px`;
        coversEl.appendChild(c);
        if (++n > COVER_MAX) return n;
      }
    }
    return n;
  }
  const COVER_MAX = 1000;
  // card forms of payment providers live in cross-origin frames we can't read: cover them whole
  const PAY_FRAME = /(^|\.)(stripe\.com|stripe\.network|adyen\.com|braintreegateway\.com|braintree-api\.com|checkout\.com|paypal\.com|squareup\.com|squarecdn\.com|recurly\.com|chargebee\.com|razorpay\.com|mollie\.com|klarna\.com|paddle\.com|worldpay\.com|authorize\.net|cardinalcommerce\.com|cloudpayments\.ru|yoomoney\.ru|yookassa\.ru|tinkoff\.ru|tbank\.ru)$/i;
  function coverFrame(f, off, vw, vh) {
    let host = '';
    try { host = new URL(f.src, location.href).hostname; } catch (_) { return 0; }
    if (!PAY_FRAME.test(host)) return 0;
    const r = f.getBoundingClientRect();
    const x = r.left + off.x, y = r.top + off.y;
    if (r.width < 1 || r.height < 1 || y + r.height < 0 || y > vh || x + r.width < 0 || x > vw) return 0;
    const c = document.createElement('div');
    c.className = 'cover';
    c.style.cssText = `left:${x}px;top:${y}px;width:${r.width}px;height:${r.height}px`;
    coversEl.appendChild(c);
    return 1;
  }
  function coverCardText() {
    ensureOverlay();
    coversEl.innerHTML = '';
    const vw = window.innerWidth, vh = window.innerHeight;
    let n = 0;
    const walk = (root, off) => {
      n += coverRoot(root, off, vw, vh);
      for (const h of root.querySelectorAll('*')) if (h.shadowRoot) walk(h.shadowRoot, off);
      for (const f of root.querySelectorAll('iframe,frame')) {
        let doc = null;
        try { doc = f.contentDocument; } catch (_) {}
        if (doc?.body) walk(doc.body, frameOffset(doc));
        else n += coverFrame(f, off, vw, vh);
      }
    };
    if (document.body) walk(document.body, { x: 0, y: 0 });
    return n;
  }
  function topLayerWithCards() {
    let tops = [];
    try { tops = [...document.querySelectorAll(':modal, :popover-open')]; } catch (_) {}
    if (document.fullscreenElement) tops.push(document.fullscreenElement);
    if (!tops.length) return false;
    const fields = secretFields();
    return tops.some((t) => fields.some((f) => t.contains(f))
      || [...t.querySelectorAll('iframe,frame')].some((f) => { try { return PAY_FRAME.test(new URL(f.src, location.href).hostname); } catch (_) { return false; } })
      || maskCards(t.innerText || '') !== (t.innerText || ''));
  }
  let unhideTimer = 0;
  function hideSecrets(on) {
    const P = '-webkit-text-security';
    clearTimeout(unhideTimer);
    if (on) {
      // the panel normally undoes this right after the capture; if it closed meanwhile, undo it here
      unhideTimer = setTimeout(() => hideSecrets(false), 15000);
      for (const el of secretFields()) {
        if (el.type === 'password' || hiddenSecrets.has(el)) continue;
        hiddenSecrets.set(el, [el.style.getPropertyValue(P), el.style.getPropertyPriority(P)]);
        el.style.setProperty(P, 'disc', 'important');
      }
      const text = coverCardText();
      // too many to cover, or card data in the top layer (above our overlay): no screenshot
      const top = topLayerWithCards();
      return { ok: text <= COVER_MAX && !top, fields: hiddenSecrets.size, text, top };
    }
    for (const [el, [v, prio]] of hiddenSecrets) { if (v) el.style.setProperty(P, v, prio); else el.style.removeProperty(P); }
    hiddenSecrets.clear();
    if (coversEl) coversEl.innerHTML = '';
    return { ok: true };
  }

  window.__dsa = {
    v: 4, snapshot, locate, focusInfo, inspect, inspectAt, inspectFocus, selectOption, clearField, scrollBy, scrollInfo, readText,
    waitForText, waitQuiet, setActive, showMarks, clearMarks, moveCursor, secretValues, hideSecrets,
    mouse: () => lastMouse,
  };
})();
