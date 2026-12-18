// UI strings. English is the default; the browser's language when we have it, or the one the user picks.
// t(key, {param}) — {param} placeholders. Arrays are returned as is.
// en and ru live here; the other languages in ./locales/<code>.js (same keys — a unit test checks).
import zh from './locales/zh.js';
import es from './locales/es.js';
import pt from './locales/pt.js';
import fr from './locales/fr.js';
import ja from './locales/ja.js';

const en = {
  // agent loop
  stopped: 'Stopped', debugCanceled: 'Debugging was canceled by the user', reading: 'Reading the page…',
  stepLimit: 'Step limit reached ({n}). You can continue with a new message in this chat.',
  emptyReply: '(empty reply)', error: 'Error: {msg}', compacting: 'Compacting history…',
  searching: 'Searching {engines}…', readingUrls: 'Reading {n} pages…', budgetStop: 'Stopped: the task budget of {usd} was reached.',
  dialogLeave: 'Leave this page? Changes you made may not be saved.',

  u_ms: 'ms', u_s: 's', u_m: 'min',
  newChat: 'New chat', history: 'History', settings: 'Settings', back: 'Back', close: 'Close',
  costTitle: 'Cost of this chat', addModel: 'Add model', manageModels: 'Manage models', noModel: 'Add a model',

  emptyTitle: 'What should I do on this page?', emptyTitleResearch: 'What should I research?',
  emptySub: 'I read the page, click, type and run hundreds of actions in a row. Every step shows its cost.',
  examples_fast: ['Summarize this page', 'Find every email and phone number on the page', 'Fill in the form with test data, don\'t submit'],
  examples_human: ['Scroll through the page and summarize it', 'Fill in the form with test data, don\'t submit'],
  examples_research: ['Find the 3 best options on this page\'s topic and compare them', 'What are the open-source alternatives to this service?', 'Find this week\'s news on this topic'],

  welcomeTitle: 'Your browser, on autopilot',
  welcomeSub: 'An AI agent that works in your real tabs. Connect a model to start — your key stays in this browser.',
  pickProvider: 'Choose a model provider', recommended: 'Recommended',
  pn_deepseek: 'Cheapest: about $0.001 per task. Vision + tools.',
  pn_openrouter: 'Hundreds of models with one key, exact cost per call.',
  pn_openai: 'GPT models.', pn_anthropic: 'Claude models, with prompt caching.', pn_gemini: 'Gemini models.',
  pn_ollama: 'Runs on your computer. Free and private.', pn_lmstudio: 'Runs on your computer. Free and private.',
  pn_custom: 'Your own server: vLLM, llama.cpp, SGLang, any /v1 API.',

  placeholder: 'Ask the agent to do something…', placeholderRun: 'Add a hint while it works…', placeholderAnswer: 'Your answer…',
  send: 'Send (Enter)', stop: 'Stop (Esc)',
  mode_fast: 'Fast', mode_human: 'Human', mode_research: 'Research',
  modeHint_fast: 'Instant actions and scripts for bulk work',
  modeHint_human: 'Visible cursor, smooth moves, typing letter by letter',
  modeHint_research: 'Searches several engines at once, reads sources in parallel, answers with links',
  think: 'Thinking', effort_off: 'Off', effort_low: 'Light', effort_high: 'Deep', effort_max: 'Max',
  effortHint_off: 'Cheapest and fastest', effortHint_low: 'Short reasoning', effortHint_high: 'For harder tasks', effortHint_max: 'Most thorough, most tokens',
  followOn: 'Follow the agent: on — the tab it works in comes to the front',
  followOff: 'Follow the agent: off — it works in background tabs and stays out of your way',
  mode: 'Mode',

  thinking: 'Thinking', working: 'Working', reasoning: 'Reasoning',
  workedFor: 'Worked {s}', stepsN: '{n} steps', step1: '1 step',
  done: 'Done', failed: 'Not done', copy: 'Copy', copied: 'Copied',
  agentAsks: 'The agent asks', compacted: 'History compacted to save tokens',
  visionOff: 'This model can\'t see images — screenshots are off for it.',
  savedSession: 'Saved chat from {date}. Write to continue — the agent remembers the context.',
  saveFailed: 'Couldn\'t save the chat: {msg}', plan: 'Plan',
  tl_click: 'click {id}', tl_type: 'type {id} “{text}”', tl_nav: 'open {url}', tl_key: 'press {key}', tl_scroll: 'scroll {dir}',
  tl_waitText: 'wait for “{text}”', tl_waitMs: 'wait {ms} ms', tl_select: 'select {id} “{v}”', tl_other: '{a} {id}',
  tl_actions: '{n} actions: {list}', tl_script: 'script: {code}', tl_find: 'find “{q}”', tl_read: 'read the text',
  tl_stateFull: 'whole page', tl_state: 'page state', tl_screenshot: 'screenshot', tl_tabs: 'tabs: {a}',
  tl_search: 'search “{q}”', tl_readUrls: 'read {n} pages: {list}', tl_plan: 'plan updated', tl_ask: 'question', tl_file: 'reading a file', tl_fileFind: 'search in a file “{q}”', tl_filePage: 'file page {n}', tl_upload: 'upload a file {id}', tl_skill: 'skill {name}', tl_saveSkill: 'save skill {name}',

  confirmTitle: 'Allow this step?',
  confirm_risky: 'The agent wants to press “{label}” on {host}.',
  confirm_secret: 'The agent wants to type into a {label} on {host}.',
  confirm_submit: 'The agent wants to submit “{label}” on {host}.',
  confirm_script: 'The agent wants to run a script on {host}:',
  confirm_domain: 'The agent wants to open {host}.',
  confirm_dialog: '{host} asks: “{label}” Press OK?',
  confirm_upload: 'The agent wants to upload {label} to {host}.',
  confirm_skill: 'Save the skill “{label}”? The agent will use it in later tasks.', confirm_skillReplace: 'Replace the skill “{label}”? The agent will use the new text in later tasks.',
  skillSave: 'Save skill', skillDont: 'Don\'t save', skillSaved: 'Skill “{name}” saved', skillSitesList: 'Sites: {sites}',
  sSkills: 'Skills', skillsHint: 'Saved instructions the agent loads when they fit the task or the site. Type / in the message to use one. Ask the agent to “remember the rules of this forum” to make one.',
  skillNew: 'New skill', skillBuiltinTag: 'built-in', skillBuiltin: 'A built-in skill: it can be switched off, not changed.', skillOn: 'On',
  skd_human_type: 'Writes text that reads as typed by a person: plain punctuation, no AI phrasing.', skd_skill_creator: 'Saves a page, a file or your rules as a new skill.',
  skillName: 'Name', skillNameHint: 'Short, with hyphens: used as /name.', skillDesc: 'When to use', skillDescHint: 'One line; the agent decides by it.',
  skillSites: 'Sites', skillSitesHint: 'One per line. On these sites the skill is loaded by itself. Empty: any task.', skillBody: 'Instructions', skillExists: 'A skill named “{name}” already exists',
  attach: 'Attach files', attReading: 'Reading…', attNoText: 'no text', attRemove: 'Remove', attMax: 'Up to {n} files at once', attWait: 'The files are still being read', attTask: 'Look at the attached files and tell me briefly what is in them.',
  confirm_budget: 'This task has spent {label} — more than your limit. Continue?',
  secret_password: 'password field', secret_card: 'card field', thisPage: 'this page',
  allowOnce: 'Allow', allowTask: 'Allow for this task', allowSite: 'Always on {host}', deny: 'Deny',
  continue: 'Continue', stopTask: 'Stop', allowed: 'Allowed', denied: 'Denied', answeredInPage: 'Answered in the page\'s dialog',

  sModels: 'Models', sAgent: 'Agent', sSafety: 'Safety', sResearch: 'Research', sAppearance: 'Appearance', sAbout: 'About',
  maxSteps: 'Max steps per task', compactAt: 'Compact history after, tokens', humanSpeed: '“Human” mode speed',
  visionDetail: 'Screenshot detail', detail_low: 'Low · cheaper', detail_auto: 'Auto', detail_high: 'High',
  safety_auto: 'Autopilot', safety_ask: 'Balanced', safety_strict: 'Strict',
  safetyHint_auto: 'Never asks. For tasks and sites you fully trust.',
  safetyHint_ask: 'Asks before paying, buying, deleting, sending, publishing and typing into password or card fields.',
  safetyHint_strict: 'Also asks before every form submit, every script and every new site.',
  maxUsd: 'Budget per task, $', maxUsdHint: 'The agent asks before spending more. 0 — no limit.',
  blockSites: 'Never touch these sites', blockSitesHint: 'One per line, e.g. mybank.com. The agent can\'t open, read or act on them.',
  onlySites: 'Act only on these sites', onlySitesHint: 'Empty — everywhere. Other sites become read-only.',
  trustedSites: 'Trusted sites', trustedSitesHint: 'No confirmations here. Added by “Always on…”.',
  engines: 'Search engines', enginesHint: 'Research mode and the search tool query every ticked engine at once, in background tabs of your Chrome (your region and cookies).',
  engineNeedOne: 'Keep at least one engine on', engineName: 'Name', engineUrl: 'Search address with %s for the query', engineAdd: 'Add', engineBad: 'Give a name and an address with %s where the query goes',
  sLog: 'Chat log', logCopy: 'Full log of the chat', logCopyBtn: 'Copy log', logOp: 'Log',
  logHint: 'The open chat (or the latest one) with everything: what you saw, each step with its cost, documents, the raw model conversation, settings without keys. Saved as a file and copied — send it to improve the agent.',
  logNone: 'No chats yet', logSaved: 'Log saved to Downloads and copied',
  docOpen: 'Open the document', docMeta: 'Document · {n} words',
  docTitle: 'Document title', docEdit: 'Edit', docDone: 'Done', docSaving: 'Saving…', docSaved: 'Saved', docDownload: 'Download',
  docSource: 'Markdown source', docUntitled: 'Untitled', docMissing: 'This document is gone (its chat was deleted).',
  dl_docx: 'Word (.docx)', dl_pdf: 'PDF', dl_pdfHint: 'Print → Save as PDF', dl_md: 'Markdown (.md)', dl_html: 'Web page (.html)', dl_txt: 'Plain text (.txt)',
  theme: 'Theme', theme_system: 'System', theme_light: 'Light', theme_dark: 'Dark', language: 'Language', lang_auto: 'Auto',
  version: 'Version', github: 'Source code', privacy: 'Privacy',
  privacyText: 'There are no servers of ours. Page text, screenshots and your messages go only to the model provider you choose. Keys, settings and history stay in this browser.',
  resetDefaults: 'Reset settings', resetSure: 'Reset everything except models?', saved: 'Saved',

  newModel: 'New model', provider: 'Provider', pName: 'Name', optional: 'optional', baseUrl: 'Base URL',
  apiKey: 'API key', keyHint: 'Stored only in this browser.', getKey: 'Get a key', keyOptional: 'not needed for local servers',
  modelId: 'Model', loadModels: 'Load list', loadModelsFirst: 'Press “Load list” to see the models', modelList: 'Model list', modelsLoaded: '{n} models', vision: 'Sees images', vision_auto: 'Auto', vision_on: 'Yes', vision_off: 'No',
  advanced: 'Advanced', siteLists: 'Site lists', thinkingStyle: 'Reasoning parameter', style_default: 'Preset default', style_none: 'Don\'t send',
  prices: 'Price, $ per 1M tokens', priceIn: 'Input', priceCached: 'Cached', priceOut: 'Output',
  priceSrc_deepseek: 'DeepSeek price list, −50% off-peak', priceSrc_usage: 'Exact cost reported by OpenRouter',
  priceSrc_catalog: 'From the public OpenRouter price list', priceSrc_free: 'Free — runs locally', priceSrc_unknown: 'Unknown — enter prices to see $',
  priceSrc_manual: 'Your prices',
  maxTokens: 'Max output tokens', test: 'Test', testing: 'Testing…', testOk: 'Works · {ms} ms', save: 'Save', delete: 'Delete', sure: 'Sure?',
  hint_ollama: 'Start Ollama and pick a model with tools (and vision, for screenshots). Works out of the box — no CORS setup needed.',
  hint_lmstudio: 'In LM Studio: Developer → Start Server, load a model with tool use.',
  hint_custom: 'Any OpenAI-compatible endpoint ending in /v1. The server must support tool calling (vLLM: --enable-auto-tool-choice --tool-call-parser …).',
  hint_openrouter: 'Model IDs look like vendor/model. The exact cost of every call is reported back.',
  active: 'Active', makeActive: 'Use',

  hToday: 'today', hTotal: 'total', hTasks: 'tasks', hEmpty: 'No chats yet', hCurrent: 'current', hNoLog: 'no transcript',
  hRuns: '{n} tasks', dlMd: 'Markdown', dlTxt: 'Text', copyAll: 'Copy', clearAll: 'Clear history', clearSure: 'Delete everything?',

  cpSession: 'This chat', cpCalls: 'Model calls', cpCached: 'Cached input', cpUncached: 'Input', cpOut: 'Output', cpThoughts: 'reasoning {n}',
  cpContext: 'Context now', cpPrice: 'Price $/1M', cpRate: 'DeepSeek rate now', peak: 'peak', offpeak: 'off-peak −50%', cpUnknown: 'Price unknown — set it in the model',

  needModel: 'Add a model first',
  ex_you: 'You', ex_agent: 'Agent', ex_steer: 'You, during the run', ex_ask: 'Agent asks', ex_answer: 'Answer', ex_tools: 'Steps: {n}', ex_file: 'File',
  ex_done: 'done', ex_failed: 'not done', ex_tasks: 'tasks: {n}',
};

