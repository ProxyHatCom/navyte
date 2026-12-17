import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccumulator } from '../../src/agent/openai.js';
import { toOpenAI, openaiBody, complete } from '../../src/agent/llm.js';
import { toAnthropic, buildRequest, parseStream, canThink } from '../../src/agent/anthropic.js';
import { resolve, migrate, newProfile, isLocalUrl, profileLabel, prettyModel } from '../../src/agent/providers.js';
import { priceFor, catalogPrice, parseCatalog, costOf } from '../../src/agent/cost.js';

const img = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA', detail: 'low' } };
const history = [
  { role: 'system', content: 'SYS' },
  { role: 'user', content: 'task' },
  { role: 'assistant', content: null, reasoning_content: 'think', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'screenshot', arguments: '{}' } }, { id: 'c2', type: 'function', function: { name: 'state', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: 'c1', content: [{ type: 'text', text: 'Screenshot 10x10' }, img] },
  { role: 'tool', tool_call_id: 'c2', content: 'PAGE' },
];

test('accumulator: reasoning field, <think> tags, missing ids, reused index', () => {
  const acc = createAccumulator();
  acc.push({ choices: [{ delta: { reasoning: 'r1 ' } }] });
  acc.push({ choices: [{ delta: { content: '<think>inline</think>Answer' } }] });
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'act', arguments: { a: 1 } } }] } }] });
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'x2', function: { name: 'state', arguments: '{}' } }] } }] });
  acc.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
  const r = acc.result();
  assert.equal(r.message.content, 'Answer');
  assert.equal(r.message.reasoning_content, 'r1 inline');
  // the first call had no id: one is generated; a second name at index 0 is a new call
  assert.deepEqual(r.message.tool_calls.map((c) => c.function.name), ['act', 'state']);
  assert.ok(r.message.tool_calls[0].id);
  assert.equal(r.message.tool_calls[1].id, 'x2');
  assert.equal(r.message.tool_calls[0].function.arguments, '{"a":1}');
});

test('accumulator: two calls reusing index 0 with different ids are kept apart', () => {
  const acc = createAccumulator();
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'state', arguments: '{}' } }] } }] });
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'b', function: { name: 'screenshot', arguments: '{}' } }] } }] });
  acc.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
  const calls = acc.result().message.tool_calls;
  assert.deepEqual(calls.map((c) => c.id), ['a', 'b']);
});

test('toOpenAI: images move out of tool replies unless the provider takes them there', () => {
  const generic = toOpenAI(history, resolve(newProfile('openai')));
  assert.equal(generic.length, 6);
  assert.equal(generic[3].content, 'Screenshot 10x10');
  assert.equal(generic[4].role, 'tool');
  assert.equal(generic[5].role, 'user');
  assert.equal(generic[5].content[1].type, 'image_url');
  assert.equal(generic[2].reasoning_content, undefined, 'no reasoning echo for OpenAI');
  const ds = toOpenAI(history, resolve(newProfile('deepseek')));
  assert.equal(ds.length, 5);
  assert.equal(ds[2].reasoning_content, 'think');
  assert.ok(Array.isArray(ds[3].content));
  const blind = toOpenAI(history, { ...resolve(newProfile('custom')), vision: false });
  assert.equal(blind[3].content, 'Screenshot 10x10');
  assert.equal(blind.length, 5);
});

test('openaiBody: reasoning parameters per style', () => {
  const b = (prov, effort, extra = {}) => openaiBody({ ...resolve(newProfile(prov)), ...extra }, { messages: [], tools: [], effort });
  assert.deepEqual(b('deepseek', 'off').thinking, { type: 'disabled' });
  assert.equal(b('deepseek', 'high').reasoning_effort, 'high');
  assert.equal(b('deepseek', 'low').max_tokens, 32000);
  assert.equal(b('openai', 'off').reasoning_effort, 'none');
  assert.equal(b('openai', 'low').max_completion_tokens, 16000);
  assert.equal(b('openai', 'low').max_tokens, undefined);
  assert.deepEqual(b('openrouter', 'high').reasoning, { effort: 'high' });
  assert.deepEqual(b('openrouter', 'low').usage, { include: true });
  assert.equal(b('ollama', 'off').reasoning_effort, 'none');
  assert.deepEqual(b('custom', 'high', { thinking: 'qwen' }).chat_template_kwargs, { enable_thinking: true });
  const none = b('custom', 'high');
  assert.equal(none.reasoning_effort, undefined);
  assert.equal(none.thinking, undefined);
  assert.equal(b('openai', 'low', { dropParams: ['reasoning_effort'] }).reasoning_effort, undefined);
});

