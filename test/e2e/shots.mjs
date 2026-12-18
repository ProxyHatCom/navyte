// Screenshots of the side panel for design review and the README.
//   node test/e2e/shots.mjs <outDir> [--run] [--ru] [--confirm]
//   --run: one real task (DeepSeek key, ~$0.001); --ru: that task in Russian; --confirm: the safety card on a checkout page
//   --report: a report task (long answer → document chip + follow-ups), then the document page
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtures = path.join(root, 'test/e2e/fixtures');
const out = path.resolve(process.argv[2] || 'shots');
const doRun = process.argv.includes('--run');
const runLang = process.argv.includes('--ru') ? 'ru' : 'en';
fs.mkdirSync(out, { recursive: true });

function loadKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  const f = process.env.DEEPSEEK_ENV || path.join(os.homedir(), '.config/deepseek/deepseek.env');
  const m = fs.readFileSync(f, 'utf8').match(/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=\s*["']?([^"'\s]+)/m);
  return m ? m[1] : '';
}
function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  for (const d of fs.readdirSync(base).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const p = path.join(base, d, 'chrome-linux64/chrome');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Chromium not found');
}

const server = http.createServer((req, res) => {
  const p = path.join(fixtures, path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, ''));
  if (!p.startsWith(fixtures) || !fs.statSync(p, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const userDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'nv-shots-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: findChromium(), headless: false,
  args: ['--headless=new', `--disable-extensions-except=${root}`, `--load-extension=${root}`, '--window-size=1280,900', '--force-device-scale-factor=2'],
  viewport: null,
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 10000 });
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
await page.goto(origin + '/form.html');
const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, origin + '/form.html');
const panelUrl = `chrome-extension://${extId}/src/panel/index.html?tab=${tabId}`;

const errors = [];
async function openPanel(settings, theme = 'light', lang = 'en') {
  await sw.evaluate(async (s) => chrome.storage.local.set({ settings: s }), { ...settings, theme, lang });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.setViewportSize({ width: 400, height: 760 });
  await p.goto(panelUrl);
  await p.waitForTimeout(500);
  return p;
}
const shot = async (p, name) => { await p.waitForTimeout(450); await p.screenshot({ path: path.join(out, name + '.png') }); console.log('shot', name); };

const key = loadKey();
const profile = { id: 'p1', provider: 'deepseek', name: '', baseUrl: 'https://api.deepseek.com', apiKey: key || 'sk-demo', model: 'deepseek-flash', vision: 'auto', thinking: '', prices: null, maxTokens: null };
const withModel = { profiles: [profile, { id: 'p2', provider: 'ollama', name: 'Qwen local', baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'qwen3-vl:2b', vision: 'auto' }], profileId: 'p1', mode: 'fast', effort: 'low', safety: 'ask' };

for (const theme of ['light', 'dark']) {
  let p = await openPanel({}, theme);
  await shot(p, `${theme}-welcome`);
  await p.click('#welcomeProviders [data-p=deepseek]');
  await shot(p, `${theme}-profile`);
  await p.close();
  p = await openPanel(withModel, theme);
  await shot(p, `${theme}-empty`);
  await p.click('#modelBtn');
  await shot(p, `${theme}-model-menu`);
  await p.keyboard.press('Escape');
  await p.click('#modeBtn');
  await shot(p, `${theme}-mode-menu`);
  await p.keyboard.press('Escape');
  await p.click('#setBtn');
  await shot(p, `${theme}-settings`);
  await p.close();
}

if (doRun && key) {
  for (const theme of ['dark', 'light']) {
    const p = await openPanel({ ...withModel, safety: 'auto' }, theme, runLang);
    await p.fill('#input', runLang === 'ru'
      ? 'Заполни форму регистрации: имя Ivan Petrov, email ivan@example.com, страна United Arab Emirates, согласись с условиями и создай аккаунт.'
      : 'Sign up on this form: name Ivan Petrov, email ivan@example.com, country United Arab Emirates, accept the terms and create the account.');
    await p.click('#sendBtn');
    await p.waitForTimeout(2500);
    await shot(p, `${theme}-running`);
    await p.waitForSelector('.answer', { timeout: 120000 });
    await p.waitForTimeout(1200);
    await shot(p, `${theme}-done`);
    await p.click('.run .act-head');
    await shot(p, `${theme}-done-open`);
    await p.click('#histBtn');
    await shot(p, `${theme}-history`);
    await p.close();
    await page.reload();
  }
}

if (process.argv.includes('--confirm') && key) {
  await page.goto(origin + '/checkout.html');
  const cid = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, origin + '/checkout.html');
  for (const theme of ['light', 'dark']) {
    await sw.evaluate(async (s) => chrome.storage.local.set({ settings: s }), { ...withModel, safety: 'ask', theme, lang: 'en' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setViewportSize({ width: 400, height: 760 });
    await p.goto(`chrome-extension://${extId}/src/panel/index.html?tab=${cid}`);
    await p.fill('#input', 'Pay for the order with the Pay button.');
    await p.click('#sendBtn');
    await p.waitForSelector('.card.confirm', { timeout: 120000 });
    await shot(p, `${theme}-confirm`);
    await p.click('.card.confirm button[data-a=deny]');
    await p.waitForSelector('.answer', { timeout: 120000 });
    await shot(p, `${theme}-denied`);
    await p.close();
  }
}

if (process.argv.includes('--report') && key) {
  await page.goto(origin + '/products.html');
  const rid = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, origin + '/products.html');
  for (const theme of ['light', 'dark']) {
    await sw.evaluate(async (s) => chrome.storage.local.set({ settings: s }), { ...withModel, safety: 'auto', theme, lang: runLang });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setViewportSize({ width: 400, height: 760 });
    await p.goto(`chrome-extension://${extId}/src/panel/index.html?tab=${rid}`);
    await p.fill('#input', runLang === 'ru'
      ? 'Сделай отчёт по всем ноутбукам на странице: таблица с названием, ценой и весом, отсортированная по цене, и короткий вывод.'
      : 'Make a report of all laptops on this page: a table with name, price and weight sorted by price, and a short conclusion.');
    await p.click('#sendBtn');
    await p.waitForSelector('.answer', { timeout: 120000 });
    await p.waitForTimeout(1500);
    await shot(p, `${theme}-report`);
    const chip = await p.$('.answer .doc-chip');
    if (chip) {
      const [doc] = await Promise.all([ctx.waitForEvent('page', { predicate: (x) => x.url().includes('/doc.html') }), chip.click()]);
      await doc.setViewportSize({ width: 1100, height: 800 });
      await doc.waitForSelector('#view h1, #view table');
      await shot(doc, `${theme}-doc`);
      await doc.click('#editBtn');
      await shot(doc, `${theme}-doc-edit`);
      await doc.click('#editBtn');
      await doc.click('#dlBtn');
      await shot(doc, `${theme}-doc-download`);
      await doc.close();
    }
    await p.close();
  }
}

console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await ctx.close();
server.close();
fs.rmSync(userDir, { recursive: true, force: true });
