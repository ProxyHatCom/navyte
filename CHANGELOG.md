# Changelog

## 1.2.1 — 2026-12-18

- **New home:** the project now lives at https://github.com/ProxyHatCom/navyte (Settings → GitHub, the privacy policy and the OpenRouter referrer point there).

## 1.2.0 — 2026-12-18

- **Five more languages:** Chinese (Simplified), Spanish, Portuguese (Brazil), French and Japanese, next to English and Russian — the whole interface, the document page and the Chrome Web Store name and description. Navyte follows the browser's language; Settings → Appearance → Language to pick another.
- **Safety in those languages too:** buttons that pay, buy, delete, send or publish are recognised in Spanish, Portuguese, French, Chinese and Japanese (before: English and Russian), so Balanced and Strict ask before them on sites in those languages.
- Built-in skills show their description in your language.

## 1.1.0 — 2026-12-18

- **Short answers, reports as documents.** The side panel keeps the answer to one to three lines and folds the agent's in-between text to two. A long answer or a report opens as a document in a tab: rendered Markdown with tables and links, editing with a live preview, download as Word (.docx), PDF, Markdown, HTML or text.
- **What next.** A finished task offers one or two follow-ups as buttons.
- **Files in chat.** Attach with the paperclip, drag and drop or paste. Read in the browser, nothing is uploaded anywhere: text and code in any encoding, Word, Excel, PowerPoint, OpenDocument, EPUB, RTF, HTML, PDF (scanned pages go to vision models as images), old .doc, images. Big files are read in parts. The agent can also put an attached file into a site's upload field, upload button or drop zone (Balanced asks first).
- **Skills.** Saved instructions the agent loads when they fit the task or the site; type `/` to pick one. *Human-Type* writes like a person typing (plain punctuation, no AI phrases, any language; long dashes, quotes, colons and semicolons are also replaced in what it types). *Skill creator* turns a page, a file or your words into a new skill, for example a forum's rules that load by themselves on that forum. A new skill is saved only after you confirm it, also in Autopilot. Settings → Skills to view, edit or switch them off.
- **Chat log.** Settings → Chat log saves the whole chat to a file (what you saw, the documents, the raw conversation with the model, settings) with keys removed, for bug reports.
- **Search engines as checkboxes:** Google, Bing, DuckDuckGo, Yandex, Brave, Startpage, Ecosia, Qwant, Mojeek, Yahoo, Baidu, Google Scholar, plus your own.
- **Lighter.** A shorter system prompt and one-line tool descriptions (the fixed part is about a quarter smaller than before, with four more tools); rarely used settings are folded away.
- **Page dialogs answered in Chrome's own window:** Chrome shows a site's `confirm()` / "Leave page?" dialog itself as well as the agent's card. If you answer it there, the card now closes ("Answered in the page's dialog") and the agent is told what you actually pressed; before, the card stayed open and the agent could be told "OK" for a dialog you had cancelled.

## 1.0.2 — 2026-12-17

- **Model list you can actually open:** after "Load list" (and from the ▾ button even before it) every model of the provider is shown; typing filters it, arrow keys and Enter pick. The browser's built-in suggestion list showed only models matching the name already in the field, so the other models could not be picked.
- **Provider logos** (DeepSeek, OpenAI, Claude, Gemini, OpenRouter, Ollama, LM Studio) instead of letter tiles, in light and dark themes.
- A menu reopened while it was closing no longer disappears.

## 1.0.1 — 2026-12-17

- **Privacy fix:** scripts the agent runs on a page (`run_js`) could return the value of a card, CVV or password field to the model. Their results (and the page state after them) now go through the same masking as page text, card numbers split by markup included, and the values of password, card and CVV fields are cut out — best effort, since a script is code; *Strict* asks before every script.
- **Screenshots** draw card fields as dots, cover card numbers in the page text (also inside web components and same-origin frames) and cover the card frames of payment providers (Stripe, Adyen, PayPal…) whole. If that can't be done, no screenshot is taken.
- A card number glued to a word in the page text (two elements without a space between them, like "Corporate4111 …") is masked too; 1.0.0 missed it.
- Ready for the Chrome Web Store: the extension description fits the store's 132-character limit, and the store name says what it is ("Navyte — AI Browser Agent").

## 1.0.0 — 2026-12-17

First public release.

- **Any model:** DeepSeek, OpenAI, Anthropic (native API with prompt caching), Google Gemini, OpenRouter, Ollama, LM Studio and any OpenAI-compatible server (vLLM, llama.cpp…). Several model profiles, switchable from the header, even mid-chat. Connection test and model list loading.
- **Costs for every provider:** built-in DeepSeek prices with the off-peak discount, exact cost from OpenRouter, the public price list for other cloud models, $0 for local models, or your own prices.
- **Safety:** confirmations for paying, buying, deleting, sending, publishing and typing into password or card fields (Autopilot / Balanced / Strict); the site's own "Are you sure?" dialogs ask you too; blocked sites and an "act only on" list (also for links, new tabs, search and background reading); card numbers and CVV codes masked before the model sees a page; a $ budget per task.
- **New design:** light and dark themes, frosted glass bars, a ChatGPT-style chat with a collapsible activity log, an animated frame while the agent works, a new icon.
- **English and Russian** interface.
- **Onboarding:** pick a provider, paste a key, start.
- Local model servers work without CORS setup (the extension origin is stripped for local addresses).
- Models without vision keep working: screenshots are switched off for them automatically.
- Sturdier runs: a stream cut mid-answer is retried without duplicate text, a failed history compaction no longer ends the task, links that open a new tab are followed reliably, a tab held by another debugging extension gets a clear error.

## 0.2.0

Chats you can reopen, continue and export (Markdown, text), research mode, tabs, follow toggle.

## 0.1.0

DeepSeek browser agent: fast and human-like modes, per-step cost.
