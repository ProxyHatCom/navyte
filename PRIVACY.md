# Privacy policy

_Last updated: 17 December 2026 (1.0.1)_

Navyte is a browser extension that runs entirely in your browser. It has no servers and no accounts, and it collects no analytics or telemetry.

## What leaves your browser

- **To the model provider you choose** (DeepSeek, OpenAI, Anthropic, Google, OpenRouter, or a server you set up, including local ones): your task messages, the text and element list of the pages the agent works on, screenshots when the agent takes them, and the agent's own history for the current chat. This is what the agent needs to work. The provider's own privacy policy applies to that data.
- **To OpenRouter's public model list** (`https://openrouter.ai/api/v1/models`): a plain request without any of your data, to look up per-token prices of cloud models. It is made only when you use a model whose price is not built in, at most every few days.
- **To the search engines in Research mode**: your search queries, the same way as if you searched yourself.

Card numbers on pages and in card fields are masked before page text is sent to a model; password and CVV field values are not sent. In screenshots, card fields are drawn as dots, card numbers in the page text are covered, and the card frames of known payment providers are covered whole. The results of scripts the agent runs on a page are cleaned the same way, and the values of password, card and CVV fields are cut out of them. This is best effort: a script is code and could pass a value on in another form. In Strict mode every script asks you first.

## What stays in your browser

API keys, settings, model profiles, chat history and cost history are stored in `chrome.storage.local` on your device. Uninstalling the extension deletes them. You can delete single chats or all history in the History panel at any time.

## Permissions

The extension asks for broad permissions (`debugger`, access to all sites) because it acts on whichever site you ask it to. It acts only when you start a task, and only while its side panel is open.

## Contact

Questions: open an issue at https://github.com/ProxyHatCom/navyte/issues.
