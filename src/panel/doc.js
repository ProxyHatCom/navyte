// Document page: a long answer or report of the agent, rendered, editable (markdown + live preview),
// saved back to IndexedDB, exported as DOCX / PDF (print) / MD / HTML / TXT.
import { parse, toHtml, toText, esc } from './markdown.js';
import { toDocx } from './docx.js';
import { get, update } from './store.js';
import { t, setLang, applyDom, getLang } from './i18n.js';
import { icon } from './icons.js';

const $ = (s) => document.querySelector(s);
const id = new URLSearchParams(location.search).get('id');
const view = $('#view'), src = $('#src'), title = $('#title'), saved = $('#saved');
const media = matchMedia('(prefers-color-scheme: dark)');
let settings = {};
let doc = null;

function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme !== 'light' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
media.addEventListener('change', applyTheme);

const render = () => { view.innerHTML = toHtml(parse(doc.md)); };

let saveTimer = null;
async function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  doc.updated = Date.now();
  try {
    if (await update('docs', doc)) saved.textContent = t('docSaved');
    else { // its chat was deleted meanwhile: what is on screen can still be copied or downloaded
      if (document.body.classList.contains('editing')) setEditing(false);
      $('#editBtn').disabled = true; title.readOnly = true;
      saved.textContent = t('docMissing');
    }
  } catch (e) { saved.textContent = e.message; }
}
function save() {
  saved.textContent = t('docSaving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}
// closing the tab right after typing must not lose the edit
const flush = () => { if (saveTimer) saveNow(); };
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

let renderTimer = null;
src.addEventListener('input', () => {
  doc.md = src.value;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 120);
  save();
});
title.addEventListener('input', () => { doc.title = title.value.trim() || t('docUntitled'); document.title = doc.title; save(); });
title.addEventListener('keydown', (e) => { if (e.key === 'Enter') title.blur(); });

function setEditing(on) {
  document.body.classList.toggle('editing', on);
  src.hidden = !on;
  $('#editLbl').textContent = t(on ? 'docDone' : 'docEdit');
  if (on) { src.value = doc.md; src.focus({ preventScroll: true }); src.setSelectionRange(0, 0); src.scrollTop = 0; } else render();
}
$('#editBtn').onclick = () => setEditing(!document.body.classList.contains('editing'));

$('#copyBtn').onclick = async (e) => {
  const btn = e.currentTarget;
  await navigator.clipboard.writeText(doc.md);
  btn.innerHTML = icon('check');
  setTimeout(() => { $('#copyBtn').innerHTML = icon('copy'); }, 1500);
};

// ---- export ------------------------------------------------------------------------------
const slug = () => String(doc.title || 'document').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'document';
function download(ext, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${slug()}.${ext}` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function exportAs(f) {
  const tree = parse(doc.md);
  if (f === 'md') return download('md', doc.md, 'text/markdown;charset=utf-8');
  if (f === 'txt') return download('txt', toText(tree), 'text/plain;charset=utf-8');
  if (f === 'docx') return download('docx', toDocx(tree, { title: doc.title, lang: getLang() === 'ru' ? 'ru-RU' : 'en-US' }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (f === 'html') {
    const css = await fetch('doc.css').then((r) => r.text()).catch(() => '');
    const html = `<!DOCTYPE html>\n<html lang="${getLang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(doc.title)}</title><style>${css}\nbody{margin:0}.doc-wrap{max-width:820px;margin:0 auto;padding:36px 28px 64px}</style></head><body class="docpage"><main class="doc-wrap"><article class="doc">${toHtml(tree)}</article></main></body></html>\n`;
    return download('html', html, 'text/html;charset=utf-8');
  }
  if (f === 'pdf') {
    if (document.body.classList.contains('editing')) setEditing(false);
    setTimeout(() => window.print(), 50); // Chrome's print dialog: "Save as PDF"
  }
}

const dlBtn = $('#dlBtn'), dlMenu = $('#dlMenu');
const closeMenu = () => { dlMenu.hidden = true; dlBtn.setAttribute('aria-expanded', 'false'); };
dlBtn.onclick = (e) => {
  e.stopPropagation();
  const open = dlMenu.hidden;
  dlMenu.hidden = !open;
  dlBtn.setAttribute('aria-expanded', String(open));
  if (open) dlMenu.querySelector('.mi')?.focus();
};
dlMenu.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; closeMenu(); exportAs(b.dataset.f); });
document.addEventListener('click', (e) => { if (!dlMenu.hidden && !e.target.closest('.dl')) closeMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !dlMenu.hidden) { closeMenu(); dlBtn.focus(); }
});

// ---- init --------------------------------------------------------------------------------
(async () => {
  ({ settings = {} } = await chrome.storage.local.get('settings'));
  applyTheme();
  setLang(settings.lang);
  document.documentElement.lang = getLang();
  applyDom();
  document.querySelectorAll('[data-icon]').forEach((el) => { if (!el.firstElementChild) el.innerHTML = icon(el.dataset.icon); });
  doc = id ? await get('docs', id).catch(() => null) : null;
  if (!doc) {
    view.innerHTML = `<p class="doc-missing">${esc(t('docMissing'))}</p>`;
    for (const b of ['#editBtn', '#copyBtn', '#dlBtn']) $(b).disabled = true;
    title.disabled = true;
    return;
  }
  title.value = doc.title;
  document.title = doc.title;
  render();
  if (new URLSearchParams(location.search).get('edit')) setEditing(true);
})();
