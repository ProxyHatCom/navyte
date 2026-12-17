import test from 'node:test';
import assert from 'node:assert/strict';
import { sseEvents, createAccumulator } from '../../src/agent/openai.js';

function streamOf(chunks) {
  const enc = new TextEncoder();
  return new ReadableStream({ start(c) { for (const s of chunks) c.enqueue(enc.encode(s)); c.close(); } });
}

test('sseEvents: split chunks, comments, CRLF, DONE', async () => {
  const s = streamOf([': keep-alive\n\n', 'data: {"a":', '1}\r\n\r\ndata: {"a":2}\n\n', 'data: [DONE]\n\ndata: {"a":3}\n\n']);
  const out = [];
  for await (const e of sseEvents(s)) out.push(e.a);
  assert.deepEqual(out, [1, 2]);
});

test('accumulator: reasoning, content, parallel tool calls, usage', () => {
  const acc = createAccumulator();
  const seen = [];
  const cb = { onReasoning: (d) => seen.push('r:' + d), onContent: (d) => seen.push('c:' + d) };
  acc.push({ choices: [{ delta: { reasoning_content: 'think ' } }] }, cb);
  acc.push({ choices: [{ delta: { reasoning_content: 'more' } }] }, cb);
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'act', arguments: '{"act' } }] } }] }, cb);
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_2', function: { name: 'state', arguments: '{}' } }] } }] }, cb);
  acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ions":[]}' } }] } }] }, cb);
  acc.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, cb);
  acc.push({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }, cb);
  const r = acc.result();
  assert.equal(r.finish, 'tool_calls');
  assert.equal(r.message.content, null);
  assert.equal(r.message.reasoning_content, 'think more');
  assert.equal(r.message.tool_calls.length, 2);
  assert.equal(r.message.tool_calls[0].function.arguments, '{"actions":[]}');
  assert.equal(r.message.tool_calls[1].id, 'call_2');
  assert.equal(r.usage.completion_tokens, 5);
  assert.deepEqual(seen, ['r:think ', 'r:more']);
});

test('accumulator: plain answer has no tool_calls, reasoning echoed as empty string', () => {
  const acc = createAccumulator();
  acc.push({ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] });
  const r = acc.result();
  assert.deepEqual(r.message, { role: 'assistant', content: 'Hi', reasoning_content: '' });
});

import { chat, ApiError } from '../../src/agent/openai.js';

function sseResponse(events) {
  return new Response(streamOf(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).concat(['data: [DONE]\n\n'])), { status: 200 });
}

test('chat: retries network errors, then succeeds', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    calls++;
    if (calls === 1) throw new TypeError('network error');
    const body = JSON.parse(opts.body);
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.equal(opts.headers.Authorization, 'Bearer k');
    return sseResponse([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 3 } }]);
  });
  const r = await chat({ baseUrl: 'https://x.test/', apiKey: 'k', body: { model: 'm', messages: [] } });
  assert.equal(calls, 2);
  assert.equal(r.message.content, 'ok');
  assert.equal(r.usage.prompt_tokens, 3);
});

test('chat: 401 is not retried and carries a hint', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('{"error":{"message":"bad key"}}', { status: 401 }); });
  await assert.rejects(chat({ baseUrl: 'https://x.test', apiKey: 'k', body: {} }), (e) => e instanceof ApiError && e.status === 401 && /check the API key/.test(e.message));
  assert.equal(calls, 1);
});

test('chat: abort is not retried', async (t) => {
  const ac = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; ac.abort(); throw new DOMException('Aborted', 'AbortError'); });
  await assert.rejects(chat({ baseUrl: 'https://x.test', apiKey: 'k', body: {}, signal: ac.signal }), (e) => e.name === 'AbortError');
  assert.equal(calls, 1);
});

test('chat: stream without finish_reason is retried', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) return sseResponse([{ choices: [{ delta: { content: 'partial' } }] }]);
    return sseResponse([{ choices: [{ delta: { content: 'full' }, finish_reason: 'stop' }] }]);
  });
  const r = await chat({ baseUrl: 'https://x.test', apiKey: 'k', body: {} });
  assert.equal(calls, 2);
  assert.equal(r.message.content, 'full');
});

import { jpegSize } from '../../src/agent/browser.js';

test('jpegSize reads SOF dimensions', () => {
  // SOI, APP0 (len 16), SOF0 h=480 w=640
  const bytes = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, ...Array(9).fill(0)];
  const b64 = Buffer.from(bytes).toString('base64');
  assert.deepEqual(jpegSize(b64), { width: 640, height: 480 });
  assert.equal(jpegSize('aGVsbG8='), null);
});
