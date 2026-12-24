<p align="center"><img src="assets/icon-512.png" width="96" height="96" alt=""></p>

<h1 align="center">Navyte</h1>

<p align="center"><b>An AI agent for your real Chrome tabs.</b><br>
Any model — DeepSeek, OpenAI, Claude, Gemini, OpenRouter, Ollama or your own server.<br>
Every step shows what it cost.</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/gohdhnffibblmncojckfafkeoabgpmkk"><img src="https://img.shields.io/chrome-web-store/v/gohdhnffibblmncojckfafkeoabgpmkk" alt="Chrome Web Store"></a>
</p>

<p align="center">
  <a href="../../releases/latest">Download</a> ·
  <a href="#install">Install</a> ·
  <a href="#models">Models</a> ·
  <a href="#safety">Safety</a> ·
  <a href="README.ru.md">По-русски</a>
</p>

<p align="center"><img src="assets/demo.gif" width="880" alt="Navyte fills in a sign-up form in Human mode: a visible cursor on the page, every step and its cost in the side panel"></p>

Navyte lives in Chrome's side panel. Tell it what to do — *"archive all 500 messages"*, *"fill in this form"*, *"find the three cheapest flights and compare them"* — and it reads the page, clicks, types and opens tabs in **your own browser session**, with your logins, while you watch or keep working.

- **Cheap.** About **$0.001 per task** with DeepSeek Flash. The prompt is built for prefix caching, the page goes to the model as compact text and then only as *changes*, screenshots are taken only when needed. You see $ per step, per task, per chat, per day.
- **Fast at scale.** Repetitive work runs as one script inside the page: 500 actions in ~10 seconds for $0.0007, not 500 model calls.
- **Or human-like.** *Human* mode moves a visible cursor, types letter by letter and scrolls like a person.
- **Research mode.** Searches several engines at once in background tabs, reads up to six sources in parallel and answers with links.
- **Short answers, full reports.** One to three lines in the panel; anything longer opens as a document you can edit and download as Word, PDF or Markdown.
- **Files and skills.** Give it a Word, Excel, PDF or any text file; it reads them and can upload them to a site. Skills are saved instructions, like a forum's rules or *Human-Type* (text that reads as typed by a person).
- **Any model, including local.** Bring your own key, or run a model on your machine — nothing leaves it.
- **Safe by default.** Payments, deletions, sending and password fields need your OK. Card numbers are masked before the model sees the page. Block sites you never want touched.
- **Seven languages.** English, Chinese (Simplified), Spanish, Portuguese, French, Japanese and Russian; it follows your browser.

<p align="center"><img src="assets/screens/overview.png" width="880" alt="The side panel in light and dark mode: a new chat, a finished task with its steps and cost, a confirmation before paying, the model menu"></p>

## Install

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/gohdhnffibblmncojckfafkeoabgpmkk)** — click **Add to Chrome**.

**From a release (zip):**
1. Download `navyte-x.y.z.zip` from [Releases](../../releases/latest) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
3. Click the Navyte icon in the toolbar (or press <kbd>Alt</kbd>+<kbd>D</kbd>) — the side panel opens. Pick a model provider and paste your key.

Works in Chrome 116+ and Chromium browsers with the side panel API (Edge, Brave).

## Models

Add as many models as you like and switch between them from the top of the panel — even in the middle of a chat.

