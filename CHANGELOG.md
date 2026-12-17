# Changelog

## Unreleased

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