test('complete: drops a refused optional parameter and retries; switches vision off on image errors', async (t) => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_u, opts) => {
    const body = JSON.parse(opts.body);
    bodies.push(body);
    if (body.reasoning_effort) return new Response('{"error":{"message":"Unrecognized request argument: reasoning_effort"}}', { status: 400 });
    if (body.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'))) {
      return new Response('{"error":{"message":"This model does not support image input"}}', { status: 400 });
    }
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { status: 200 });
  });
  const rp = resolve(newProfile('openai', { apiKey: 'k' }));
  const notes = [];
  const r = await complete(rp, { messages: history, tools: () => [], effort: 'low', onNote: (n) => notes.push(n) });
  assert.equal(r.message.content, 'ok');
  assert.deepEqual(rp.dropParams, ['reasoning_effort']);
  assert.equal(rp.vision, false);
  assert.deepEqual(notes, ['vision-off']);
  assert.equal(bodies.length, 3);
});

test('anthropic: conversion groups tool results, keeps roles alternating', () => {
  const { system, messages } = toAnthropic([...history, { role: 'user', content: 'steer' }]);
  assert.deepEqual(system, [{ type: 'text', text: 'SYS' }]);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user']);
  const tr = messages[2].content;
  assert.equal(tr[0].type, 'tool_result');
  assert.equal(tr[0].content[1].type, 'image');
  assert.equal(tr[0].content[1].source.media_type, 'image/jpeg');
  assert.equal(tr[1].type, 'tool_result');
  assert.equal(tr[2].type, 'text');
  assert.equal(messages[1].content[0].type, 'tool_use');
  assert.deepEqual(messages[1].content[0].input, {});
});

test('anthropic: request has cache breakpoints; thinking only with signed history', () => {
  const rp = resolve(newProfile('anthropic', { apiKey: 'k' }));
  const tools = [{ type: 'function', function: { name: 'act', description: 'd', parameters: { type: 'object' } } }];
  const body = buildRequest({ profile: rp, messages: history, tools, effort: 'high' });
  assert.equal(body.system.at(-1).cache_control.type, 'ephemeral');
  assert.equal(body.messages.at(-1).content.at(-1).cache_control.type, 'ephemeral');
  assert.equal(body.tools[0].input_schema.type, 'object');
  assert.equal(body.thinking, undefined, 'unsigned tool turn: thinking stays off');
  assert.equal(canThink([{ role: 'user', content: 'x' }]), true);
  const fresh = buildRequest({ profile: rp, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'x' }], tools, effort: 'high' });
  assert.deepEqual(fresh.thinking, { type: 'enabled', budget_tokens: 8000 });
  assert.ok(fresh.max_tokens > 8000);
});

function stream(lines) {
  return new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(l)); c.close(); } });
}

test('anthropic: stream parsing to an OpenAI-style message with usage', async () => {
  const ev = (type, o) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;
  const r = await parseStream(stream([
    ev('message_start', { message: { usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 1 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'sig' } }),
    ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Clicking' } }),
    ev('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'tu1', name: 'act', input: {} } }),
    ev('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '{"actions":' } }),
    ev('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '[]}' } }),
    ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 42 } }),
    ev('message_stop', {}),
  ]));
  assert.equal(r.finish, 'tool_calls');
  assert.equal(r.message.content, 'Clicking');
  assert.equal(r.message.reasoning_content, 'hmm');
  assert.deepEqual(r.message.thinking_blocks, [{ type: 'thinking', thinking: 'hmm', signature: 'sig' }]);
  assert.equal(r.message.tool_calls[0].function.arguments, '{"actions":[]}');
  assert.equal(r.usage.prompt_tokens, 1050);
  assert.equal(r.usage.prompt_cache_hit_tokens, 900);
  assert.equal(r.usage.completion_tokens, 42);
  // the signed thinking is sent back on the next turn
  const next = toAnthropic([{ role: 'user', content: 'x' }, r.message, { role: 'tool', tool_call_id: 'tu1', content: 'ok' }], { thinking: true });
  assert.equal(next.messages[1].content[0].type, 'thinking');
  // cache writes cost 1.25x input
  const c = costOf(r.usage, { in: 1, cached: 0.1, out: 5 });
  assert.ok(Math.abs(c.usd - (900 * 0.1 + 100 * 1 + 50 * 1.25 + 42 * 5) / 1e6) < 1e-12);
});

