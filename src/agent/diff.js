// Page-state rendering and diffing: the model gets the full state once, then only changes.

export function header(s) {
  const pct = s.scrollH > s.vh ? Math.round((s.scrollY / Math.max(1, s.scrollH - s.vh)) * 100) : 0;
  const screens = Math.round((s.scrollH / Math.max(1, s.vh)) * 10) / 10;
  let h = `URL: ${s.url}\nTitle: ${s.title}\nViewport ${s.vw}x${s.vh}, scroll ${pct}% of ${screens} screens`;
  if (s.dialog) h += ', a dialog/modal is open';
  return h;
}

export function footer(s) {
  const parts = [];
  if (s.above) parts.push(`${s.above} elements above`);
  if (s.below) parts.push(`${s.below} elements below`);
  if (s.truncated) parts.push(`${s.truncated} more not listed`);
  return parts.length ? `(${parts.join(', ')} — scroll, or call state with full=true)` : '';
}

export function renderFull(s) {
  const body = s.lines.map((l) => l.t).join('\n');
  const f = footer(s);
  return `${header(s)}\n${body || '(no visible content)'}${f ? '\n' + f : ''}`;
}

// Returns { text, full } — full=true when a complete state was sent.
export function renderDiff(prev, next) {
  if (!prev || prev.url !== next.url) return { text: 'PAGE STATE:\n' + renderFull(next), full: true };
  const prevKeys = new Set(prev.lines.map((l) => l.t));
  const nextKeys = new Set(next.lines.map((l) => l.t));
  const added = next.lines.filter((l) => !prevKeys.has(l.t));
  const removed = prev.lines.filter((l) => !nextKeys.has(l.t));
  const changes = added.length + removed.length;
  // a big change costs more as a diff than as a fresh state
  if (changes > Math.max(12, next.lines.length * 0.5)) return { text: 'PAGE STATE:\n' + renderFull(next), full: true };
  const headChanged = prev.title !== next.title || prev.scrollY !== next.scrollY || prev.dialog !== next.dialog ||
    prev.above !== next.above || prev.below !== next.below;
  if (!changes && !headChanged) return { text: 'PAGE: no visible change.', full: false };
  let out = 'PAGE CHANGES since last state:';
  if (headChanged) out += '\n' + header(next).split('\n').slice(1).join('\n');
  // removed elements: ids only when the same id came back changed
  const addedIds = new Set(added.filter((l) => l.id).map((l) => l.id));
  const gone = removed.filter((l) => !(l.id && addedIds.has(l.id)));
  if (gone.length) out += '\n- ' + gone.map((l) => (l.id ? `[${l.id}]` : l.t.slice(0, 40))).join(', ');
  for (const l of added) out += '\n+ ' + l.t;
  const f = footer(next);
  if (f && headChanged) out += '\n' + f;
  return { text: out, full: false };
}
