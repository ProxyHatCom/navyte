# Contributing

Thanks for helping! A few things keep Navyte cheap and reliable:

- **No build step.** Plain ES modules, loaded by Chrome as they are. Don't add bundlers or runtime dependencies.
- **Token economy** (see [AGENTS.md](AGENTS.md)): the system prompt and tool schemas stay static, messages are append-only, page state goes as diffs, screenshots only on demand.
- **Safety checks live in code** (`src/agent/guard.js`), not only in the prompt.
- Every UI string goes through `src/panel/i18n.js` in both English and Russian (a unit test checks that).

Before a pull request:

```sh
npm test
node test/e2e/run.mjs form bulk safety   # needs a DeepSeek key; ~$0.002
```

Bug reports: say which model and provider you used, what you asked, and what happened. Please don't paste API keys or private page content.
