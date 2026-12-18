# Privacy policy

_Last updated: 18 December 2026 (1.2.1)_

Navyte is a browser extension that runs entirely in your browser. It has no servers and no accounts, and it collects no analytics or telemetry.

## What leaves your browser

- **To the model provider you choose** (DeepSeek, OpenAI, Anthropic, Google, OpenRouter, or a server you set up, including local ones): your task messages, the address, title, text and element list of the pages the agent works on, screenshots when the agent takes them, the text (and for images, the pictures) of files you attach to a message, and the agent's own history for the current chat. This is what the agent needs to work. The provider's own privacy policy applies to that data.
- **To OpenRouter's public model list** (`https://openrouter.ai/api/v1/models`): a plain request without any of your data, to look up per-token prices of cloud models. It is made only when you use a model whose price is not built in, at most every few days.
- **To the search engines you tick in settings**, when the agent searches: your search queries, the same way as if you searched yourself.
- **To a website, only when the agent uploads a file you attached** into that site's upload field (Balanced and Strict ask you first).

Card numbers on pages and in card fields are masked before page text is sent to a model; password and CVV field values are not sent. In screenshots, card fields are drawn as dots, card numbers in the page text are covered, and the card frames of known payment providers are covered whole. The results of scripts the agent runs on a page are cleaned the same way, and the values of password, card and CVV fields are cut out of them. This is best effort: a script is code and could pass a value on in another form. In Strict mode every script asks you first.

## What stays in your browser

API keys, settings, model profiles, skills, chat history and cost history are stored in `chrome.storage.local` on your device; documents the agent writes and files you attach are stored in the extension's IndexedDB with their chat. Files are read inside the browser, nothing is sent to a conversion service. Uninstalling the extension deletes all of it. Deleting a chat in the History panel deletes its documents and files too. The chat log you can save from Settings is a local file with keys removed; it leaves your device only if you send it to someone.

## Permissions

The extension asks for broad permissions (`debugger`, access to all sites) because it acts on whichever site you ask it to. It acts only when you start a task, and only while its side panel is open.

## Contact

Questions: open an issue at https://github.com/ProxyHatCom/navyte/issues.