test('providers: migrate v0.2 settings, resolve defaults, labels', () => {
  const s = migrate({ apiKey: 'sk-x', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com', mode: 'fast', prices: { 'deepseek-flash': { hit: 0.01, miss: 0.2, out: 1 } } });
  assert.equal(s.profiles.length, 1);
  assert.equal(s.profiles[0].provider, 'deepseek');
  assert.equal(s.profiles[0].apiKey, 'sk-x');
  assert.equal(s.profileId, 'p0');
  assert.equal(s.apiKey, undefined);
  assert.deepEqual(priceFor(resolve(s.profiles[0])), { in: 0.2, cached: 0.01, out: 1, offPeak: 0.5 });
  assert.equal(migrate(s).profiles.length, 1, 'idempotent');
  assert.equal(migrate({ mode: 'fast' }).profiles.length, 0);
  const o = resolve(newProfile('ollama', { model: 'qwen3-vl:2b' }));
  assert.equal(o.local, true);
  assert.equal(o.baseUrl, 'http://localhost:11434/v1');
  assert.deepEqual(priceFor(o), { in: 0, cached: 0, out: 0 });
  assert.equal(isLocalUrl('http://192.168.1.5:8000/v1'), true);
  assert.equal(isLocalUrl('https://api.example.com'), false);
  assert.equal(profileLabel({ provider: 'openrouter', model: 'qwen/qwen3.8-flash' }), 'Qwen3.8 Flash');
  assert.equal(prettyModel('deepseek-flash'), 'DeepSeek Flash');
  assert.equal(prettyModel('gpt-5.6-luna'), 'GPT-5.6 Luna');
  assert.equal(prettyModel('claude-haiku-5-5'), 'Claude Haiku 5.5');
  assert.equal(prettyModel('qwen3-vl:2b'), 'Qwen3 VL 2B');
  assert.equal(prettyModel('gpt-5.4-mini-2026-03-17'), 'GPT-5.4 Mini');
  assert.equal(profileLabel({ provider: 'custom', model: 'x', name: 'My Qwen' }), 'My Qwen');
});

test('cost: catalog lookup across id spellings; manual and unknown prices', () => {
  const cat = parseCatalog({ data: [
    { id: 'anthropic/claude-haiku-5.5', pricing: { prompt: '0.0000001', completion: '0.0000005', input_cache_read: '0.00000001' } },
    { id: 'openai/gpt-5.6-luna', pricing: { prompt: '0.0000002', completion: '0.0000012' } },
    { id: 'openai/gpt-5.6-luna:batch', pricing: { prompt: '0.0000001', completion: '0.0000006' } },
  ] });
  assert.ok(Math.abs(cat['anthropic/claude-haiku-5.5'].in - 0.1) < 1e-9);
  assert.ok(catalogPrice(cat, 'claude-haiku-5-5', 'anthropic/'));
  assert.ok(Math.abs(catalogPrice(cat, 'gpt-5.6-luna-2026-11-01', 'openai/').in - 0.2) < 1e-9);
  assert.equal(catalogPrice(cat, 'gpt-9', 'openai/'), null);
  assert.equal(priceFor(resolve(newProfile('custom', { baseUrl: 'https://my.server/v1' }))), null);
  assert.deepEqual(priceFor(resolve(newProfile('custom', { prices: { in: 1, out: 2 } }))), { in: 1, cached: 1, out: 2 });
  assert.equal(costOf({ prompt_tokens: 10, completion_tokens: 1, cost: 0.0042 }, null).usd, 0.0042);
});

test('accumulator: a stream cut off inside a tool call is not a finished reply', () => {
  const acc = createAccumulator();
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'act', arguments: '{"actions":[{"action":"cli' } }] } }] });
  assert.equal(acc.result({ complete: false }).finish, null); // retried by postStream
  // a server that omits finish_reason but ended the stream properly: the calls are accepted
  const ok = createAccumulator();
  ok.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'b', function: { name: 'state', arguments: '{}' } }] } }] });
  assert.equal(ok.result({ complete: false }).finish, 'tool_calls');
  assert.equal(acc.result({ complete: true }).finish, 'tool_calls');
});

test('toAnthropic: images become a note when the profile has no vision', () => {
  const rp = { ...resolve(newProfile('anthropic')), model: 'claude-x', vision: false };
  const body = buildRequest({ profile: rp, messages: history, tools: [], effort: 'off' });
  const json = JSON.stringify(body.messages);
  assert.ok(!json.includes('"type":"image"'));
  assert.ok(json.includes('no vision'));
  const withVision = buildRequest({ profile: { ...rp, vision: true }, messages: history, tools: [], effort: 'off' });
  assert.ok(JSON.stringify(withVision.messages).includes('"type":"image"'));
});

test('accumulator: a call cut off right after its name (no arguments yet) is retried', () => {
  const acc = createAccumulator();
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'done', arguments: '' } }] } }] });
  assert.equal(acc.result({ complete: false }).finish, null);
});