const ru = {
  stopped: 'Остановлено', debugCanceled: 'Отладка отменена пользователем', reading: 'Читаю страницу…',
  stepLimit: 'Достигнут лимит шагов ({n}). Можно продолжить новым сообщением в этом чате.',
  emptyReply: '(пустой ответ)', error: 'Ошибка: {msg}', compacting: 'Сжимаю историю…',
  searching: 'Ищу: {engines}…', readingUrls: 'Читаю {n} стр.…', budgetStop: 'Остановлено: достигнут бюджет задачи {usd}.',
  dialogLeave: 'Уйти со страницы? Несохранённые изменения пропадут.',

  u_ms: 'мс', u_s: 'с', u_m: 'мин',
  newChat: 'Новый чат', history: 'История', settings: 'Настройки', back: 'Назад', close: 'Закрыть',
  costTitle: 'Расход этого чата', addModel: 'Добавить модель', manageModels: 'Управлять моделями', noModel: 'Добавьте модель',

  emptyTitle: 'Что сделать на этой странице?', emptyTitleResearch: 'Что исследовать?',
  emptySub: 'Читаю страницу, кликаю, печатаю и делаю сотни действий подряд. У каждого шага видна цена.',
  examples_fast: ['Кратко перескажи эту страницу', 'Найди на странице все email и телефоны', 'Заполни форму тестовыми данными, не отправляй'],
  examples_human: ['Пролистай страницу и кратко перескажи', 'Заполни форму тестовыми данными, не отправляй'],
  examples_research: ['Найди 3 лучших варианта по теме этой страницы и сравни', 'Какие есть open-source аналоги этого сервиса?', 'Найди свежие новости по теме за неделю'],

  welcomeTitle: 'Ваш браузер на автопилоте',
  welcomeSub: 'ИИ-агент, который работает в ваших настоящих вкладках. Подключите модель — ключ хранится только в этом браузере.',
  pickProvider: 'Выберите провайдера модели', recommended: 'Рекомендуем',
  pn_deepseek: 'Дешевле всех: около $0.001 за задачу. Зрение + инструменты.',
  pn_openrouter: 'Сотни моделей по одному ключу, точная цена каждого вызова.',
  pn_openai: 'Модели GPT.', pn_anthropic: 'Модели Claude, с кэшем промпта.', pn_gemini: 'Модели Gemini.',
  pn_ollama: 'Работает на вашем компьютере. Бесплатно и приватно.', pn_lmstudio: 'Работает на вашем компьютере. Бесплатно и приватно.',
  pn_custom: 'Ваш сервер: vLLM, llama.cpp, SGLang, любой /v1 API.',

  placeholder: 'Опишите задачу…', placeholderRun: 'Подскажите агенту по ходу…', placeholderAnswer: 'Ваш ответ…',
  send: 'Отправить (Enter)', stop: 'Остановить (Esc)',
  mode_fast: 'Быстро', mode_human: 'Как человек', mode_research: 'Исследование',
  modeHint_fast: 'Мгновенные действия и скрипты для массовых операций',
  modeHint_human: 'Видимый курсор, плавные движения, печать по буквам',
  modeHint_research: 'Ищет в нескольких поисковиках сразу, читает источники параллельно, отвечает со ссылками',
  think: 'Мышление', effort_off: 'Выкл', effort_low: 'Коротко', effort_high: 'Глубоко', effort_max: 'Максимум',
  effortHint_off: 'Дешевле и быстрее всего', effortHint_low: 'Короткие размышления', effortHint_high: 'Для сложных задач', effortHint_max: 'Тщательнее всего, больше токенов',
  followOn: 'Следить за агентом: вкл — вкладка, где он работает, становится активной',
  followOff: 'Следить за агентом: выкл — агент работает в фоновых вкладках и не мешает',
  mode: 'Режим',

  thinking: 'Думаю', working: 'Работаю', reasoning: 'Размышления',
  workedFor: 'Работал {s}', stepsN: 'шагов: {n}', step1: '1 шаг',
  done: 'Готово', failed: 'Не выполнено', copy: 'Копировать', copied: 'Скопировано',
  agentAsks: 'Вопрос агента', compacted: 'История сжата, чтобы экономить токены',
  visionOff: 'Эта модель не видит изображения — скриншоты для неё выключены.',
  savedSession: 'Сохранённый чат от {date}. Напишите, чтобы продолжить — агент помнит контекст.',
  saveFailed: 'Не удалось сохранить чат: {msg}', plan: 'План',
  tl_click: 'клик {id}', tl_type: 'ввод {id} «{text}»', tl_nav: 'открыть {url}', tl_key: 'клавиша {key}', tl_scroll: 'прокрутка {dir}',
  tl_waitText: 'ждать «{text}»', tl_waitMs: 'ждать {ms} мс', tl_select: 'выбор {id} «{v}»', tl_other: '{a} {id}',
  tl_actions: 'действий: {n} — {list}', tl_script: 'скрипт: {code}', tl_find: 'найти «{q}»', tl_read: 'чтение текста',
  tl_stateFull: 'вся страница', tl_state: 'состояние страницы', tl_screenshot: 'скриншот', tl_tabs: 'вкладки: {a}',
  tl_search: 'поиск «{q}»', tl_readUrls: 'читаю {n} стр.: {list}', tl_plan: 'план обновлён', tl_ask: 'вопрос', tl_file: 'читаю файл', tl_fileFind: 'поиск в файле «{q}»', tl_filePage: 'страница файла {n}', tl_upload: 'загрузка файла {id}', tl_skill: 'скилл {name}', tl_saveSkill: 'сохраняю скилл {name}',

  confirmTitle: 'Разрешить этот шаг?',
  confirm_risky: 'Агент хочет нажать «{label}» на {host}.',
  confirm_secret: 'Агент хочет ввести данные в {label} на {host}.',
  confirm_submit: 'Агент хочет отправить «{label}» на {host}.',
  confirm_script: 'Агент хочет выполнить скрипт на {host}:',
  confirm_domain: 'Агент хочет открыть {host}.',
  confirm_dialog: '{host} спрашивает: «{label}» Нажать OK?',
  confirm_upload: 'Агент хочет загрузить {label} на {host}.',
  confirm_skill: 'Сохранить скилл «{label}»? Агент будет использовать его в следующих задачах.', confirm_skillReplace: 'Заменить скилл «{label}»? Агент будет использовать новый текст в следующих задачах.',
  skillSave: 'Сохранить скилл', skillDont: 'Не сохранять', skillSaved: 'Скилл «{name}» сохранён', skillSitesList: 'Сайты: {sites}',
  sSkills: 'Скиллы', skillsHint: 'Сохранённые инструкции: агент подключает их, когда они подходят к задаче или сайту. Напишите / в сообщении, чтобы выбрать скилл. Чтобы создать новый, попросите агента «запомни правила этого форума».',
  skillNew: 'Новый скилл', skillBuiltinTag: 'встроенный', skillBuiltin: 'Встроенный скилл: его можно выключить, но не изменить.', skillOn: 'Включён',
  skd_human_type: 'Пишет так, будто текст набрал человек: простая пунктуация, без оборотов ИИ.', skd_skill_creator: 'Сохраняет правила со страницы, из файла или ваших слов как новый скилл.',
  skillName: 'Название', skillNameHint: 'Коротко, через дефис: вызывается как /название.', skillDesc: 'Когда использовать', skillDescHint: 'Одна строка: по ней агент решает, нужен ли скилл.',
  skillSites: 'Сайты', skillSitesHint: 'По одному в строке. На этих сайтах скилл подключается сам. Пусто: для любых задач.', skillBody: 'Инструкции', skillExists: 'Скилл «{name}» уже есть',
  attach: 'Прикрепить файлы', attReading: 'Читаю…', attNoText: 'без текста', attRemove: 'Убрать', attMax: 'Не больше {n} файлов за раз', attWait: 'Файлы ещё читаются', attTask: 'Посмотри прикреплённые файлы и коротко скажи, что в них.',
  confirm_budget: 'Задача потратила {label} — больше вашего лимита. Продолжить?',
  secret_password: 'поле пароля', secret_card: 'поле банковской карты', thisPage: 'этой странице',
  allowOnce: 'Разрешить', allowTask: 'Разрешать в этой задаче', allowSite: 'Всегда на {host}', deny: 'Запретить',
  continue: 'Продолжить', stopTask: 'Остановить', allowed: 'Разрешено', denied: 'Запрещено', answeredInPage: 'Ответ дан в окне страницы',

  sModels: 'Модели', sAgent: 'Агент', sSafety: 'Безопасность', sResearch: 'Исследование', sAppearance: 'Оформление', sAbout: 'О программе',
  maxSteps: 'Макс. шагов за задачу', compactAt: 'Сжимать историю после, токенов', humanSpeed: 'Скорость режима «как человек»',
  visionDetail: 'Детализация скриншотов', detail_low: 'Низкая · дешевле', detail_auto: 'Авто', detail_high: 'Высокая',
  safety_auto: 'Автопилот', safety_ask: 'Баланс', safety_strict: 'Строго',
  safetyHint_auto: 'Никогда не спрашивает. Для задач и сайтов, которым вы полностью доверяете.',
  safetyHint_ask: 'Спрашивает перед оплатой, покупкой, удалением, отправкой, публикацией и вводом в поля пароля или карты.',
  safetyHint_strict: 'Ещё и перед каждой отправкой формы, каждым скриптом и каждым новым сайтом.',
  maxUsd: 'Бюджет на задачу, $', maxUsdHint: 'Агент спросит, прежде чем потратить больше. 0 — без лимита.',
  blockSites: 'Не трогать эти сайты', blockSitesHint: 'По одному в строке, например mybank.ru. Агент не сможет их открыть, читать или что-то на них делать.',
  onlySites: 'Действовать только на этих сайтах', onlySitesHint: 'Пусто — везде. Остальные сайты — только чтение.',
  trustedSites: 'Доверенные сайты', trustedSitesHint: 'Здесь без подтверждений. Добавляются кнопкой «Всегда на…».',
  engines: 'Поисковики', enginesHint: 'Режим «Поиск» и инструмент поиска опрашивают все отмеченные поисковики сразу, в фоновых вкладках вашего Chrome (ваш регион и cookies).',
  engineNeedOne: 'Нужен хотя бы один поисковик', engineName: 'Название', engineUrl: 'Адрес поиска, где %s — запрос', engineAdd: 'Добавить', engineBad: 'Нужны название и адрес с %s на месте запроса',
  sLog: 'Лог чата', logCopy: 'Полный лог чата', logCopyBtn: 'Скопировать лог', logOp: 'Лог',
  logHint: 'Открытый чат (или последний) целиком: что было на экране, каждый шаг и его цена, документы, сырая переписка с моделью, настройки без ключей. Сохраняется файлом и копируется — пришлите его, чтобы улучшить агента.',
  logNone: 'Чатов пока нет', logSaved: 'Лог сохранён в «Загрузки» и скопирован',
  docOpen: 'Открыть документ', docMeta: 'Документ · {n} сл.',
  docTitle: 'Название документа', docEdit: 'Править', docDone: 'Готово', docSaving: 'Сохраняю…', docSaved: 'Сохранено', docDownload: 'Скачать',
  docSource: 'Исходный текст (Markdown)', docUntitled: 'Без названия', docMissing: 'Документа больше нет (его чат удалён).',
  dl_docx: 'Word (.docx)', dl_pdf: 'PDF', dl_pdfHint: 'Печать → Сохранить как PDF', dl_md: 'Markdown (.md)', dl_html: 'Веб-страница (.html)', dl_txt: 'Текст (.txt)',
  theme: 'Тема', theme_system: 'Как в системе', theme_light: 'Светлая', theme_dark: 'Тёмная', language: 'Язык', lang_auto: 'Авто',
  version: 'Версия', github: 'Исходный код', privacy: 'Конфиденциальность',
  privacyText: 'Своих серверов у нас нет. Текст страниц, скриншоты и ваши сообщения уходят только выбранному вами провайдеру модели. Ключи, настройки и история хранятся в этом браузере.',
  resetDefaults: 'Сбросить настройки', resetSure: 'Сбросить всё, кроме моделей?', saved: 'Сохранено',

  newModel: 'Новая модель', provider: 'Провайдер', pName: 'Название', optional: 'необязательно', baseUrl: 'Base URL',
  apiKey: 'API-ключ', keyHint: 'Хранится только в этом браузере.', getKey: 'Получить ключ', keyOptional: 'для локальных серверов не нужен',
  modelId: 'Модель', loadModels: 'Загрузить список', loadModelsFirst: 'Нажмите «Загрузить список», чтобы увидеть модели', modelList: 'Список моделей', modelsLoaded: 'моделей: {n}', vision: 'Видит изображения', vision_auto: 'Авто', vision_on: 'Да', vision_off: 'Нет',
  advanced: 'Дополнительно', siteLists: 'Списки сайтов', thinkingStyle: 'Параметр размышлений', style_default: 'Как у провайдера', style_none: 'Не отправлять',
  prices: 'Цена, $ за 1M токенов', priceIn: 'Вход', priceCached: 'Из кэша', priceOut: 'Выход',
  priceSrc_deepseek: 'Прайс DeepSeek, вне пика −50%', priceSrc_usage: 'Точную цену сообщает OpenRouter',
  priceSrc_catalog: 'Из публичного прайса OpenRouter', priceSrc_free: 'Бесплатно — работает локально', priceSrc_unknown: 'Неизвестна — укажите цены, чтобы видеть $',
  priceSrc_manual: 'Ваши цены',
  maxTokens: 'Макс. токенов ответа', test: 'Проверить', testing: 'Проверяю…', testOk: 'Работает · {ms} мс', save: 'Сохранить', delete: 'Удалить', sure: 'Точно?',
  hint_ollama: 'Запустите Ollama и выберите модель с инструментами (и зрением — для скриншотов). Работает сразу, настраивать CORS не нужно.',
  hint_lmstudio: 'В LM Studio: Developer → Start Server, загрузите модель с поддержкой инструментов.',
  hint_custom: 'Любой OpenAI-совместимый адрес, оканчивающийся на /v1. Сервер должен поддерживать вызов инструментов (vLLM: --enable-auto-tool-choice --tool-call-parser …).',
  hint_openrouter: 'ID моделей вида vendor/model. Точная цена каждого вызова приходит в ответе.',
  active: 'Активна', makeActive: 'Выбрать',

  hToday: 'сегодня', hTotal: 'всего', hTasks: 'задач', hEmpty: 'Чатов пока нет', hCurrent: 'текущий', hNoLog: 'без переписки',
  hRuns: 'задач: {n}', dlMd: 'Markdown', dlTxt: 'Текст', copyAll: 'Копировать', clearAll: 'Очистить историю', clearSure: 'Удалить всё?',

  cpSession: 'Этот чат', cpCalls: 'Вызовов модели', cpCached: 'Вход из кэша', cpUncached: 'Вход', cpOut: 'Выход', cpThoughts: 'мысли {n}',
  cpContext: 'Контекст сейчас', cpPrice: 'Цена $/1M', cpRate: 'Тариф DeepSeek сейчас', peak: 'пик', offpeak: 'вне пика −50%', cpUnknown: 'Цена неизвестна — укажите её в модели',

  needModel: 'Сначала добавьте модель',
  ex_you: 'Вы', ex_agent: 'Агент', ex_steer: 'Вы, по ходу', ex_ask: 'Вопрос агента', ex_answer: 'Ответ', ex_tools: 'Шагов: {n}', ex_file: 'Файл',
  ex_done: 'готово', ex_failed: 'не выполнено', ex_tasks: 'задач: {n}',
};

