// Records the README demo: the site on the left, the side panel on the right, one real task in Human mode.
//   node test/e2e/demo.mjs <outDir>   → <outDir>/frames/NNNN.png (site and panel side by side, FPS frames a second)
// DeepSeek key, ~$0.001. Then make a GIF with ffmpeg (see the end of this file).
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtures = path.join(root, 'test/e2e/fixtures');
const out = path.resolve(process.argv[2] || 'demo');
fs.mkdirSync(out, { recursive: true });
const W = 880, PW = 400, H = 760;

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

const userDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'nv-demo-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: findChromium(), headless: false,
  args: ['--headless=new', `--disable-extensions-except=${root}`, `--load-extension=${root}`, `--window-size=${W + 200},${H + 300}`],
  viewport: { width: W, height: H },
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 10000 });
const extId = new URL(sw.url()).host;
const key = loadKey();
await sw.evaluate(async (s) => chrome.storage.local.set({ settings: s }), {
  profiles: [{ id: 'p1', provider: 'deepseek', name: '', baseUrl: 'https://api.deepseek.com', apiKey: key, model: 'deepseek-flash', vision: 'auto', thinking: '', prices: null, maxTokens: null }],
  profileId: 'p1', mode: 'human', effort: 'low', humanSpeed: 2, safety: 'ask', theme: 'light', lang: 'en',
});
for (const p of ctx.pages()) await p.close();
const page = await ctx.newPage();
await page.setViewportSize({ width: W, height: H });
await page.goto(origin + '/demo.html');
const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, origin + '/demo.html');
const panel = await ctx.newPage();
await panel.setViewportSize({ width: PW, height: H });
await panel.goto(`chrome-extension://${extId}/src/panel/index.html?tab=${tabId}`);
await panel.waitForTimeout(1200);
// frames: screenshots of both pages, joined side by side in a blank page
const FPS = 8;
const frames = path.join(out, 'frames');
fs.rmSync(frames, { recursive: true, force: true });
fs.mkdirSync(frames);
const joiner = await chromium.launch({ executablePath: findChromium() });
const jp = await joiner.newPage({ viewport: { width: W + PW, height: H } });
await jp.setContent(`<body style="margin:0;display:flex;background:#fff"><img id="a" style="width:${W}px;height:${H}px"><img id="b" style="width:${PW}px;height:${H}px;box-shadow:-1px 0 0 #d9d9e0"></body>`);
let recording = true, n = 0;
const tRec = Date.now();
const recorder = (async () => {
  while (recording) {
    const t = Date.now();
    const [a, b] = await Promise.all([page.screenshot({ type: 'jpeg', quality: 92 }), panel.screenshot({ type: 'jpeg', quality: 92 })]).catch(() => []);
    if (a && b) {
      await jp.evaluate(([x, y]) => Promise.all([['a', x], ['b', y]].map(([id, src]) => new Promise((r) => { const i = document.getElementById(id); i.onload = r; i.src = src; }))),
        ['data:image/jpeg;base64,' + a.toString('base64'), 'data:image/jpeg;base64,' + b.toString('base64')]);
      await jp.screenshot({ path: path.join(frames, String(n++).padStart(4, '0') + '.png') });
    }
    await new Promise((r) => setTimeout(r, Math.max(0, 1000 / FPS - (Date.now() - t))));
  }
})();
await panel.click('#input');
await panel.keyboard.type('Create a workspace for Maya Chen, maya@example.com, team of 2–10, Team plan. Accept the terms.', { delay: 18 });
await panel.waitForTimeout(400);
await panel.click('#sendBtn');
await panel.waitForSelector('.answer', { timeout: 180000 });
await panel.waitForTimeout(3000);
recording = false;
await recorder;
const ok = (await page.textContent('#out')).includes('Workspace created for Maya Chen');
await joiner.close();
await ctx.close();
server.close();
fs.rmSync(userDir, { recursive: true, force: true });
const realFps = +(n / ((Date.now() - tRec) / 1000)).toFixed(2);
console.log(JSON.stringify({ ok, frames: n, fps: realFps }));
// GIF (ffmpeg in Docker if it isn't installed); -framerate = the fps printed above (real speed):
//   ffmpeg -framerate <fps> -i frames/%04d.png -filter_complex \
//     "scale=1080:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=160[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5" demo.gif
