// The side panel shows a short answer; anything long becomes a document the user opens in a tab.
import { preview, titleOf } from './markdown.js';

export const LONG = { chars: 700, lines: 8 };

const isLong = (s) => s.length > LONG.chars || s.split('\n').filter((l) => l.trim()).length > LONG.lines;

// done's {result, report, next} (or a plain-text final answer) → what the panel shows
export function shapeAnswer({ result, report, next } = {}, { untitled = 'Document' } = {}) {
  let text = String(result ?? '').trim();
  let doc = typeof report === 'string' && report.trim() ? report.trim() : null;
  if (isLong(text)) {
    doc = doc ? `${text}\n\n---\n\n${doc}` : text; // the full answer must stay reachable
    text = preview(text, 240);
  }
  if (!text && doc) text = preview(doc, 240);
  const suggestions = (Array.isArray(next) ? next : [])
    .map((s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 140))
    .filter(Boolean)
    .slice(0, 2);
  return { text, doc, docTitle: doc ? titleOf(doc, untitled) : null, next: suggestions };
}
