# Navyte — Chrome MV3 extension

Side-panel AI agent that drives the user's real Chrome tabs with any model (DeepSeek by default; OpenAI, Anthropic, Gemini, OpenRouter, Ollama, LM Studio, any OpenAI-compatible server). BYO key. No build step: vanilla ES modules loaded as-is. Public repo: github.com/ProxyHatCom/navyte. The product name lives in `src/brand.js`, `manifest.json`, `_locales/*`, `package.json`, the READMEs.

## Layout
- `manifest.json` — MV3; `debugger`, `scripting`, `sidePanel`, `storage`, `tabs`, `declarativeNetRequestWithHostAccess` (strips the extension Origin for local model servers — Ollama 403s it otherwise).
- `src/background.js` — only opens the side panel on toolbar click.
- `src/panel/` — UI: `index.html`, `panel.css` (tokens for light/dark at the top), `panel.js`, `i18n.js` (EN + RU inline, `locales/{zh,es,pt,fr,ja}.js`; every key in all seven, same `{params}` — a unit test checks; `_locales/` has the store name/description in the same seven), `icons.js` (one SVG stroke set; no emoji icons), `sessions.js` (saved chats, export), `md.js`. **The agent loop runs in the panel page**; closing the panel stops the run.
- `src/agent/loop.js` — agent loop, tool execution, confirmations, budget, image pruning, history compaction.
- `src/agent/llm.js` — one entry for all providers: history → provider format (images move out of tool replies unless the provider takes them there; `reasoning_content` echoed only for DeepSeek), reasoning parameter per style, drop-and-retry of refused optional params, vision auto-off on image errors.
- `src/agent/openai.js` — streaming Chat Completions client (retries, `reasoning`/`reasoning_content`, `<think>` tags, odd tool-call streams). `src/agent/anthropic.js` — native Messages API adapter (tool_result grouping, prompt-cache breakpoints, signed thinking blocks).
- `src/agent/providers.js` — presets and model profiles (`settings.profiles`, `settings.profileId`); `migrate()` turns v0.2 settings (one DeepSeek key) into a profile.
- `src/agent/cost.js` — $ from `usage`: DeepSeek table with off-peak, OpenRouter `usage.cost`, OpenRouter public catalog for other clouds, $0 local, manual prices.
- `src/agent/guard.js` — safety rules enforced in code: site block / act-only lists, risky-label detection (EN, RU, ES, PT, FR, ZH, JA), secret fields.
- `src/agent/browser.js` — CDP via `chrome.debugger` (trusted mouse/keyboard, screenshots, `Runtime.evaluate` for `run_js`) + injection of the content script.
- `src/content/page.js` — injected into the page (isolated world): DOM snapshot with stable `data-dsa` ids, hit-testing, `inspect*` for safety checks, card-number masking, overlay (cursor, aurora frame, set-of-marks). Guarded by `window.__dsa.v` (now 4) — bump `v` in page.js **and** browser.js when changing its API.
- `src/agent/prompt.js` — system prompt + tool schemas. **Keep them static** (no dates/ids): they are the cached prefix.
- `src/agent/diff.js` — page state → text, then line diffs. `src/agent/research.js` — engine catalog (`ENGINES`, ticked in settings: `engineIds` + `customEngines`), multi-engine search and parallel reading in background tabs.
- `src/agent/attach.js` — attached files → the task's ATTACHED FILES block (small text inline, big via `read_file`, images as parts) and `read_file`. `upload_file` lives in loop.js + `browser.uploadFiles` (file input, else a click with the system file dialog intercepted, else a drop).
- `src/agent/skills.js` — built-in skills (human-type, skill-creator), the task's SKILLS list, site/forced bodies, `humanize()` for typed prose. `save_skill` always asks the user (also in Autopilot).
- `src/panel/answer.js` (short answer vs document), `markdown.js` (one parser → HTML / text / `docx.js`), `zip.js`, `store.js` (IndexedDB `navyte`: `docs`, `files`, by chat id), `doc.html|js|css` (document tab: view, edit, export), `files.js` (file readers; PDF via `src/vendor/pdfjs`, Apache-2.0 — don't edit vendored files).

## Token-economy invariants (do not break)
- Messages are append-only (except image pruning in batches and compaction) so prefix caches hit; provider conversion in `llm.js` must stay deterministic.
- DeepSeek: with `tools`, every assistant message must be sent back with its `reasoning_content` (even '') or the API returns 400.
- Every `tool_call` needs a `tool` reply before the next request (`closeDanglingCalls`).
- Images only on demand (`screenshot` tool), `detail: low` by default; the tool is hidden for models without vision.

## Commands
- Unit tests: `node --test test/unit/*.test.js` (or `npm test`).
- E2E: `node test/e2e/run.mjs [form bulk vision human stop research tabs safety secrets dialog dialogPage report files skills]` (default set, DeepSeek key, ~$0.02) and `openai openrouter ollama` (keys from env or `~/.config/openai/openai-api.env`, `~/.config/openrouter.key`; Ollama at localhost:11434, model `OLLAMA_MODEL` (default `qwen3-vl:2b-instruct`; thinking builds ignore "thinking off" and take minutes on CPU), short answer by default, `OLLAMA_FULL=1` for the form task). Loads the unpacked extension in Playwright's Chromium (`~/.cache/ms-playwright/chromium-*`; Google Chrome ≥137 ignores `--load-extension`). Never print keys. `playwright-core` is a devDependency (`npm i` via nvm node). The site page has a `dialog` listener: without one Playwright dismisses every `confirm()` itself before the extension can ask.
- Screenshots of the panel (light/dark): `node test/e2e/shots.mjs <outDir> [--run]`.
- Package: `npm run zip` → `dist/navyte-<version>.zip`. Release: push tag `v<manifest version>` → GitHub Actions builds the zip and creates the release from CHANGELOG.

## Gotchas
- `chrome.debugger` shows Chrome's "started debugging this browser" bar — expected.
- Cross-origin iframes are not in the snapshot: the agent uses screenshot + coordinates.
- Page text is untrusted data (prompt injection): the prompt says so, and `guard.js` confirmations run in code.
- Settings are saved without `llm` (the resolved active profile is recomputed in the panel: `settings.llm`).