| Provider | What you need | Cost shown |
|---|---|---|
| **DeepSeek** (default) | API key from [platform.deepseek.com](https://platform.deepseek.com/api_keys) | built-in price list, −50% off-peak |
| **OpenRouter** | one key for hundreds of models | exact cost reported per call |
| **OpenAI** | API key | from the public price list |
| **Anthropic** (Claude) | API key | from the public price list, with prompt caching |
| **Google Gemini** | API key from AI Studio | from the public price list |
| **Ollama** | Ollama running locally | free |
| **LM Studio** | *Developer → Start Server* | free |
| **OpenAI-compatible** | any `/v1` endpoint: vLLM, llama.cpp, SGLang, LocalAI, your own server | your prices (or free) |

The agent needs a model with **tool calling**. For screenshots (canvas, images, maps, captchas you solve yourself) it also needs **vision**; models without it still work from the page text, and Navyte switches screenshots off for them automatically.

<details>
<summary><b>Local and self-hosted models</b></summary>

- **Ollama** works out of the box — Navyte strips the extension origin from requests to local addresses, so no `OLLAMA_ORIGINS` setup is needed. Use a model with tools (and vision for screenshots), e.g. `qwen3-vl:8b-instruct`. *Thinking* builds (the default `qwen3-vl` tags) always reason before answering, whatever the Thinking setting — slow without a GPU; pick `-instruct` tags for speed. Give it room: the agent's instructions and a page take 4–10k tokens, so set the context to 16k or more (`OLLAMA_CONTEXT_LENGTH=16384`, or the context slider in the Ollama app) — the 4k default cuts the conversation.
- **LM Studio:** start the server in the *Developer* tab and load a model that supports tool use.
- **llama.cpp server:** start with `--jinja` (tool calls) and `-c 16384` or more.
- **vLLM:** start with `--enable-auto-tool-choice --tool-call-parser hermes` (Qwen) or the parser for your model. Set *Reasoning parameter* to *qwen* to switch Qwen's thinking on and off from the panel.
- A server on your LAN (`http://192.168.x.x:8000/v1`) works the same way. Leave the key empty if the server doesn't need one.
- Prices: set your own $ per 1M tokens in *Advanced* — or leave them empty for free local runs.
</details>

## How it works

| | |
|---|---|
| **Fast** | Instant clicks and typing; bulk work becomes one script that loops over the page. |
| **Human** | A visible cursor glides to each element, text is typed letter by letter. |
| **Research** | `search` queries several engines at once (tick them in Settings: Google, Bing, DuckDuckGo, Yandex, Brave and more, or add your own), `read_urls` reads pages in parallel in background tabs. |

- **Thinking** — off / light / deep / max. Deeper thinking costs more tokens and helps with hard tasks.
- **Follow** (the eye) — on: the tab the agent works in comes to the front. Off: it works in background tabs and stays out of your way.
- **Steer while it works** — type a hint during a run; the agent picks it up at the next step.
- **Chats** — every chat is saved. Open it from History, continue it (the agent remembers the context), export to Markdown or text, or copy it. Settings → Chat log saves everything, the raw model conversation included, for a bug report (keys removed).
- **Answers** — short in the panel. A long answer or a report becomes a document: it opens in a tab, renders tables and links, can be edited and downloaded as `.docx`, PDF, Markdown, HTML or text. After a task, one or two buttons suggest what to do next.
- **Files** — attach with the paperclip, drag and drop or paste. Text and code in any encoding, Word, Excel, PowerPoint, OpenDocument, EPUB, RTF, HTML, PDF (scans go to vision models as images), old `.doc`, images. Everything is read in the browser. The agent reads big files in parts and can put a file into a site's upload field (*Balanced* asks first).
- **Skills** — saved instructions. The task lists their names; the agent loads one when it fits, a skill for a site loads by itself there, and `/name` in a message forces one. Built in: *Human-Type* (writes like a person typing, in any language: plain punctuation, no typical AI phrases) and *Skill creator* (ask *"remember the rules of this forum"*). A new skill is saved only after you confirm it, also in *Autopilot*: a page must not be able to plant instructions.
- The page goes to the model as a compact list of elements with ids (`[12]button "Save"`), then only as changes. Long chats are compacted automatically.

## Safety

The page is untrusted: a website or an email can try to give the agent orders (*prompt injection*). Navyte treats page text as data, and adds checks that run in code — the model can't talk its way past them:

- **Confirmations.** *Balanced* (default) asks before clicks that pay, buy, delete, send or publish, and before typing into password or card fields. *Strict* also asks before every form submit, every script and every new site. *Autopilot* never asks.
  Each prompt offers *Allow*, *Allow for this task*, *Always on this site* or *Deny*.
- **Blocked sites.** The agent can't open, read or act on them (your bank, for example). An *act only on* list makes every other site read-only.
- **Page dialogs.** An "Are you sure?" pop-up from the site waits for your answer too; plain alerts are closed by the agent.
- **Card numbers** in page text and card fields are masked (`•••• 1111`) before anything reaches the model; password and CVV values are never sent. In screenshots, card fields are drawn as dots, card numbers in the text are covered, and the card frames of payment providers (Stripe, Adyen, PayPal…) are covered whole. Results of scripts the agent runs (`run_js`) are cleaned the same way and the values of password, card and CVV fields are cut out of them — best effort, since a script is code; *Strict* asks before every script.
- **Budget.** A $ limit per task — the agent asks before spending more.
- **Skills and uploads.** Saving a skill always asks you, in every mode. Uploading one of your files to a site asks in *Balanced* and *Strict*.
- The agent can only work while the panel is open, and **Esc** stops it at once, mid-action.

No tool is perfectly safe against prompt injection. Keep *Balanced* or *Strict* on sites with money or private data, and use the block list.

## Privacy

There are no Navyte servers. Page content, screenshots, your messages and the text of files you attach go only to the model provider you choose. Keys, settings and chat history stay in `chrome.storage` in your browser; documents and attached files stay in the extension's IndexedDB. The only other request is the public OpenRouter price list (`openrouter.ai/api/v1/models`), fetched to show $ for cloud models without a built-in price. See [PRIVACY.md](PRIVACY.md).

## Permissions

| Permission | Why |
|---|---|
| `debugger` | real (trusted) mouse and keyboard input, screenshots, running page scripts. Chrome shows a *"started debugging this browser"* bar while the agent works — that's expected. |
| `<all_urls>`, `scripting`, `tabs` | read and act on the sites you ask about, open and switch tabs |
| `sidePanel`, `storage`, `unlimitedStorage` | the panel, your settings and chat history |
| `declarativeNetRequestWithHostAccess` | strip the extension origin from requests to local model servers (Ollama) |

## Costs

Real runs from the end-to-end tests (DeepSeek Flash, thinking *light*):

| Task | Time | Cost |
|---|---|---|
| Fill in a registration form | 4 s | $0.0003 |
| Archive 500 messages | 9 s | $0.0007 |
| Read a code from a canvas image and submit it | 3 s | $0.0003 |
| Research: compare products across 2 engines and 3 sources | 13 s | $0.0011 |
| Same form via OpenAI `gpt-5.6-luna` / OpenRouter `qwen3.8-flash` | 7–9 s | $0.0008–0.0009 |

The cost button in the header breaks a chat down into cached input, input, output and reasoning tokens.

## Keyboard

<kbd>Alt</kbd>+<kbd>D</kbd> open the panel · <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · <kbd>Esc</kbd> stop / close

## Limitations

- Cross-origin iframes aren't in the element list — the agent uses a screenshot and coordinates there.
- Captchas and 2FA codes are for you: the agent asks.
- Closing the side panel stops the run.

## Development

No build step: plain ES modules loaded by Chrome as they are.

```sh
npm install                       # only playwright-core, for the e2e tests
npm test                          # unit tests
node test/e2e/run.mjs             # end-to-end with a real DeepSeek key (~$0.005 for all cases)
node test/e2e/run.mjs openai openrouter ollama   # other providers (keys from env / ~/.config)
npm run zip                       # dist/navyte-<version>.zip
```

`src/agent/` — the agent loop, providers (`llm.js`, `openai.js`, `anthropic.js`, `providers.js`), costs, safety rules (`guard.js`), Chrome DevTools Protocol input (`browser.js`), research, attachments (`attach.js`), skills (`skills.js`). `src/content/page.js` — injected into the page: element list, hit-testing, the cursor and the frame. `src/panel/` — the UI, the document page (`doc.html`), file readers (`files.js`), Markdown and Word export. See [AGENTS.md](AGENTS.md) for the invariants that keep it cheap.

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). PDF reading uses [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0, `src/vendor/pdfjs`). Provider logos come from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT); they are trademarks of their owners and only name the provider.