const DICT = { en, ru, zh, es, pt, fr, ja };
// the language picker shows each language in itself
export const LANGS = { en: 'English', ru: 'Русский', zh: '简体中文', es: 'Español', pt: 'Português', fr: 'Français', ja: '日本語' };
const LOCALES = { en: 'en-US', ru: 'ru-RU', zh: 'zh-CN', es: 'es-ES', pt: 'pt-BR', fr: 'fr-FR', ja: 'ja-JP' };
let lang = 'en';

export function setLang(pref = 'auto') {
  const nav = (globalThis.navigator?.language || 'en').toLowerCase().split('-')[0];
  lang = DICT[pref] ? pref : DICT[nav] ? nav : 'en';
  if (globalThis.document) document.documentElement.lang = LOCALES[lang];
  return lang;
}
export const getLang = () => lang;
export const locale = () => LOCALES[lang];

export function t(key, params) {
  const v = DICT[lang][key] ?? en[key] ?? key;
  if (typeof v !== 'string' || !params) return v;
  return v.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? ''));
}

// <el data-i18n="key"> text, data-i18n-title, data-i18n-placeholder, data-i18n-aria
export function applyDom(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}

export const KEYS = Object.fromEntries(Object.entries(DICT).map(([k, d]) => [k, Object.keys(d)])); // for the completeness test
